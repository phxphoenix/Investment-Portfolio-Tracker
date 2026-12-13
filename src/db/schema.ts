import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull().unique(),
    emailVerified: boolean("email_verified").notNull().default(false),
    name: text("name").notNull(),
    image: text("image"),
    role: text("role", { enum: ["USER", "ADMIN"] })
      .notNull()
      .default("USER"),
    tier: text("tier", { enum: ["FREE", "PRO"] })
      .notNull()
      .default("FREE"),
    status: text("status", { enum: ["ACTIVE", "SUSPENDED"] })
      .notNull()
      .default("ACTIVE"),
    baseCurrency: text("base_currency").notNull().default("PLN"),
    privacyMode: boolean("privacy_mode").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check("chk_users_role", sql`${table.role} IN ('USER', 'ADMIN')`),
    check("chk_users_tier", sql`${table.tier} IN ('FREE', 'PRO')`),
    check("chk_users_status", sql`${table.status} IN ('ACTIVE', 'SUSPENDED')`),
    check("chk_users_base_currency", sql`char_length(${table.baseCurrency}) = 3`),
  ]
);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("idx_sessions_user_id").on(table.userId)]
);

export const authAccounts = pgTable(
  "auth_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    password: text("password"),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    scope: text("scope"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", {
      withTimezone: true,
    }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", {
      withTimezone: true,
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_auth_accounts_user_id").on(table.userId),
    unique("uq_auth_accounts_provider_account").on(
      table.providerId,
      table.accountId
    ),
  ]
);

export const verifications = pgTable("verifications", {
  id: uuid("id").primaryKey().defaultRandom(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const inviteCodes = pgTable(
  "invite_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    codeHash: text("code_hash").notNull().unique(),
    codePrefix: text("code_prefix").notNull(),
    createdByAdminId: uuid("created_by_admin_id").references(() => users.id, {
      onDelete: "set null",
    }),
    usedByUserId: uuid("used_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    maxUses: integer("max_uses").notNull().default(1),
    usedCount: integer("used_count").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check("chk_invite_codes_max_uses", sql`${table.maxUses} > 0`),
    check("chk_invite_codes_used_count", sql`${table.usedCount} >= 0`),
  ]
);

export const adminAuditLogs = pgTable(
  "admin_audit_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    adminUserId: uuid("admin_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    action: text("action").notNull(),
    targetType: text("target_type").notNull(),
    targetId: text("target_id").notNull(),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    correlationId: text("correlation_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_admin_audit_logs_created").on(table.createdAt, table.id),
  ]
);

export const instruments = pgTable(
  "instruments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    isin: text("isin"),
    ticker: text("ticker").notNull(),
    mic: text("mic", {
      enum: ["XWAR", "XETR", "XLON", "XNYS", "XNAS", "CRYPTO"],
    }).notNull(),
    name: text("name").notNull(),
    assetClass: text("asset_class", {
      enum: ["ETF", "STOCK", "CRYPTO", "BOND", "COMMODITY", "CASH"],
    }).notNull(),
    listingCountry: text("listing_country").notNull(),
    exposureRegion: text("exposure_region").notNull(),
    currency: text("currency").notNull(),
    providerSymbolMap: jsonb("provider_symbol_map")
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    isActive: boolean("is_active").notNull().default(true),
    verified: boolean("verified").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("uq_instruments_ticker_mic").on(table.ticker, table.mic),
    uniqueIndex("uq_instruments_isin_mic")
      .on(table.isin, table.mic)
      .where(sql`${table.isin} IS NOT NULL`),
    check(
      "chk_instruments_mic",
      sql`${table.mic} IN ('XWAR', 'XETR', 'XLON', 'XNYS', 'XNAS', 'CRYPTO')`
    ),
    check(
      "chk_instruments_asset_class",
      sql`${table.assetClass} IN ('ETF', 'STOCK', 'CRYPTO', 'BOND', 'COMMODITY', 'CASH')`
    ),
    check("chk_instruments_currency", sql`char_length(${table.currency}) = 3`),
  ]
);

export const marketQuotes = pgTable(
  "market_quotes",
  {
    instrumentId: uuid("instrument_id")
      .primaryKey()
      .references(() => instruments.id, { onDelete: "cascade" }),
    price: numeric("price", { precision: 20, scale: 8 }).notNull(),
    currency: text("currency").notNull(),
    previousClose: numeric("previous_close", { precision: 20, scale: 8 }),
    changePct: numeric("change_pct", { precision: 10, scale: 4 }),
    asOf: timestamp("as_of", { withTimezone: true }).notNull(),
    source: text("source").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check("chk_market_quotes_price", sql`${table.price} >= 0`),
    check("chk_market_quotes_currency", sql`char_length(${table.currency}) = 3`),
  ]
);

export const fxRates = pgTable(
  "fx_rates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    baseCurrency: text("base_currency").notNull(),
    quoteCurrency: text("quote_currency").notNull(),
    rate: numeric("rate", { precision: 20, scale: 8 }).notNull(),
    rateDate: date("rate_date", { mode: "string" }).notNull(),
    source: text("source").notNull(),
    asOf: timestamp("as_of", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("uq_fx_rates_pair_date").on(
      table.baseCurrency,
      table.quoteCurrency,
      table.rateDate
    ),
    index("idx_fx_rates_lookup").on(
      table.baseCurrency,
      table.quoteCurrency,
      table.rateDate
    ),
    check("chk_fx_rates_rate", sql`${table.rate} > 0`),
  ]
);

export const syncJobs = pgTable(
  "sync_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobType: text("job_type", {
      enum: ["EQUITIES_ETF", "CRYPTO", "FX", "FULL"],
    }).notNull(),
    provider: text("provider").notNull(),
    status: text("status", {
      enum: ["RUNNING", "SUCCESS", "PARTIAL", "FAILED"],
    }).notNull(),
    fetchedCount: integer("fetched_count").notNull().default(0),
    failedCount: integer("failed_count").notNull().default(0),
    errorSummary: text("error_summary"),
    detailsJson: jsonb("details_json")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    triggeredBy: text("triggered_by").notNull().default("cron"),
    startedAt: timestamp("started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => [index("idx_sync_jobs_started").on(table.startedAt)]
);

export const accounts = pgTable(
  "accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    brokerType: text("broker_type", {
      enum: ["XTB", "MBANK", "IKE", "IKZE", "CRYPTO", "OTHER"],
    }).notNull(),
    currency: text("currency").notNull().default("PLN"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("uq_accounts_user_name").on(table.userId, table.name),
    unique("uq_accounts_id_user").on(table.id, table.userId),
    index("idx_accounts_user_id").on(table.userId),
  ]
);

export const transactions = pgTable(
  "transactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accountId: uuid("account_id").notNull(),
    instrumentId: uuid("instrument_id")
      .notNull()
      .references(() => instruments.id, { onDelete: "restrict" }),
    type: text("type", {
      enum: ["BUY", "SELL", "DIVIDEND", "WHT", "FEE", "SPLIT"],
    }).notNull(),
    executedAt: timestamp("executed_at", { withTimezone: true }).notNull(),
    quantity: numeric("quantity", { precision: 20, scale: 10 }).notNull(),
    unitPrice: numeric("unit_price", { precision: 20, scale: 8 }).notNull(),
    currency: text("currency").notNull(),
    fxRateToBase: numeric("fx_rate_to_base", {
      precision: 20,
      scale: 8,
    }).notNull(),
    fee: numeric("fee", { precision: 20, scale: 4 }).notNull().default("0"),
    splitRatio: numeric("split_ratio", { precision: 20, scale: 8 }),
    importHash: text("import_hash"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.accountId, table.userId],
      foreignColumns: [accounts.id, accounts.userId],
      name: "fk_transactions_account_tenant",
    }).onDelete("restrict"),
    index("idx_transactions_replay").on(
      table.userId,
      table.accountId,
      table.instrumentId,
      table.executedAt,
      table.createdAt
    ),
    index("idx_transactions_cursor").on(
      table.userId,
      table.executedAt,
      table.id
    ),
    uniqueIndex("uq_transactions_user_import_hash")
      .on(table.userId, table.importHash)
      .where(sql`${table.importHash} IS NOT NULL`),
  ]
);

export const userInstrumentOverrides = pgTable(
  "user_instrument_overrides",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    instrumentId: uuid("instrument_id")
      .notNull()
      .references(() => instruments.id, { onDelete: "cascade" }),
    aliasName: text("alias_name"),
    overrideAssetClass: text("override_asset_class", {
      enum: ["ETF", "STOCK", "CRYPTO", "BOND", "COMMODITY", "CASH"],
    }),
    overrideExposureRegion: text("override_exposure_region"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("uq_user_instrument_overrides_user_instr").on(
      table.userId,
      table.instrumentId
    ),
  ]
);

export const userTags = pgTable(
  "user_tags",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    colorToken: text("color_token", {
      enum: ["viz-1", "viz-2", "viz-3", "viz-4", "viz-5", "viz-6"],
    })
      .notNull()
      .default("viz-1"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("uq_user_tags_id_user").on(table.id, table.userId),
    uniqueIndex("uq_user_tags_user_lower_name").on(
      table.userId,
      sql`lower(${table.name})`
    ),
  ]
);

export const instrumentTags = pgTable(
  "instrument_tags",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    instrumentId: uuid("instrument_id")
      .notNull()
      .references(() => instruments.id, { onDelete: "cascade" }),
    tagId: uuid("tag_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({
      columns: [table.userId, table.instrumentId, table.tagId],
      name: "pk_instrument_tags",
    }),
    foreignKey({
      columns: [table.tagId, table.userId],
      foreignColumns: [userTags.id, userTags.userId],
      name: "fk_instrument_tags_tag_tenant",
    }).onDelete("cascade"),
  ]
);

export type UserRow = typeof users.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;
export type InviteCodeRow = typeof inviteCodes.$inferSelect;
export type InstrumentRow = typeof instruments.$inferSelect;
export type MarketQuoteRow = typeof marketQuotes.$inferSelect;
export type FxRateRow = typeof fxRates.$inferSelect;
export type SyncJobRow = typeof syncJobs.$inferSelect;
export type AccountRow = typeof accounts.$inferSelect;
export type TransactionRow = typeof transactions.$inferSelect;
export type UserInstrumentOverrideRow =
  typeof userInstrumentOverrides.$inferSelect;
export type UserTagRow = typeof userTags.$inferSelect;
export type InstrumentTagRow = typeof instrumentTags.$inferSelect;
export type AdminAuditLogRow = typeof adminAuditLogs.$inferSelect;
