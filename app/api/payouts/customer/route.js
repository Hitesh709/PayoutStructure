import { NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';
let pool;
function db(){if(!process.env.DATABASE_URL)throw new Error('DATABASE_URL is not configured');if(!pool)pool=new Pool({connectionString:process.env.DATABASE_URL});return pool;}
export async function GET(){
 try{const client=await db().connect();try{const result=await client.query(`
 WITH RECURSIVE tree AS (
   SELECT id AS ancestor_id, id AS descendant_id, 0 AS depth FROM network_members WHERE member_type='customer'
   UNION ALL
   SELECT t.ancestor_id, child.id, t.depth+1
   FROM tree t JOIN network_members child ON child.parent_id=t.descendant_id
   WHERE t.depth<5
 ), disbursed AS (
   SELECT customer_id, SUM(disbursed_amount) AS amount FROM loan_records
   WHERE status='disbursed' GROUP BY customer_id
 ), eligible AS (
   SELECT t.ancestor_id AS recipient_id, SUM(COALESCE(d.amount,0)) AS eligible_volume
   FROM tree t JOIN network_members n ON n.id=t.descendant_id
   LEFT JOIN disbursed d ON d.customer_id=n.id
   WHERE t.depth BETWEEN 1 AND 5 AND n.member_type='customer'
   GROUP BY t.ancestor_id
 )
 SELECT n.id,n.name,COALESCE(e.eligible_volume,0) AS eligible_volume,
        COALESCE(r.rate_percent,0) AS rate_percent,
        COALESCE(e.eligible_volume,0)*COALESCE(r.rate_percent,0)/100 AS payout
 FROM network_members n LEFT JOIN eligible e ON e.recipient_id=n.id
 LEFT JOIN payout_rules r ON r.recipient_type='customer' AND r.depth=1 AND r.active=true
 WHERE n.member_type='customer' ORDER BY n.name`);
 return NextResponse.json({customerPayouts:result.rows});}finally{client.release();}}
 catch(e){return NextResponse.json({error:e.message},{status:500});}
}
