import {NextResponse} from 'next/server';
import {Pool} from '@neondatabase/serverless';
import {requireSession} from '@/lib/auth';
let pool;
function db(){if(!process.env.DATABASE_URL)throw Error('DATABASE_URL is not configured');if(!pool)pool=new Pool({connectionString:process.env.DATABASE_URL});return pool;}
export async function GET(){
 let u;try{u=await requireSession();}catch{return NextResponse.json({error:'Login required'},{status:401});}
 if(!['super_admin','company_admin','franchisee_admin','dsa_admin','customer'].includes(u.role))return NextResponse.json({error:'Role denied'},{status:403});
 if(['franchisee_admin','dsa_admin','customer'].includes(u.role)&&!u.memberId)return NextResponse.json({error:'Account has no assigned network member'},{status:403});
 try{const c=await db().connect();try{
 const r=await c.query(`WITH RECURSIVE scope AS (
   SELECT id,parent_id,member_type,0 depth FROM network_members WHERE ($1::uuid IS NULL AND member_type='company') OR id=$1
   UNION ALL SELECT n.id,n.parent_id,n.member_type,s.depth+1 FROM network_members n JOIN scope s ON n.parent_id=s.id WHERE s.depth<7
 ), customers AS (SELECT id FROM scope WHERE member_type='customer'),
 tree AS (SELECT id ancestor_id,id descendant_id,0 depth FROM customers
   UNION ALL SELECT t.ancestor_id,ch.id,t.depth+1 FROM tree t JOIN network_members ch ON ch.parent_id=t.descendant_id WHERE t.depth<5),
 disbursed AS (SELECT customer_id,SUM(disbursed_amount) amount FROM loan_records WHERE status='disbursed' GROUP BY customer_id),
 eligible AS (SELECT t.ancestor_id recipient_id,SUM(COALESCE(d.amount,0)) eligible_volume FROM tree t JOIN network_members n ON n.id=t.descendant_id LEFT JOIN disbursed d ON d.customer_id=n.id WHERE t.depth BETWEEN 1 AND 5 AND n.member_type='customer' GROUP BY t.ancestor_id)
 SELECT n.id,n.name,COALESCE(e.eligible_volume,0) eligible_volume,COALESCE(r.rate_percent,0) rate_percent,COALESCE(e.eligible_volume,0)*COALESCE(r.rate_percent,0)/100 payout
 FROM customers c0 JOIN network_members n ON n.id=c0.id LEFT JOIN eligible e ON e.recipient_id=n.id
 LEFT JOIN payout_rules r ON r.recipient_type='customer' AND r.depth=1 AND r.active=true ORDER BY n.name`,[u.memberId||null]);
 return NextResponse.json({customerPayouts:r.rows});
 }finally{c.release();}}catch{return NextResponse.json({error:'Database request failed'},{status:500});}
}
