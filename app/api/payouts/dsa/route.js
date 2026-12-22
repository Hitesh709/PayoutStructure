import {NextResponse} from 'next/server';
import {Pool} from '@neondatabase/serverless';
import {requireSession} from '@/lib/auth';
let pool;
function db(){if(!process.env.DATABASE_URL)throw Error('DATABASE_URL is not configured');if(!pool)pool=new Pool({connectionString:process.env.DATABASE_URL});return pool;}
export async function GET(){
 let u;try{u=await requireSession();}catch{return NextResponse.json({error:'Login required'},{status:401});}
 if(!['super_admin','company_admin','franchisee_admin','dsa_admin'].includes(u.role))return NextResponse.json({error:'Role denied'},{status:403});
 if(['franchisee_admin','dsa_admin'].includes(u.role)&&!u.memberId)return NextResponse.json({error:'Account has no assigned network member'},{status:403});
 try{const c=await db().connect();try{
 const r=await c.query(`WITH RECURSIVE scope AS (
 SELECT id,parent_id,member_type,0 depth FROM network_members WHERE ($1::uuid IS NULL AND member_type='company') OR id=$1
 UNION ALL SELECT n.id,n.parent_id,n.member_type,s.depth+1 FROM network_members n JOIN scope s ON n.parent_id=s.id WHERE s.depth<7
 ), dsas AS (SELECT id dsa_id FROM scope WHERE member_type='dsa'),
 tree AS (SELECT d.dsa_id,n.id member_id,0 depth,n.member_type FROM dsas d JOIN network_members n ON n.id=d.dsa_id
 UNION ALL SELECT t.dsa_id,ch.id,t.depth+1,ch.member_type FROM tree t JOIN network_members ch ON ch.parent_id=t.member_id WHERE t.depth<5),
 disbursed AS (SELECT customer_id,SUM(disbursed_amount) amount FROM loan_records WHERE status='disbursed' GROUP BY customer_id)
 SELECT t.dsa_id,d.name dsa_name,t.depth,SUM(COALESCE(l.amount,0)) loan_volume,COALESCE(r.rate_percent,0) rate_percent,SUM(COALESCE(l.amount,0))*COALESCE(r.rate_percent,0)/100 payout
 FROM tree t JOIN network_members d ON d.id=t.dsa_id JOIN network_members n ON n.id=t.member_id LEFT JOIN disbursed l ON l.customer_id=n.id
 LEFT JOIN payout_rules r ON r.recipient_type='dsa' AND r.depth=t.depth AND r.active=true
 WHERE t.depth BETWEEN 1 AND 5 AND n.member_type='customer' GROUP BY t.dsa_id,d.name,t.depth,r.rate_percent ORDER BY d.name,t.depth`,[u.memberId||null]);
 return NextResponse.json({dsaPayouts:r.rows});
 }finally{c.release();}}catch{return NextResponse.json({error:'Database request failed'},{status:500});}
}
