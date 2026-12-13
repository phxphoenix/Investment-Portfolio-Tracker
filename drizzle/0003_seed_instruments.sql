-- Baseline Global Instrument Dictionary (Idempotent Seed)
BEGIN;
SELECT set_config('app.system_scope', 'admin_catalog', true);

INSERT INTO public.instruments (
  isin,
  ticker,
  mic,
  name,
  asset_class,
  listing_country,
  exposure_region,
  currency,
  provider_symbol_map,
  is_active,
  verified
) VALUES
  ('IE00BK5BQT80', 'VWCE.DE', 'XETR', 'Vanguard FTSE All-World UCITS ETF (Acc)', 'ETF', 'DE', 'Global', 'EUR', '{"yahoo":"VWCE.DE"}'::jsonb, true, true),
  ('IE00B4L5Y983', 'IWDA.AS', 'XETR', 'iShares Core MSCI World UCITS ETF (Acc)', 'ETF', 'NL', 'Developed Markets', 'EUR', '{"yahoo":"IWDA.AS"}'::jsonb, true, true),
  ('IE00B5BMR087', 'CSPX.L', 'XLON', 'iShares Core S&P 500 UCITS ETF (Acc)', 'ETF', 'GB', 'US', 'USD', '{"yahoo":"CSPX.L"}'::jsonb, true, true),
  ('IE00BM67HN09', 'EIMI.L', 'XLON', 'iShares Core MSCI EM IMI UCITS ETF', 'ETF', 'GB', 'Emerging Markets', 'USD', '{"yahoo":"EIMI.L"}'::jsonb, true, true),
  ('PLOPTTC00011', 'CDR.WA', 'XWAR', 'CD PROJEKT S.A.', 'STOCK', 'PL', 'Poland', 'PLN', '{"yahoo":"CDR.WA"}'::jsonb, true, true),
  ('PLPKO0000016', 'PKO.WA', 'XWAR', 'PKO Bank Polski S.A.', 'STOCK', 'PL', 'Poland', 'PLN', '{"yahoo":"PKO.WA"}'::jsonb, true, true),
  ('PLPKN0000018', 'PKN.WA', 'XWAR', 'ORLEN S.A.', 'STOCK', 'PL', 'Poland', 'PLN', '{"yahoo":"PKN.WA"}'::jsonb, true, true),
  ('US5949181045', 'MSFT', 'XNAS', 'Microsoft Corporation', 'STOCK', 'US', 'US', 'USD', '{"yahoo":"MSFT"}'::jsonb, true, true),
  ('US0378331005', 'AAPL', 'XNAS', 'Apple Inc.', 'STOCK', 'US', 'US', 'USD', '{"yahoo":"AAPL"}'::jsonb, true, true),
  ('US02079K3059', 'GOOGL', 'XNAS', 'Alphabet Inc. Class A', 'STOCK', 'US', 'US', 'USD', '{"yahoo":"GOOGL"}'::jsonb, true, true),
  ('US09247X1019', 'BLK', 'XNYS', 'BlackRock, Inc.', 'STOCK', 'US', 'US', 'USD', '{"yahoo":"BLK"}'::jsonb, true, true),
  (NULL, 'BTC-USD', 'CRYPTO', 'Bitcoin', 'CRYPTO', 'GLOBAL', 'Global', 'USD', '{"coingecko":"bitcoin","binance":"BTCUSDT","yahoo":"BTC-USD"}'::jsonb, true, true),
  (NULL, 'ETH-USD', 'CRYPTO', 'Ethereum', 'CRYPTO', 'GLOBAL', 'Global', 'USD', '{"coingecko":"ethereum","binance":"ETHUSDT","yahoo":"ETH-USD"}'::jsonb, true, true),
  (NULL, 'SOL-USD', 'CRYPTO', 'Solana', 'CRYPTO', 'GLOBAL', 'Global', 'USD', '{"coingecko":"solana","binance":"SOLUSDT","yahoo":"SOL-USD"}'::jsonb, true, true)
ON CONFLICT (ticker, mic) DO NOTHING;

COMMIT;
