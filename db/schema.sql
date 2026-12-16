-- =====================================================================
-- CashPilot — Schéma PostgreSQL (compatible PostgreSQL 14+ et PGlite)
-- Script idempotent : peut être rejoué sans perte de données.
-- =====================================================================

CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Espaces de travail (isolation stricte des données)
CREATE TABLE IF NOT EXISTS workspaces (
  id UUID PRIMARY KEY,
  name TEXT NOT NULL,
  is_demo BOOLEAN NOT NULL DEFAULT false,
  reference_currency CHAR(3) NOT NULL DEFAULT 'USD',
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS roles (
  code TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  permissions JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  totp_secret TEXT,
  totp_enabled BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS workspace_members (
  workspace_id UUID NOT NULL REFERENCES workspaces(id),
  user_id UUID NOT NULL REFERENCES users(id),
  role_code TEXT NOT NULL REFERENCES roles(code),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id)
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,                -- empreinte SHA-256 du jeton (le jeton brut n'est jamais stocké)
  user_id UUID NOT NULL REFERENCES users(id),
  workspace_id UUID REFERENCES workspaces(id),
  mfa_passed BOOLEAN NOT NULL DEFAULT false,
  ip TEXT,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked BOOLEAN NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS login_history (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID,
  email TEXT,
  success BOOLEAN NOT NULL,
  reason TEXT,
  ip TEXT,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Caisses (espèces), une devise par caisse
CREATE TABLE IF NOT EXISTS cash_accounts (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id),
  name TEXT NOT NULL,
  currency CHAR(3) NOT NULL,
  opening_balance NUMERIC(20,2) NOT NULL DEFAULT 0,
  opening_date DATE NOT NULL,
  denominations JSONB,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Comptes bancaires : suivis (avoirs propres) ou comptes de tiers (destinataires de dépôts)
CREATE TABLE IF NOT EXISTS bank_accounts (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id),
  bank_name TEXT NOT NULL,
  account_label TEXT NOT NULL,
  holder_name TEXT,
  account_number_enc TEXT,            -- chiffré AES-256-GCM
  account_number_masked TEXT,
  currency CHAR(3) NOT NULL,
  opening_balance NUMERIC(20,2) NOT NULL DEFAULT 0,
  opening_date DATE NOT NULL,
  is_tracked BOOLEAN NOT NULL DEFAULT true,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS categories (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id),
  parent_id UUID REFERENCES categories(id),
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('depense','entree','autre')),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS beneficiaries (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id),
  name TEXT NOT NULL,
  contact TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_beneficiaries_name ON beneficiaries (workspace_id, lower(name));

CREATE TABLE IF NOT EXISTS loans (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id),
  debtor_name TEXT NOT NULL,
  debtor_contact TEXT,
  loan_date DATE NOT NULL,
  principal NUMERIC(20,2) NOT NULL CHECK (principal > 0),
  currency CHAR(3) NOT NULL,
  purpose TEXT,
  due_date DATE,
  in_dispute BOOLEAN NOT NULL DEFAULT false,
  observations TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS transactions (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id),
  seq INTEGER NOT NULL,
  number TEXT NOT NULL,
  op_date TIMESTAMP NOT NULL,            -- heure locale de l espace de travail
  op_type TEXT NOT NULL,
  amount NUMERIC(20,2) NOT NULL CHECK (amount > 0),
  currency CHAR(3) NOT NULL,
  category_id UUID REFERENCES categories(id),
  subcategory_id UUID REFERENCES categories(id),
  beneficiary_id UUID REFERENCES beneficiaries(id),
  beneficiary_name TEXT,
  label TEXT NOT NULL,
  source_kind TEXT CHECK (source_kind IN ('cash','bank')),
  source_id UUID,
  dest_kind TEXT CHECK (dest_kind IN ('cash','bank')),
  dest_id UUID,
  dest_amount NUMERIC(20,2),
  dest_currency CHAR(3),
  exchange_rate NUMERIC(20,8),
  third_party_bank TEXT,
  payment_method TEXT,
  reference TEXT,
  project TEXT,
  authorized_by TEXT,
  observations TEXT,
  status TEXT NOT NULL CHECK (status IN ('en_attente','valide','annulee')),
  justification_status TEXT NOT NULL DEFAULT 'non_justifie'
    CHECK (justification_status IN ('justifie','partiel','non_justifie','en_attente')),
  adjustment_sign SMALLINT,
  loan_id UUID REFERENCES loans(id),
  deposit_confirmed BOOLEAN NOT NULL DEFAULT false,
  deposit_confirmed_at TIMESTAMPTZ,
  recurring_id UUID,
  source_tx_id UUID,
  cancel_reason TEXT,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by UUID,
  updated_at TIMESTAMPTZ,
  validated_by UUID,
  validated_at TIMESTAMPTZ,
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (workspace_id, seq),
  UNIQUE (workspace_id, number)
);
CREATE INDEX IF NOT EXISTS ix_tx_ws_date ON transactions (workspace_id, op_date);

-- Écritures en partie double : pour chaque transaction et chaque devise, la somme est nulle.
CREATE TABLE IF NOT EXISTS transaction_entries (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id),
  transaction_id UUID NOT NULL REFERENCES transactions(id),
  account_kind TEXT NOT NULL CHECK (account_kind IN ('cash','bank','third_party_bank','external','expense','receivable','gap','fx')),
  account_ref UUID,
  currency CHAR(3) NOT NULL,
  amount NUMERIC(20,2) NOT NULL CHECK (amount <> 0)
);
CREATE INDEX IF NOT EXISTS ix_entries_tx ON transaction_entries (transaction_id);
CREATE INDEX IF NOT EXISTS ix_entries_account ON transaction_entries (workspace_id, account_kind, account_ref);

-- Contrôle d'intégrité : écritures équilibrées par devise (vérifié en fin de transaction SQL)
CREATE OR REPLACE FUNCTION cp_check_balanced() RETURNS trigger AS $$
DECLARE bad RECORD;
BEGIN
  FOR bad IN
    SELECT currency, SUM(amount) AS s FROM transaction_entries
    WHERE transaction_id = COALESCE(NEW.transaction_id, OLD.transaction_id)
    GROUP BY currency HAVING SUM(amount) <> 0
  LOOP
    RAISE EXCEPTION 'Écritures déséquilibrées pour la transaction % (devise %, écart %)',
      COALESCE(NEW.transaction_id, OLD.transaction_id), bad.currency, bad.s;
  END LOOP;
  RETURN NULL;
END; $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_entries_balanced ON transaction_entries;
CREATE CONSTRAINT TRIGGER trg_entries_balanced
  AFTER INSERT OR UPDATE OR DELETE ON transaction_entries
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION cp_check_balanced();

-- Interdiction de supprimer physiquement une transaction validée
CREATE OR REPLACE FUNCTION cp_forbid_delete_validated() RETURNS trigger AS $$
BEGIN
  IF OLD.status <> 'en_attente' THEN
    RAISE EXCEPTION 'Suppression interdite : la transaction % doit être annulée, pas supprimée', OLD.number;
  END IF;
  RETURN OLD;
END; $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_tx_no_delete ON transactions;
CREATE TRIGGER trg_tx_no_delete BEFORE DELETE ON transactions
  FOR EACH ROW EXECUTE FUNCTION cp_forbid_delete_validated();

CREATE TABLE IF NOT EXISTS repayments (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id),
  loan_id UUID NOT NULL REFERENCES loans(id),
  transaction_id UUID NOT NULL REFERENCES transactions(id),
  kind TEXT NOT NULL DEFAULT 'remboursement' CHECK (kind IN ('remboursement','regularisation')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS attachments (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id),
  transaction_id UUID REFERENCES transactions(id),
  loan_id UUID REFERENCES loans(id),
  doc_type TEXT NOT NULL,
  filename TEXT NOT NULL,
  mime TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  iv TEXT NOT NULL,
  auth_tag TEXT NOT NULL,
  uploaded_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  is_archived BOOLEAN NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS exchange_rates (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id),
  rate_date DATE NOT NULL,
  from_currency CHAR(3) NOT NULL,
  to_currency CHAR(3) NOT NULL,
  rate NUMERIC(20,8) NOT NULL CHECK (rate > 0),
  source TEXT,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cash_closures (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id),
  cash_account_id UUID NOT NULL REFERENCES cash_accounts(id),
  closure_date DATE NOT NULL,
  opening_balance NUMERIC(20,2) NOT NULL,
  total_in NUMERIC(20,2) NOT NULL,
  total_out NUMERIC(20,2) NOT NULL,
  total_deposits NUMERIC(20,2) NOT NULL,
  adjustments NUMERIC(20,2) NOT NULL,
  theoretical_balance NUMERIC(20,2) NOT NULL,
  physical_balance NUMERIC(20,2) NOT NULL,
  gap NUMERIC(20,2) NOT NULL,
  gap_treatment TEXT,
  gap_explanation TEXT,
  observations TEXT,
  denominations JSONB,
  status TEXT NOT NULL CHECK (status IN ('validee','ecart_en_cours','reouverte')),
  adjustment_transaction_id UUID REFERENCES transactions(id),
  closing_balance NUMERIC(20,2) NOT NULL,
  validated_by UUID,
  validated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reopened_by UUID,
  reopened_at TIMESTAMPTZ,
  reopen_reason TEXT
);

-- Rapprochements bancaires (relevés)
CREATE TABLE IF NOT EXISTS reconciliations (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id),
  bank_account_id UUID NOT NULL REFERENCES bank_accounts(id),
  statement_date DATE NOT NULL,
  statement_balance NUMERIC(20,2) NOT NULL,
  theoretical_balance NUMERIC(20,2) NOT NULL,
  gap NUMERIC(20,2) NOT NULL,
  notes TEXT,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS recurring_operations (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id),
  template JSONB NOT NULL,
  frequency TEXT NOT NULL CHECK (frequency IN ('quotidienne','hebdomadaire','mensuelle')),
  next_date DATE NOT NULL,
  end_date DATE,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS reports (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id),
  report_type TEXT NOT NULL,
  format TEXT NOT NULL,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  currency CHAR(3) NOT NULL,
  params JSONB,
  sha256 TEXT,
  generated_by UUID,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGSERIAL PRIMARY KEY,
  workspace_id UUID,
  user_id UUID,
  user_name TEXT,
  entity TEXT NOT NULL,
  entity_id TEXT,
  action TEXT NOT NULL,
  old_value JSONB,
  new_value JSONB,
  reason TEXT,
  ip TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_audit_ws ON audit_logs (workspace_id, created_at DESC);

-- Le journal d'audit est en ajout seul
CREATE OR REPLACE FUNCTION cp_audit_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Le journal d''audit est en ajout seul';
END; $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_audit_append_only ON audit_logs;
CREATE TRIGGER trg_audit_append_only BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION cp_audit_append_only();

INSERT INTO roles (code, label, permissions) VALUES
  ('admin', 'Administrateur', '["read","write","validate","close","reopen","admin","export"]'),
  ('gestionnaire', 'Gestionnaire de caisse', '["read","write","close","export"]'),
  ('validateur', 'Validateur', '["read","validate","close","reopen","export"]'),
  ('lecture', 'Consultation uniquement', '["read"]')
ON CONFLICT (code) DO UPDATE SET label = EXCLUDED.label, permissions = EXCLUDED.permissions;

INSERT INTO schema_migrations (version) VALUES (1) ON CONFLICT DO NOTHING;
