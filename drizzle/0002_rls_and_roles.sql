SET lock_timeout = '2s';
SET statement_timeout = '30s';

-- 1. Least-Privilege Runtime Role (NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    CREATE ROLE app_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  ELSE
    ALTER ROLE app_runtime NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_runtime;
REVOKE UPDATE, DELETE ON public.admin_audit_logs FROM app_runtime;

-- 2. Identity & Governance RLS Policies (ENABLE + FORCE)
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS users_select_policy ON public.users;
CREATE POLICY users_select_policy ON public.users
  FOR SELECT TO PUBLIC
  USING (
    id = NULLIF(current_setting('app.user_id', true), '')::uuid
    OR current_setting('app.system_scope', true) IN ('auth', 'admin_directory')
  );

DROP POLICY IF EXISTS users_insert_policy ON public.users;
CREATE POLICY users_insert_policy ON public.users
  FOR INSERT TO PUBLIC
  WITH CHECK (current_setting('app.system_scope', true) = 'auth');

DROP POLICY IF EXISTS users_update_policy ON public.users;
CREATE POLICY users_update_policy ON public.users
  FOR UPDATE TO PUBLIC
  USING (
    id = NULLIF(current_setting('app.user_id', true), '')::uuid
    OR current_setting('app.system_scope', true) IN ('auth', 'admin_directory')
  )
  WITH CHECK (
    id = NULLIF(current_setting('app.user_id', true), '')::uuid
    OR current_setting('app.system_scope', true) IN ('auth', 'admin_directory')
  );

ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sessions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sessions_isolation_policy ON public.sessions;
CREATE POLICY sessions_isolation_policy ON public.sessions
  FOR ALL TO app_runtime
  USING (
    user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
    OR current_setting('app.system_scope', true) = 'auth'
  )
  WITH CHECK (
    user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
    OR current_setting('app.system_scope', true) = 'auth'
  );

ALTER TABLE public.auth_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_accounts FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS auth_accounts_isolation_policy ON public.auth_accounts;
CREATE POLICY auth_accounts_isolation_policy ON public.auth_accounts
  FOR ALL TO PUBLIC
  USING (
    user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
    OR current_setting('app.system_scope', true) = 'auth'
  )
  WITH CHECK (
    user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
    OR current_setting('app.system_scope', true) = 'auth'
  );

ALTER TABLE public.verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verifications FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS verifications_auth_policy ON public.verifications;
CREATE POLICY verifications_auth_policy ON public.verifications
  FOR ALL TO app_runtime
  USING (current_setting('app.system_scope', true) = 'auth')
  WITH CHECK (current_setting('app.system_scope', true) = 'auth');

ALTER TABLE public.invite_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invite_codes FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS invite_codes_select_policy ON public.invite_codes;
CREATE POLICY invite_codes_select_policy ON public.invite_codes
  FOR SELECT TO PUBLIC
  USING (current_setting('app.system_scope', true) IN ('auth', 'admin_directory'));

DROP POLICY IF EXISTS invite_codes_insert_policy ON public.invite_codes;
CREATE POLICY invite_codes_insert_policy ON public.invite_codes
  FOR INSERT TO PUBLIC
  WITH CHECK (current_setting('app.system_scope', true) = 'admin_directory');

DROP POLICY IF EXISTS invite_codes_update_policy ON public.invite_codes;
CREATE POLICY invite_codes_update_policy ON public.invite_codes
  FOR UPDATE TO PUBLIC
  USING (current_setting('app.system_scope', true) IN ('auth', 'admin_directory'))
  WITH CHECK (current_setting('app.system_scope', true) IN ('auth', 'admin_directory'));

ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_audit_logs FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS admin_audit_logs_select_policy ON public.admin_audit_logs;
CREATE POLICY admin_audit_logs_select_policy ON public.admin_audit_logs
  FOR SELECT TO app_runtime
  USING (current_setting('app.system_scope', true) IN ('admin_catalog', 'admin_directory'));

DROP POLICY IF EXISTS admin_audit_logs_insert_policy ON public.admin_audit_logs;
CREATE POLICY admin_audit_logs_insert_policy ON public.admin_audit_logs
  FOR INSERT TO app_runtime
  WITH CHECK (current_setting('app.system_scope', true) IN ('admin_catalog', 'admin_directory'));

-- 3. Global Catalog & Market Cache RLS Policies (ENABLE + FORCE)
ALTER TABLE public.instruments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.instruments FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS instruments_select_policy ON public.instruments;
CREATE POLICY instruments_select_policy ON public.instruments
  FOR SELECT TO PUBLIC
  USING (true);

DROP POLICY IF EXISTS instruments_admin_write_policy ON public.instruments;
CREATE POLICY instruments_admin_write_policy ON public.instruments
  FOR ALL TO PUBLIC
  USING (current_setting('app.system_scope', true) = 'admin_catalog')
  WITH CHECK (current_setting('app.system_scope', true) = 'admin_catalog');

ALTER TABLE public.market_quotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.market_quotes FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS market_quotes_select_policy ON public.market_quotes;
CREATE POLICY market_quotes_select_policy ON public.market_quotes
  FOR SELECT TO app_runtime
  USING (true);

DROP POLICY IF EXISTS market_quotes_sync_insert_policy ON public.market_quotes;
CREATE POLICY market_quotes_sync_insert_policy ON public.market_quotes
  FOR INSERT TO app_runtime
  WITH CHECK (current_setting('app.system_scope', true) = 'market_sync');

DROP POLICY IF EXISTS market_quotes_sync_update_policy ON public.market_quotes;
CREATE POLICY market_quotes_sync_update_policy ON public.market_quotes
  FOR UPDATE TO app_runtime
  USING (current_setting('app.system_scope', true) = 'market_sync')
  WITH CHECK (current_setting('app.system_scope', true) = 'market_sync');

ALTER TABLE public.fx_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fx_rates FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS fx_rates_select_policy ON public.fx_rates;
CREATE POLICY fx_rates_select_policy ON public.fx_rates
  FOR SELECT TO app_runtime
  USING (true);

DROP POLICY IF EXISTS fx_rates_sync_insert_policy ON public.fx_rates;
CREATE POLICY fx_rates_sync_insert_policy ON public.fx_rates
  FOR INSERT TO app_runtime
  WITH CHECK (current_setting('app.system_scope', true) = 'market_sync');

DROP POLICY IF EXISTS fx_rates_sync_update_policy ON public.fx_rates;
CREATE POLICY fx_rates_sync_update_policy ON public.fx_rates
  FOR UPDATE TO app_runtime
  USING (current_setting('app.system_scope', true) = 'market_sync')
  WITH CHECK (current_setting('app.system_scope', true) = 'market_sync');

ALTER TABLE public.sync_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sync_jobs FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sync_jobs_select_policy ON public.sync_jobs;
CREATE POLICY sync_jobs_select_policy ON public.sync_jobs
  FOR SELECT TO app_runtime
  USING (current_setting('app.system_scope', true) IN ('admin_catalog', 'admin_directory', 'market_sync'));

DROP POLICY IF EXISTS sync_jobs_insert_policy ON public.sync_jobs;
CREATE POLICY sync_jobs_insert_policy ON public.sync_jobs
  FOR INSERT TO app_runtime
  WITH CHECK (current_setting('app.system_scope', true) = 'market_sync');

DROP POLICY IF EXISTS sync_jobs_update_policy ON public.sync_jobs;
CREATE POLICY sync_jobs_update_policy ON public.sync_jobs
  FOR UPDATE TO app_runtime
  USING (current_setting('app.system_scope', true) = 'market_sync')
  WITH CHECK (current_setting('app.system_scope', true) = 'market_sync');

-- 4. Strictly Tenant-Isolated Portfolio Tables (ENABLE + FORCE + AS RESTRICTIVE, ZERO Admin/System Bypass)
ALTER TABLE public.accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounts FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS accounts_runtime_base ON public.accounts;
CREATE POLICY accounts_runtime_base ON public.accounts
  AS PERMISSIVE FOR ALL TO app_runtime
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS accounts_tenant_isolation ON public.accounts;
CREATE POLICY accounts_tenant_isolation ON public.accounts
  AS RESTRICTIVE FOR ALL TO app_runtime
  USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
  WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS transactions_runtime_base ON public.transactions;
CREATE POLICY transactions_runtime_base ON public.transactions
  AS PERMISSIVE FOR ALL TO app_runtime
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS transactions_tenant_isolation ON public.transactions;
CREATE POLICY transactions_tenant_isolation ON public.transactions
  AS RESTRICTIVE FOR ALL TO app_runtime
  USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
  WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE public.user_instrument_overrides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_instrument_overrides FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS overrides_runtime_base ON public.user_instrument_overrides;
CREATE POLICY overrides_runtime_base ON public.user_instrument_overrides
  AS PERMISSIVE FOR ALL TO app_runtime
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS overrides_tenant_isolation ON public.user_instrument_overrides;
CREATE POLICY overrides_tenant_isolation ON public.user_instrument_overrides
  AS RESTRICTIVE FOR ALL TO app_runtime
  USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
  WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE public.user_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_tags FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS user_tags_runtime_base ON public.user_tags;
CREATE POLICY user_tags_runtime_base ON public.user_tags
  AS PERMISSIVE FOR ALL TO app_runtime
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS user_tags_tenant_isolation ON public.user_tags;
CREATE POLICY user_tags_tenant_isolation ON public.user_tags
  AS RESTRICTIVE FOR ALL TO app_runtime
  USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
  WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE public.instrument_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.instrument_tags FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS instrument_tags_runtime_base ON public.instrument_tags;
CREATE POLICY instrument_tags_runtime_base ON public.instrument_tags
  AS PERMISSIVE FOR ALL TO app_runtime
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS instrument_tags_tenant_isolation ON public.instrument_tags;
CREATE POLICY instrument_tags_tenant_isolation ON public.instrument_tags
  AS RESTRICTIVE FOR ALL TO app_runtime
  USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
  WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

-- 5. Non-PII Active Instrument Discovery for Market Sync
-- Owner-scoped read policy ONLY for current_user (migration owner executing SECURITY DEFINER),
-- never granted to app_runtime. Let's make sure SECURITY DEFINER runs as migration owner:
-- if the migration owner is non-superuser without BYPASSRLS (e.g., Neon neondb_owner),
-- creating a policy for CURRENT_USER or granting BYPASSRLS is needed for the owner ONLY
-- inside this single non-PII function. Even safer: grant SELECT policy to CURRENT_USER ONLY
-- if CURRENT_USER != 'app_runtime'.
DO $$
BEGIN
  IF current_user <> 'app_runtime' THEN
    EXECUTE format(
      'DROP POLICY IF EXISTS transactions_owner_sync_discovery ON public.transactions; ' ||
      'CREATE POLICY transactions_owner_sync_discovery ON public.transactions FOR SELECT TO %I USING (true);',
      current_user
    );
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.get_distinct_active_instrument_ids()
RETURNS TABLE(instrument_id uuid)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT DISTINCT t.instrument_id
  FROM public.transactions t;
$$;

REVOKE ALL ON FUNCTION public.get_distinct_active_instrument_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_distinct_active_instrument_ids() TO app_runtime;

-- 6. Least-Privilege Session Revocation for Admin User Suspension (SEC-03)
-- Allows admin_directory scope to delete a suspended user's active sessions
-- without granting SELECT visibility on session tokens to admin_directory.
DO $$
BEGIN
  IF current_user <> 'app_runtime' THEN
    EXECUTE format(
      'DROP POLICY IF EXISTS sessions_owner_revoke ON public.sessions; ' ||
      'CREATE POLICY sessions_owner_revoke ON public.sessions FOR ALL TO %I USING (true) WITH CHECK (true);',
      current_user
    );
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.revoke_user_sessions(p_user_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_deleted integer := 0;
BEGIN
  IF current_setting('app.system_scope', true) IS DISTINCT FROM 'admin_directory' THEN
    RAISE EXCEPTION 'forbidden: revoke_user_sessions requires admin_directory scope'
      USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.sessions WHERE user_id = p_user_id;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.revoke_user_sessions(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.revoke_user_sessions(uuid) TO app_runtime;
