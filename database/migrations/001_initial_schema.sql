-- PayoutStructure production database baseline (PostgreSQL / Neon)
-- Apply to the dedicated payoutstructure database. This migration is additive/idempotent.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS app_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('super_admin','company_admin','franchisee_admin','dsa_admin','customer')),
  member_id UUID NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS network_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_code TEXT UNIQUE,
  name TEXT NOT NULL,
  member_type TEXT NOT NULL CHECK (member_type IN ('company','franchisee','dsa','customer')),
  parent_id UUID REFERENCES network_members(id) ON DELETE RESTRICT,
  mobile TEXT,
  email TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((member_type='company' AND parent_id IS NULL) OR (member_type<>'company' AND parent_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS network_members_parent_idx ON network_members(parent_id);
CREATE INDEX IF NOT EXISTS network_members_type_idx ON network_members(member_type);

CREATE TABLE IF NOT EXISTS loan_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  loan_ref TEXT NOT NULL UNIQUE,
  customer_id UUID NOT NULL REFERENCES network_members(id) ON DELETE RESTRICT,
  loan_type TEXT NOT NULL,
  applied_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (applied_amount>=0),
  approved_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (approved_amount>=0),
  disbursed_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (disbursed_amount>=0),
  status TEXT NOT NULL CHECK (status IN ('lead','application_submitted','documents_pending','under_review','approved','rejected','disbursed','cancelled')),
  application_date DATE,
  approval_date DATE,
  disbursement_date DATE,
  remarks TEXT,
  created_by UUID REFERENCES app_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (status<>'disbursed' OR disbursement_date IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS loan_records_customer_idx ON loan_records(customer_id);
CREATE INDEX IF NOT EXISTS loan_records_status_date_idx ON loan_records(status,disbursement_date);

CREATE TABLE IF NOT EXISTS payout_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_name TEXT NOT NULL UNIQUE,
  recipient_type TEXT NOT NULL CHECK (recipient_type IN ('customer','dsa','franchisee')),
  depth SMALLINT NOT NULL CHECK (depth BETWEEN 1 AND 5),
  rate_percent NUMERIC(7,4) NOT NULL CHECK (rate_percent>=0),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(recipient_type,depth)
);

CREATE TABLE IF NOT EXISTS payout_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  loan_id UUID NOT NULL REFERENCES loan_records(id) ON DELETE RESTRICT,
  recipient_id UUID NOT NULL REFERENCES network_members(id) ON DELETE RESTRICT,
  recipient_type TEXT NOT NULL CHECK (recipient_type IN ('customer','dsa','franchisee')),
  eligible_depth SMALLINT NOT NULL CHECK (eligible_depth BETWEEN 1 AND 5),
  base_amount NUMERIC(14,2) NOT NULL CHECK (base_amount>=0),
  rate_percent NUMERIC(7,4) NOT NULL CHECK (rate_percent>=0),
  payout_amount NUMERIC(14,2) NOT NULL CHECK (payout_amount>=0),
  payout_status TEXT NOT NULL DEFAULT 'pending' CHECK (payout_status IN ('pending','approved','paid','cancelled')),
  payment_date DATE,
  payment_reference TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(loan_id,recipient_id,recipient_type)
);
CREATE INDEX IF NOT EXISTS payout_entries_recipient_status_idx ON payout_entries(recipient_id,payout_status);

CREATE TABLE IF NOT EXISTS audit_log (
  id BIGSERIAL PRIMARY KEY,
  actor_id UUID REFERENCES app_users(id),
  entity_type TEXT NOT NULL,
  entity_id UUID,
  action TEXT NOT NULL,
  before_data JSONB,
  after_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO payout_rules(rule_name,recipient_type,depth,rate_percent) VALUES
 ('customer-level-1','customer',1,0.50),('customer-level-2','customer',2,0.50),('customer-level-3','customer',3,0.50),('customer-level-4','customer',4,0.50),('customer-level-5','customer',5,0.50),
 ('dsa-level-1','dsa',1,1.25),('dsa-level-2','dsa',2,1.00),('dsa-level-3','dsa',3,0.75),('dsa-level-4','dsa',4,0.50),('dsa-level-5','dsa',5,0.25),
 ('franchisee-level-1','franchisee',1,1.25),('franchisee-level-2','franchisee',2,1.00),('franchisee-level-3','franchisee',3,0.75),('franchisee-level-4','franchisee',4,0.50),('franchisee-level-5','franchisee',5,0.25)
ON CONFLICT(recipient_type,depth) DO NOTHING;

-- Important: calculate customer referral payout by the full branching tree, not one chain.
-- A customer has unlimited direct referrals; each branch is eligible through depth 5
-- from that referrer. Level 6+ is excluded from that referrer's payout.
-- Implement calculations in trusted server code, never in client-only JavaScript.
