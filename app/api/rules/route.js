import { NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';
let pool;
function db() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not configured');
  if (!pool) pool = new Pool({ connectionString: process.env.DATABASE_URL });
  return pool;
}
export async function GET() {
  try {
    const client = await db().connect();
    try {
      const result = await client.query('SELECT recipient_type, depth, rate_percent, active FROM payout_rules ORDER BY recipient_type, depth');
      return NextResponse.json({ rules: result.rows });
    } finally { client.release(); }
  } catch (e) { return NextResponse.json({ error: e.message }, { status: 500 }); }
}
export async function PUT(request) {
  let body;
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 }); }
  if (!Array.isArray(body?.rules)) return NextResponse.json({ error: 'rules array required' }, { status: 400 });
  for (const r of body.rules) {
    if (!['customer','dsa','franchisee'].includes(r.recipient_type) || !Number.isInteger(Number(r.depth)) || Number(r.depth)<1 || Number(r.depth)>5 || !Number.isFinite(Number(r.rate_percent)) || Number(r.rate_percent)<0) {
      return NextResponse.json({ error: 'Each rule needs valid recipient_type, depth 1-5 and non-negative rate_percent' }, { status: 400 });
    }
  }
  try {
    const client = await db().connect();
    try {
      await client.query('BEGIN');
      for (const r of body.rules) {
        await client.query('INSERT INTO payout_rules(rule_name,recipient_type,depth,rate_percent,active,updated_at) VALUES($1,$2,$3,$4,$5,now()) ON CONFLICT(recipient_type,depth) DO UPDATE SET rate_percent=EXCLUDED.rate_percent,active=EXCLUDED.active,updated_at=now()',[`${r.recipient_type}-level-${r.depth}`,r.recipient_type,Number(r.depth),Number(r.rate_percent),r.active!==false]);
      }
      await client.query('COMMIT');
      return NextResponse.json({ ok: true, saved: body.rules.length });
    } catch(e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
  } catch(e) { return NextResponse.json({ error: e.message }, { status: 500 }); }
}
