import {NextResponse} from 'next/server';
import {Pool} from '@neondatabase/serverless';
import {requireSession} from '@/lib/auth';
let pool;
function db(){if(!process.env.DATABASE_URL)throw Error('DATABASE_URL is not configured');if(!pool)pool=new Pool({connectionString:process.env.DATABASE_URL});return pool;}
export async function GET(){
 let u;try{u=await requireSession();}catch{return NextResponse.json({error:'Login required'},{status:401});}
 if(!['super_admin','company_admin','franchisee_admin'].includes(u.role))return NextResponse.json({error:'Role denied'},{status:403});
 if(u.role==='franchisee_admin'&&!u.memberId)return NextResponse.json({error:'Account has no assigned network member'},{status:403});
 try{const c=await db().connect();try{
 const r=await c.query(`WITH RECURSIVE scope AS (
 SELECT id,parent_id,member_type,0 depth FROM network_members WHERE ($1::uuid IS NULL AND member_type='company') OR id=$1
 UNION ALL SELECT n.id,n.parent_id,n.member_type,s.depth+1 FROM network_members n JOIN scope s ON n.parent_id=s.id WHERE s.depth<1000
 ), franchises AS (SELECT id franchisee_id FROM scope WHERE member_type='franchisee'),
 tree AS (SELECT f.franchisee_id,n.id member_id,0 depth,n.member_type FROM franchises f JOIN network_members n ON n.id=f.franchisee_id
 UNION ALL SELECT t.franchisee_id,ch.id,t.depth+1,ch.member_type FROM tree t JOIN network_members ch ON ch.parent_id=t.member_id WHERE t.depth<1000),
 disbursed AS (SELECT customer_id,SUM(disbursed_amount) amount FROM loan_records WHERE status='disbursed' GROUP BY customer_id)
 SELECT t.franchisee_id,f.name franchisee_name,t.depth,SUM(COALESCE(l.amount,0)) loan_volume,
 CASE WHEN t.depth<=2 THEN 1.25 WHEN t.depth=3 THEN 1.00 WHEN t.depth=4 THEN 0.75 WHEN t.depth=5 THEN 0.50 ELSE 0.25 END rate_percent,
 SUM(COALESCE(l.amount,0))*(CASE WHEN t.depth<=2 THEN 1.25 WHEN t.depth=3 THEN 1.00 WHEN t.depth=4 THEN 0.75 WHEN t.depth=5 THEN 0.50 ELSE 0.25 END)/100 payout
 FROM tree t JOIN network_members f ON f.id=t.franchisee_id JOIN network_members n ON n.id=t.member_id LEFT JOIN disbursed l ON l.customer_id=n.id
 WHERE t.depth>=2 AND n.member_type='customer' GROUP BY t.franchisee_id,f.name,t.depth ORDER BY f.name,t.depth`,[u.memberId||null]);
 return NextResponse.json({franchiseePayouts:r.rows});
 }finally{c.release();}}catch{return NextResponse.json({error:'Database request failed'},{status:500});}
}
