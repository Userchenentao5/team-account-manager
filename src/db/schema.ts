import {
  integer,
  sqliteTable,
  text,
  uniqueIndex,
  index,
} from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";

/**
 * REF-02 — curated, seeded currency list (D-01/02/03).
 *
 * `minorUnit` is the authoritative ISO-4217 exponent (JPY = 0, others = 2) that
 * drives all integer-minor-unit money math downstream.
 */
export const currency = sqliteTable("currency", {
  code: text("code").primaryKey(), // ISO-4217 code, e.g. USD/CNY/THB/SGD
  name: text("name").notNull(),
  symbol: text("symbol").notNull().default(""),
  countryCode: text("country_code").notNull().default(""),
  countryName: text("country_name").notNull().default(""),
  minorUnit: integer("minor_unit").notNull(), // JPY=0, others=2 — money authority
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
});

/**
 * REF-01 — user-maintained payment channels.
 *
 * Surrogate `id` PK + FK reference (D-05, never name strings). Uniform
 * soft-delete via `isActive` (D-06) — there is no hard-delete path.
 */
export const paymentChannel = sqliteTable("payment_channel", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  bankCardLast4: text("bank_card_last4").notNull().default(""),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  createdAt: text("created_at")
    .notNull()
    .default(sql`(CURRENT_TIMESTAMP)`),
});

/**
 * FX-01 — exchange-rate cache (Phase 2, D-01/D-02/D-03).
 *
 * One row per currency (`currencyCode` text PK, FK → `currency.code`) so the
 * cache is limited to locally enabled currencies. `rateToUsd` is the X→USD value
 * as a decimal STRING — never a float column (D-02). `fetchedAt` is the ISO
 * wall-clock of the successful fetch and drives both the "rates as of" label
 * (D-05) and the staleness age check (D-07). Staleness itself is computed
 * per-request in Plan 02 (Pattern 3) and is intentionally NOT persisted here.
 */
export const fxRate = sqliteTable("fx_rate", {
  currencyCode: text("currency_code")
    .primaryKey() // one row per currency (D-01)
    .references(() => currency.code), // FK to the seeded currency list
  rateToUsd: text("rate_to_usd").notNull(), // X→USD decimal STRING, never float (D-02)
  fetchedAt: text("fetched_at").notNull(), // ISO wall-clock of successful fetch (D-05/D-07)
});
export type FxRateRow = typeof fxRate.$inferSelect;

export const appSetting = sqliteTable("app_setting", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});
export type AppSettingRow = typeof appSetting.$inferSelect;

/**
 * Phase 3 entity — DECLARED NOW (Pattern 2) so the money/FX-snapshot/period
 * columns never require a backfill migration over live data. All FX/period
 * columns are nullable until Phase 3 populates them.
 */
export const space = sqliteTable("space", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  billingRevision: integer("billing_revision").notNull().default(0),
  name: text("name").notNull(),
  country: text("country").notNull(), // ISO-3166 alpha-2 (D-11)
  paymentChannelId: integer("payment_channel_id")
    .notNull()
    .references(() => paymentChannel.id), // FK preserves integrity (D-07)
  currencyCode: text("currency_code")
    .notNull()
    .references(() => currency.code),
  // money as integer minor units (Pattern 3)
  amountMinor: integer("amount_minor").notNull(),
  seatCapacity: integer("seat_capacity").notNull().default(1),
  // structured subscription period {unit, count} (locked names)
  periodUnit: text("period_unit"), // 'month' | 'quarter' | 'year'
  periodCount: integer("period_count"),
  // FX-snapshot reserved columns (locked names; nullable until Phase 3)
  rateUsed: text("rate_used"), // decimal string, not float
  rateAsOf: text("rate_as_of"),
  rateSource: text("rate_source"),
  amountUsd: integer("amount_usd"), // USD minor units, frozen at payment
  openingDate: text("opening_date"), // first activation time, local YYYY-MM-DDTHH:mm:ss
  currentPeriodStartDate: text("current_period_start_date"), // current paid period start, local YYYY-MM-DDTHH:mm:ss
  expiryDate: text("expiry_date"), // derived from currentPeriodStartDate + period, local YYYY-MM-DDTHH:mm:ss
});

export const motherAccount = sqliteTable("mother_account", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  spaceId: integer("space_id")
    .notNull()
    .unique()
    .references(() => space.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  seatType: text("seat_type").notNull().default("codex"),
  canChangeSeatType: integer("can_change_seat_type", { mode: "boolean" })
    .notNull()
    .default(true),
});
export type MotherAccountRow = typeof motherAccount.$inferSelect;

export const childAccount = sqliteTable("child_account", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  billingRevision: integer("billing_revision").notNull().default(0),
  spaceId: integer("space_id")
    .notNull()
    .references(() => space.id, { onDelete: "cascade" }),
  seatType: text("seat_type").notNull().default("codex"),
  email: text("email").notNull(),
  contact: text("contact").notNull().default(""),
  label: text("label").notNull().default(""),
  joinedDate: text("joined_date").notNull(),
  monthlyAmountMinor: integer("monthly_amount_minor").notNull(),
  monthlyCurrencyCode: text("monthly_currency_code")
    .notNull()
    .references(() => currency.code),
  monthlyRateUsed: text("monthly_rate_used").notNull(),
  monthlyRateAsOf: text("monthly_rate_as_of").notNull(),
  monthlyRateSource: text("monthly_rate_source").notNull(),
  monthlyAmountUsd: integer("monthly_amount_usd").notNull(),
  monthlyPaymentDay: integer("monthly_payment_day").notNull(),
  billingPeriodUnit: text("billing_period_unit").notNull().default("month"),
  billingPeriodCount: integer("billing_period_count").notNull().default(1),
  nextPaymentDate: text("next_payment_date"),
  createdAt: text("created_at")
    .notNull()
    .default(sql`(CURRENT_TIMESTAMP)`),
  updatedAt: text("updated_at")
    .notNull()
    .default(sql`(CURRENT_TIMESTAMP)`),
});
export type ChildAccountRow = typeof childAccount.$inferSelect;

export const childAccountReminderSubscription = sqliteTable(
  "child_account_reminder_subscription",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    childAccountId: integer("child_account_id")
      .notNull()
      .references(() => childAccount.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    createdAt: text("created_at")
      .notNull()
      .default(sql`(CURRENT_TIMESTAMP)`),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`(CURRENT_TIMESTAMP)`),
  },
  (table) => [
    uniqueIndex("child_account_reminder_subscription_once_idx").on(
      table.childAccountId,
    ),
  ],
);
export type ChildAccountReminderSubscriptionRow =
  typeof childAccountReminderSubscription.$inferSelect;

export const childAccountReminderLog = sqliteTable(
  "child_account_reminder_log",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    childAccountId: integer("child_account_id")
      .notNull()
      .references(() => childAccount.id, { onDelete: "cascade" }),
    nextPaymentDate: text("next_payment_date").notNull(),
    recipientEmail: text("recipient_email").notNull(),
    sentAt: text("sent_at").notNull(),
  },
  (table) => [
    uniqueIndex("child_account_reminder_log_once_idx").on(
      table.childAccountId,
      table.nextPaymentDate,
      table.recipientEmail,
    ),
  ],
);
export type ChildAccountReminderLogRow =
  typeof childAccountReminderLog.$inferSelect;

export const spaceExpiryReminderLog = sqliteTable(
  "space_expiry_reminder_log",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    spaceId: integer("space_id")
      .notNull()
      .references(() => space.id, { onDelete: "cascade" }),
    expiryDate: text("expiry_date").notNull(),
    thresholdDays: integer("threshold_days").notNull(),
    reminderDate: text("reminder_date"),
    recipientEmail: text("recipient_email").notNull(),
    sentAt: text("sent_at").notNull(),
  },
  (table) => [
    uniqueIndex("space_expiry_reminder_log_once_idx").on(
      table.spaceId,
      table.expiryDate,
      table.thresholdDays,
      table.reminderDate,
    ),
  ],
);
export type SpaceExpiryReminderLogRow =
  typeof spaceExpiryReminderLog.$inferSelect;

// No FK to targets: successful confirmation snapshots survive target deletion.
export const renewalToken = sqliteTable("renewal_token", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  tokenHash: text("token_hash").notNull().unique(),
  // Existing admin-only links must not silently become bearer authorizations.
  authorization: text("authorization", { enum: ["admin", "bearer"] }).notNull().default("admin"),
  kind: text("kind", { enum: ["space", "child"] }).notNull(),
  targetId: integer("target_id").notNull(),
  recipientEmail: text("recipient_email").notNull(),
  billingRevision: integer("billing_revision").notNull(),
  billingSnapshot: text("billing_snapshot").notNull(),
  oldDate: text("old_date").notNull(),
  createdAt: integer("created_at").notNull(),
  expiresAt: integer("expires_at").notNull(),
  state: text("state", { enum: ["pending", "used", "invalidated"] }).notNull().default("pending"),
}, table => [index("renewal_token_target_idx").on(table.kind, table.targetId, table.state)]);

export const renewalConfirmation = sqliteTable("renewal_confirmation", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  tokenId: integer("token_id").notNull().unique().references(() => renewalToken.id),
  kind: text("kind", { enum: ["space", "child"] }).notNull(),
  targetId: integer("target_id").notNull(),
  spaceId: integer("space_id").notNull(),
  targetName: text("target_name").notNull(),
  oldDate: text("old_date").notNull(),
  newDate: text("new_date").notNull(),
  expectedAmountMinor: integer("expected_amount_minor").notNull(),
  receivedAmountMinor: integer("received_amount_minor"),
  currencyCode: text("currency_code").notNull(),
  minorUnit: integer("minor_unit").notNull(),
  amountUsd: integer("amount_usd"),
  actor: text("actor").notNull(),
  source: text("source").notNull().default("email-confirmation"),
  confirmedAt: text("confirmed_at").notNull(),
});
