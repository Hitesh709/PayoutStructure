import { NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';
let pool;
function db(){if(!process.env.DATABASE_URL)throw new Error('DATABASE_URL is not configured');if(!pool)pool=new Pool({connectionString:process.env.DATABASE_URL});return pool;}
export async function GET(){
 try{const client=await db().connect();try{const result=await client.query(`
 WITH RECURSIVE dsa_tree AS (
   SELECT id AS dsa_id,id AS member_id,0 AS depth,member_type FROM network_members WHERE member_type='dsa'
   UNION ALL
   SELECT t.dsa_id,c.id,t.depth+1,c.member_type FROM dsa_tree t
   JOIN network_members c ON c.parent_id=t.member_id WHERE t.depth<5
 ), disbursed AS (
   SELECT customer_id,SUM(disbursed_amount) amount FROM loan_records WHERE status='disbursed' GROUP BY customer_id
 )
 SELECT t.dsa_id,dsa.name AS dsa_name,t.depth,SUM(COALESCE(l.amount,0)) AS loan_volume,
        COALESCE(r.rate_percent,0) AS rate_percent,
        SUM(COALESCE(l.amount,0))*COALESCE(r.rate_percent,0)/100 AS payout
 FROM dsa_tree t JOIN network_members dsa ON dsa.id=t.dsa_id
 JOIN network_members n ON n.id=t.member_id
 LEFT JOIN disbursed l ON l.customer_id=n.id
 LEFT JOIN payout_rules r ON r.recipient_type='dsa' AND r.depth=t.depth AND r.active=true
 WHERE t.depth BETWEEN 1 AND 5 AND n.member_type='customer'
 GROUP BY t.dsa_id,dsa.name,t.depth,r.rate_percent ORDER BY dsa.name,t.depth`);
 return NextResponse.json({dsaPayouts:result.rows});}finally{client.release();}}
 catch(e){return NextResponse.json({error:e.message},{status:500});}
}
