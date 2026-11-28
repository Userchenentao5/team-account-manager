import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { eq } from "drizzle-orm";
import { appSetting } from "./schema";

type Db = BetterSQLite3Database<Record<string, unknown>>;

const RENEWAL_BASE_URL_KEY = "reminder.renewalBaseUrl";
export function getRenewalBaseUrl(db: Db): string {
  return db.select().from(appSetting).where(eq(appSetting.key, RENEWAL_BASE_URL_KEY)).get()?.value ?? "";
}
export function setRenewalBaseUrl(db: Db, value: string): void {
  db.insert(appSetting).values({ key: RENEWAL_BASE_URL_KEY, value })
    .onConflictDoUpdate({ target: appSetting.key, set: { value } }).run();
}

export const DEFAULT_STATUS_THRESHOLDS = {
  spaceSoonDays: 7,
  childAccountSoonDays: 7,
} as const;

export const DEFAULT_SPACE_EMAIL_TEMPLATE_SUBJECT = "{spaceName}空间到期提醒";
export const DEFAULT_SPACE_EMAIL_TEMPLATE_BODY =
  "<p>请在空间到期前确认续费安排，并检查 <strong>{paymentChannelName}</strong> 的支付状态。</p><p>续费完成后，请及时更新空间的到期时间。</p>";
const LEGACY_SPACE_EMAIL_TEMPLATE_BODIES = new Set([
  "{spaceName}空间即将在{daysUntilExpiry}天后到期，支付渠道{paymentChannelName}需要支付{spaceName}空间{amountUsd} USD。",
]);

export const DEFAULT_CHILD_ACCOUNT_EMAIL_REMINDER_SEND_TIME = "09:00";
export const DEFAULT_CHILD_ACCOUNT_EMAIL_TEMPLATE_SUBJECT =
  "{spaceName} 子账号到期提醒";
export const DEFAULT_CHILD_ACCOUNT_EMAIL_TEMPLATE_BODY =
  "<p>请联系 <strong>{contact}</strong> 确认续费与收款。</p><p>收款后，请及时更新子账号的下一付款日。</p>";
const LEGACY_CHILD_ACCOUNT_EMAIL_TEMPLATE_BODIES = new Set([
  "{spaceName} 空间的子账号 {childAccountEmail} 今天到期，联系人：{contact}，应收金额：{amount} {currencyCode}。",
  "<p>{spaceName} 的子账号 <strong>{childAccountEmail}</strong> 今天到期。</p><p>应收金额：{amount} {currencyCode}，下一付款日：{nextPaymentDate}。</p>",
  "<p>{spaceName} 的子账号 <strong>{childAccountEmail}</strong> 今天到期。</p><p>应收金额：{amountUsd} USD，下一付款日：{nextPaymentDate}。</p>",
]);

export type StatusThresholds = {
  spaceSoonDays: number;
  childAccountSoonDays: number;
};

export type SpaceEmailReminderSettings = {
  enabled: boolean;
  recipientEmail: string;
  smtpUrl: string;
  smtpFrom: string;
  templateSubject: string;
  templateBody: string;
};

export type ChildAccountEmailReminderSettings = {
  enabled: boolean;
  recipientEmail: string;
  sendTime: string;
  smtpUrl: string;
  smtpFrom: string;
  templateSubject: string;
  templateBody: string;
};

const SPACE_SOON_DAYS_KEY = "space.status.soonDays";
const CHILD_ACCOUNT_SOON_DAYS_KEY = "childAccount.status.soonDays";
const SPACE_EMAIL_REMINDER_ENABLED_KEY = "space.emailReminder.enabled";
const SPACE_EMAIL_REMINDER_RECIPIENT_EMAIL_KEY =
  "space.emailReminder.recipientEmail";
const SPACE_EMAIL_REMINDER_SMTP_URL_KEY = "space.emailReminder.smtpUrl";
const SPACE_EMAIL_REMINDER_SMTP_FROM_KEY = "space.emailReminder.smtpFrom";
const SPACE_EMAIL_REMINDER_TEMPLATE_SUBJECT_KEY =
  "space.emailReminder.templateSubject";
const SPACE_EMAIL_REMINDER_TEMPLATE_BODY_KEY =
  "space.emailReminder.templateBody";
const CHILD_ACCOUNT_EMAIL_REMINDER_ENABLED_KEY =
  "childAccount.emailReminder.enabled";
const CHILD_ACCOUNT_EMAIL_REMINDER_RECIPIENT_EMAIL_KEY =
  "childAccount.emailReminder.recipientEmail";
const CHILD_ACCOUNT_EMAIL_REMINDER_SEND_TIME_KEY =
  "childAccount.emailReminder.sendTime";
const CHILD_ACCOUNT_EMAIL_REMINDER_SMTP_URL_KEY =
  "childAccount.emailReminder.smtpUrl";
const CHILD_ACCOUNT_EMAIL_REMINDER_SMTP_FROM_KEY =
  "childAccount.emailReminder.smtpFrom";
const CHILD_ACCOUNT_EMAIL_REMINDER_TEMPLATE_SUBJECT_KEY =
  "childAccount.emailReminder.templateSubject";
const CHILD_ACCOUNT_EMAIL_REMINDER_TEMPLATE_BODY_KEY =
  "childAccount.emailReminder.templateBody";

function normalizeDays(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 365) return fallback;
  return parsed;
}

function normalizeTime(value: string | undefined, fallback: string): string {
  if (value === undefined) return fallback;
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : fallback;
}

export function getStatusThresholds(db: Db): StatusThresholds {
  const rows = db.select().from(appSetting).all();
  const values = Object.fromEntries(rows.map((row) => [row.key, row.value]));

  return {
    spaceSoonDays: normalizeDays(
      values[SPACE_SOON_DAYS_KEY],
      DEFAULT_STATUS_THRESHOLDS.spaceSoonDays,
    ),
    childAccountSoonDays: normalizeDays(
      values[CHILD_ACCOUNT_SOON_DAYS_KEY],
      DEFAULT_STATUS_THRESHOLDS.childAccountSoonDays,
    ),
  };
}

export function setStatusThresholds(
  db: Db,
  thresholds: StatusThresholds,
): void {
  const rows = [
    [SPACE_SOON_DAYS_KEY, thresholds.spaceSoonDays],
    [CHILD_ACCOUNT_SOON_DAYS_KEY, thresholds.childAccountSoonDays],
  ] as const;

  for (const [key, value] of rows) {
    db.insert(appSetting)
      .values({ key, value: String(value) })
      .onConflictDoUpdate({
        target: appSetting.key,
        set: { value: String(value) },
      })
      .run();
  }
}

export function getChildAccountEmailReminderSettings(
  db: Db,
): ChildAccountEmailReminderSettings {
  const rows = db.select().from(appSetting).all();
  const values = Object.fromEntries(rows.map((row) => [row.key, row.value]));

  return {
    enabled: values[CHILD_ACCOUNT_EMAIL_REMINDER_ENABLED_KEY] === "true",
    recipientEmail:
      values[CHILD_ACCOUNT_EMAIL_REMINDER_RECIPIENT_EMAIL_KEY] ?? "",
    sendTime: normalizeTime(
      values[CHILD_ACCOUNT_EMAIL_REMINDER_SEND_TIME_KEY],
      DEFAULT_CHILD_ACCOUNT_EMAIL_REMINDER_SEND_TIME,
    ),
    smtpUrl: values[CHILD_ACCOUNT_EMAIL_REMINDER_SMTP_URL_KEY] ?? "",
    smtpFrom: values[CHILD_ACCOUNT_EMAIL_REMINDER_SMTP_FROM_KEY] ?? "",
    templateSubject:
      values[CHILD_ACCOUNT_EMAIL_REMINDER_TEMPLATE_SUBJECT_KEY] ??
      DEFAULT_CHILD_ACCOUNT_EMAIL_TEMPLATE_SUBJECT,
    templateBody:
      LEGACY_CHILD_ACCOUNT_EMAIL_TEMPLATE_BODIES.has(
        values[CHILD_ACCOUNT_EMAIL_REMINDER_TEMPLATE_BODY_KEY] ?? "",
      )
        ? DEFAULT_CHILD_ACCOUNT_EMAIL_TEMPLATE_BODY
        : (values[CHILD_ACCOUNT_EMAIL_REMINDER_TEMPLATE_BODY_KEY] ??
          DEFAULT_CHILD_ACCOUNT_EMAIL_TEMPLATE_BODY),
  };
}

export function setChildAccountEmailReminderSettings(
  db: Db,
  settings: ChildAccountEmailReminderSettings,
): void {
  const rows = [
    [
      CHILD_ACCOUNT_EMAIL_REMINDER_ENABLED_KEY,
      settings.enabled ? "true" : "false",
    ],
    [
      CHILD_ACCOUNT_EMAIL_REMINDER_RECIPIENT_EMAIL_KEY,
      settings.recipientEmail.trim(),
    ],
    [CHILD_ACCOUNT_EMAIL_REMINDER_SEND_TIME_KEY, settings.sendTime],
    [CHILD_ACCOUNT_EMAIL_REMINDER_SMTP_URL_KEY, settings.smtpUrl.trim()],
    [CHILD_ACCOUNT_EMAIL_REMINDER_SMTP_FROM_KEY, settings.smtpFrom.trim()],
    [
      CHILD_ACCOUNT_EMAIL_REMINDER_TEMPLATE_SUBJECT_KEY,
      settings.templateSubject.trim(),
    ],
    [
      CHILD_ACCOUNT_EMAIL_REMINDER_TEMPLATE_BODY_KEY,
      settings.templateBody.trim(),
    ],
  ] as const;

  for (const [key, value] of rows) {
    db.insert(appSetting)
      .values({ key, value })
      .onConflictDoUpdate({
        target: appSetting.key,
        set: { value },
      })
      .run();
  }
}

export function getSpaceEmailReminderSettings(
  db: Db,
): SpaceEmailReminderSettings {
  const rows = db.select().from(appSetting).all();
  const values = Object.fromEntries(rows.map((row) => [row.key, row.value]));

  return {
    enabled: values[SPACE_EMAIL_REMINDER_ENABLED_KEY] === "true",
    recipientEmail: values[SPACE_EMAIL_REMINDER_RECIPIENT_EMAIL_KEY] ?? "",
    smtpUrl: values[SPACE_EMAIL_REMINDER_SMTP_URL_KEY] ?? "",
    smtpFrom: values[SPACE_EMAIL_REMINDER_SMTP_FROM_KEY] ?? "",
    templateSubject:
      values[SPACE_EMAIL_REMINDER_TEMPLATE_SUBJECT_KEY] ??
      DEFAULT_SPACE_EMAIL_TEMPLATE_SUBJECT,
    templateBody:
      LEGACY_SPACE_EMAIL_TEMPLATE_BODIES.has(
        values[SPACE_EMAIL_REMINDER_TEMPLATE_BODY_KEY] ?? "",
      )
        ? DEFAULT_SPACE_EMAIL_TEMPLATE_BODY
        : (values[SPACE_EMAIL_REMINDER_TEMPLATE_BODY_KEY] ??
          DEFAULT_SPACE_EMAIL_TEMPLATE_BODY),
  };
}

export function setSpaceEmailReminderSettings(
  db: Db,
  settings: SpaceEmailReminderSettings,
): void {
  const rows = [
    [SPACE_EMAIL_REMINDER_ENABLED_KEY, settings.enabled ? "true" : "false"],
    [
      SPACE_EMAIL_REMINDER_RECIPIENT_EMAIL_KEY,
      settings.recipientEmail.trim(),
    ],
    [SPACE_EMAIL_REMINDER_SMTP_URL_KEY, settings.smtpUrl.trim()],
    [SPACE_EMAIL_REMINDER_SMTP_FROM_KEY, settings.smtpFrom.trim()],
    [
      SPACE_EMAIL_REMINDER_TEMPLATE_SUBJECT_KEY,
      settings.templateSubject.trim(),
    ],
    [SPACE_EMAIL_REMINDER_TEMPLATE_BODY_KEY, settings.templateBody.trim()],
  ] as const;

  for (const [key, value] of rows) {
    db.insert(appSetting)
      .values({ key, value })
      .onConflictDoUpdate({
        target: appSetting.key,
        set: { value },
      })
      .run();
  }
}
