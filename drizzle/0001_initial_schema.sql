SET lock_timeout = '2s';
SET statement_timeout = '30s';

-- 1. Identity & Governance Tables
CREATE TABLE IF NOT EXISTS public.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  email_verified boolean NOT NULL DEFAULT false,
  name text NOT NULL,
  image text,
  role text NOT NULL DEFAULT 'USER' CHECK (role IN ('USER', 'ADMIN')),
  tier text NOT NULL DEFAULT 'FREE' CHECK (tier IN ('FREE', 'PRO')),
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED')),
  base_currency text NOT NULL DEFAULT 'PLN' CHECK (char_length(base_currency) = 3),
  privacy_mode boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  token text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  ip_address text,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON public.sessions (user_id);

CREATE TABLE IF NOT EXISTS public.auth_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  account_id text NOT NULL,
  provider_id text NOT NULL,
  password text,
  access_token text,
  refresh_token text,
  id_token text,
  scope text,
  access_token_expires_at timestamptz,
  refresh_token_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_auth_accounts_provider_account UNIQUE (provider_id, account_id)
);

CREATE INDEX IF NOT EXISTS idx_auth_accounts_user_id ON public.auth_accounts (user_id);

CREATE TABLE IF NOT EXISTS public.verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  identifier text NOT NULL,
  value text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.invite_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code_hash text NOT NULL UNIQUE,
  code_prefix text NOT NULL,
  created_by_admin_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  used_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  max_uses integer NOT NULL DEFAULT 1 CHECK (max_uses > 0),
  used_count integer NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  expires_at timestamptz,
  revoked_at timestamptz,
  consumed_at timestamptz,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.admin_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  action text NOT NULL,
  target_type text NOT NULL,
  target_id text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  correlation_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_created ON public.admin_audit_logs (created_at DESC, id DESC);

-- 2. Global Catalog & Market Data Cache Tables
CREATE TABLE IF NOT EXISTS public.instruments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  isin text,
  ticker text NOT NULL,
  mic text NOT NULL CHECK (mic IN ('XWAR', 'XETR', 'XLON', 'XNYS', 'XNAS', 'CRYPTO')),
  name text NOT NULL,
  asset_class text NOT NULL CHECK (asset_class IN ('ETF', 'STOCK', 'CRYPTO', 'BOND', 'COMMODITY', 'CASH')),
  listing_country text NOT NULL,
  exposure_region text NOT NULL,
  currency text NOT NULL CHECK (char_length(currency) = 3),
  provider_symbol_map jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_active boolean NOT NULL DEFAULT true,
  verified boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_instruments_ticker_mic UNIQUE (ticker, mic)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_instruments_isin_mic
  ON public.instruments (isin, mic)
  WHERE isin IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.market_quotes (
  instrument_id uuid PRIMARY KEY REFERENCES public.instruments(id) ON DELETE CASCADE,
  price numeric(20, 8) NOT NULL CHECK (price >= 0),
  currency text NOT NULL CHECK (char_length(currency) = 3),
  previous_close numeric(20, 8),
  change_pct numeric(10, 4),
  as_of timestamptz NOT NULL,
  source text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.fx_rates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  base_currency text NOT NULL CHECK (char_length(base_currency) = 3),
  quote_currency text NOT NULL CHECK (char_length(quote_currency) = 3),
  rate numeric(20, 8) NOT NULL CHECK (rate > 0),
  rate_date date NOT NULL,
  source text NOT NULL,
  as_of timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_fx_rates_pair_date UNIQUE (base_currency, quote_currency, rate_date)
);

CREATE INDEX IF NOT EXISTS idx_fx_rates_lookup
  ON public.fx_rates (base_currency, quote_currency, rate_date DESC);

CREATE TABLE IF NOT EXISTS public.sync_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_type text NOT NULL CHECK (job_type IN ('EQUITIES_ETF', 'CRYPTO', 'FX', 'FULL')),
  provider text NOT NULL,
  status text NOT NULL CHECK (status IN ('RUNNING', 'SUCCESS', 'PARTIAL', 'FAILED')),
  fetched_count integer NOT NULL DEFAULT 0,
  failed_count integer NOT NULL DEFAULT 0,
  error_summary text,
  details_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  triggered_by text NOT NULL DEFAULT 'cron',
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_sync_jobs_started ON public.sync_jobs (started_at DESC);

-- 3. Strictly Tenant-Isolated Portfolio Tables
CREATE TABLE IF NOT EXISTS public.accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  broker_type text NOT NULL CHECK (broker_type IN ('XTB', 'MBANK', 'IKE', 'IKZE', 'CRYPTO', 'OTHER')),
  currency text NOT NULL DEFAULT 'PLN' CHECK (char_length(currency) = 3),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_accounts_user_name UNIQUE (user_id, name),
  CONSTRAINT uq_accounts_id_user UNIQUE (id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_accounts_user_id ON public.accounts (user_id);

CREATE TABLE IF NOT EXISTS public.transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  account_id uuid NOT NULL,
  instrument_id uuid NOT NULL REFERENCES public.instruments(id) ON DELETE RESTRICT,
  type text NOT NULL CHECK (type IN ('BUY', 'SELL', 'DIVIDEND', 'WHT', 'FEE', 'SPLIT')),
  executed_at timestamptz NOT NULL,
  quantity numeric(20, 10) NOT NULL CHECK (quantity >= 0),
  unit_price numeric(20, 8) NOT NULL CHECK (unit_price >= 0),
  currency text NOT NULL CHECK (char_length(currency) = 3),
  fx_rate_to_base numeric(20, 8) NOT NULL CHECK (fx_rate_to_base > 0),
  fee numeric(20, 4) NOT NULL DEFAULT 0 CHECK (fee >= 0),
  split_ratio numeric(20, 8) CHECK (split_ratio IS NULL OR split_ratio > 0),
  import_hash text,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_transactions_account_tenant
    FOREIGN KEY (account_id, user_id)
    REFERENCES public.accounts(id, user_id)
    ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_transactions_replay
  ON public.transactions (user_id, account_id, instrument_id, executed_at ASC, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_transactions_cursor
  ON public.transactions (user_id, executed_at DESC, id DESC);

CREATE UNIQUE INDEX IF NOT EXISTS uq_transactions_user_import_hash
  ON public.transactions (user_id, import_hash)
  WHERE import_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.user_instrument_overrides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  instrument_id uuid NOT NULL REFERENCES public.instruments(id) ON DELETE CASCADE,
  alias_name text,
  override_asset_class text CHECK (
    override_asset_class IS NULL
    OR override_asset_class IN ('ETF', 'STOCK', 'CRYPTO', 'BOND', 'COMMODITY', 'CASH')
  ),
  override_exposure_region text,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_user_instrument_overrides_user_instr UNIQUE (user_id, instrument_id)
);

CREATE TABLE IF NOT EXISTS public.user_tags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  color_token text NOT NULL DEFAULT 'viz-1' CHECK (
    color_token IN ('viz-1', 'viz-2', 'viz-3', 'viz-4', 'viz-5', 'viz-6')
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_user_tags_id_user UNIQUE (id, user_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_user_tags_user_lower_name
  ON public.user_tags (user_id, lower(name));

CREATE TABLE IF NOT EXISTS public.instrument_tags (
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  instrument_id uuid NOT NULL REFERENCES public.instruments(id) ON DELETE CASCADE,
  tag_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pk_instrument_tags PRIMARY KEY (user_id, instrument_id, tag_id),
  CONSTRAINT fk_instrument_tags_tag_tenant
    FOREIGN KEY (tag_id, user_id)
    REFERENCES public.user_tags(id, user_id)
    ON DELETE CASCADE
);
