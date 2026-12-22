import { NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';
import { requireSession } from '@/lib/auth';
let pool;
function db() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not configured');
  if (!pool) pool = new Pool({ connectionString: process.env.DATABASE_URL });
  return pool;
}
export async function GET() {
  try { await requireSession(); } catch { return NextResponse.json({error:'Login required'},{status:401}); }
  try {
    const client=await db().connect();
    try {
      const [members,loans,rules]=await Promise.all([
        client.query('SELECT id,member_code,name,member_type,parent_id,mobile,email,status,created_at FROM network_members ORDER BY created_at'),
        client.query('SELECT id,loan_ref,customer_id,loan_type,applied_amount,approved_amount,disbursed_amount,status,application_date,approval_date,disbursement_date,remarks,created_at FROM loan_records ORDER BY created_at DESC'),
        client.query('SELECT recipient_type,depth,rate_percent,active FROM payout_rules ORDER BY recipient_type,depth')
      ]);
      return NextResponse.json({members:members.rows,loans:loans.rows,rules:rules.rows});
    } finally { client.release(); }
  } catch { return NextResponse.json({error:'Database request failed'},{status:500}); }
}
export async function POST(request) {
  let session;
  try { session=await requireSession(); } catch { return NextResponse.json({error:'Login required'},{status:401}); }
  if(session.role!=='company') return NextResponse.json({error:'Company admin access required'},{status:403});
  let body;
  try { body=await request.json(); } catch { return NextResponse.json({error:'Invalid JSON body'},{status:400}); }
  const {action,data}=body||{};
  if(!['create_member','create_loan'].includes(action)||!data||typeof data!=='object') return NextResponse.json({error:'Supported actions: create_member, create_loan'},{status:400});
  try {
    const client=await db().connect();
    try {
      if(action==='create_member') {
        const {name,member_type,parent_id,member_code,mobile,email}=data;
        if(!name?.trim()||!['company','franchisee','dsa','customer'].includes(member_type)) return NextResponse.json({error:'name and valid member_type required'},{status:400});
        if(member_type!=='company'&&!parent_id) return NextResponse.json({error:'parent_id required for non-company members'},{status:400});
        const result=await client.query('INSERT INTO network_members(member_code,name,member_type,parent_id,mobile,email) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[member_code||null,name.trim(),member_type,parent_id||null,mobile||null,email||null]);
        return NextResponse.json({member:result.rows[0]},{status:201});
      }
      const {loan_ref,customer_id,loan_type,applied_amount,approved_amount,disbursed_amount,status,application_date,approval_date,disbursement_date,remarks}=data;
      if(!loan_ref?.trim()||!customer_id||!loan_type||!status) return NextResponse.json({error:'loan_ref, customer_id, loan_type and status required'},{status:400});
      const result=await client.query('INSERT INTO loan_records(loan_ref,customer_id,loan_type,applied_amount,approved_amount,disbursed_amount,status,application_date,approval_date,disbursement_date,remarks) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *',[loan_ref.trim(),customer_id,loan_type,Number(applied_amount||0),Number(approved_amount||0),Number(disbursed_amount||0),status,application_date||null,approval_date||null,disbursement_date||null,remarks||null]);
      return NextResponse.json({loan:result.rows[0]},{status:201});
    } finally { client.release(); }
  } catch(e) { const status=e.code==='23505'?409:e.code==='23503'?400:500; return NextResponse.json({error:status===409?'Duplicate member code or loan reference':status===400?'Invalid parent or customer ID':'Database request failed'},{status}); }
}
