import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-harness";
import { seedCurrencies } from "@/db/seed";
import { insertChannel } from "@/db/channels";
import { getSpaceDetail, insertSpaceWithMother, updateSpaceRow, deleteSpaceCascade } from "@/db/spaces";
import { setRenewalBaseUrl, setSpaceEmailReminderSettings, setChildAccountEmailReminderSettings } from "@/db/settings";
import { getChildAccount, insertChildAccount, updateChildAccount, deleteChildAccount } from "@/db/childAccounts";
import { runChildAccountPaymentReminderJob } from "@/lib/reminders/child-account-payment-reminder-job";
import { runSpaceExpiryReminderJob } from "@/lib/reminders/space-expiry-reminder-job";
import { previewRenewal, confirmRenewal, listRenewalConfirmations, issueRenewalLink } from "@/lib/renewals/confirmation";
import { renewSpace } from "@/lib/mutations/spaces";
import { ensureFreshRates } from "@/lib/fx/frankfurter";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { mkdtempSync, rmSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

vi.mock("@/lib/fx/frankfurter", () => ({ ensureFreshRates: vi.fn(async () => undefined) }));
let ctx: ReturnType<typeof createTestDb>;
let spaceId: number;
const now = new Date(2026, 6, 13, 10);
beforeEach(() => {
  vi.stubEnv("APP_AUTH_SECRET", "test-renewal-secret");
  ctx = createTestDb();
  seedCurrencies(ctx.db);
  const channel = insertChannel(ctx.db, "Visa");
  spaceId = insertSpaceWithMother(ctx.db, {
    name: "Test Team", country: "US", paymentChannelId: channel.id,
    currencyCode: "USD", amountMinor: 2500, periodUnit: "month", periodCount: 1,
    rateUsed: "1", rateAsOf: now.toISOString(), rateSource: "frankfurter", amountUsd: 2500,
    openingDate: "2026-01-14T10:00:00", currentPeriodStartDate: "2026-06-14T10:00:00", expiryDate: "2026-07-14T10:00:00",
  }, "owner@example.com").id;
  ctx.sqlite.prepare("INSERT INTO fx_rate(currency_code,rate_to_usd,fetched_at) VALUES ('USD','1',?)").run(now.toISOString());
  setRenewalBaseUrl(ctx.db, "https://billing.example.com");
  setSpaceEmailReminderSettings(ctx.db, { enabled: true, recipientEmail: "admin@example.com",
    smtpUrl: "smtp://test", smtpFrom: "sender@example.com", templateSubject: "{spaceName}", templateBody: "{expiryDate}" });
});
afterEach(() => { ctx.sqlite.close(); vi.unstubAllEnvs(); vi.useRealTimers(); vi.mocked(ensureFreshRates).mockReset(); });

async function spaceMail(at = now) {
  const send = vi.fn().mockResolvedValue(undefined);
  await runSpaceExpiryReminderJob(ctx.db, at, send);
  const mail = send.mock.calls[0][0];
  const url = mail.text.match(/https:\/\/billing\.example\.com\/renewal-confirmation\?token=[a-f0-9]{64}/)?.[0];
  expect(url).toBeTruthy();
  expect(mail.html).toContain(url);
  return new URL(url).searchParams.get("token")!;
}

it("confirms a space from its real reminder once and rejects credential reuse", async () => {
  const token = await spaceMail();
  const preview = previewRenewal(ctx.db, token, now);
  expect(preview.status).toBe("ready");
  if (preview.status !== "ready") throw new Error("expected preview");
  expect(preview.newDate).toBe("2026-08-14T10:00:00");
  expect(getSpaceDetail(ctx.db, spaceId)?.space.expiryDate).toBe("2026-07-14T10:00:00");
  expect(listRenewalConfirmations(ctx.db)).toHaveLength(0);
  const input = { token, proof: preview.proof };
  const result = await confirmRenewal(ctx.db, input, now);
  expect(result).toMatchObject({ status: "completed", newDate: "2026-08-14T10:00:00" });
  expect(await confirmRenewal(ctx.db, input, now)).toEqual({ status: "used" });
  expect(listRenewalConfirmations(ctx.db)).toHaveLength(1);
  expect(getSpaceDetail(ctx.db, spaceId)?.space.currentPeriodStartDate).toBe("2026-07-14T10:00:00");
  const send = vi.fn();
  await runSpaceExpiryReminderJob(ctx.db, new Date(2026, 6, 15, 10), send);
  expect(send).not.toHaveBeenCalled();
});

it("confirms a rented child's original-currency receipt and one quarterly period after acknowledging a difference", async () => {
  const child = insertChildAccount(ctx.db, {
    spaceId, email: "renter@example.com", contact: "wx-renter", label: "Rent",
    joinedDate: "2026-04-13", monthlyAmountMinor: 3000, monthlyCurrencyCode: "CNY",
    monthlyRateUsed: "0.14", monthlyRateAsOf: now.toISOString(), monthlyRateSource: "frankfurter", monthlyAmountUsd: 420,
    monthlyPaymentDay: 13, billingPeriodUnit: "quarter", billingPeriodCount: 1, nextPaymentDate: "2026-07-13",
  });
  setChildAccountEmailReminderSettings(ctx.db, { enabled: true, recipientEmail: "admin@example.com", sendTime: "10:00",
    smtpUrl: "smtp://test", smtpFrom: "sender@example.com", templateSubject: "{childAccountEmail}", templateBody: "{amount} {currencyCode}" });
  const send = vi.fn().mockResolvedValue(undefined);
  await runChildAccountPaymentReminderJob(ctx.db, now, send);
  const url = send.mock.calls[0][0].text.match(/https:\/\/billing\.example\.com\/renewal-confirmation\?token=[a-f0-9]{64}/)?.[0];
  expect(url).toBeTruthy();
  const token = new URL(url).searchParams.get("token")!;
  const preview = previewRenewal(ctx.db, token, now);
  if (preview.status !== "ready") throw new Error("expected preview");
  expect(preview.newDate).toBe("2026-10-13");
  expect(preview.target.currencyCode).toBe("CNY");
  for (const value of ["", "-1", "0", "NaN", "Infinity", "1.001", "9007199254740992"]) {
    expect(await confirmRenewal(ctx.db, { token, proof: preview.proof, receivedAmount: value }, now)).toEqual({ status: "amount-required" });
  }
  const input = { token, proof: preview.proof, receivedAmount: "29.00" };
  expect(await confirmRenewal(ctx.db, input, now)).toEqual({ status: "difference-required" });
  expect(getChildAccount(ctx.db, child.id)?.nextPaymentDate).toBe("2026-07-13");
  expect(await confirmRenewal(ctx.db, { ...input, acceptDifference: true }, now)).toMatchObject({ status: "completed", newDate: "2026-10-13" });
  expect(getChildAccount(ctx.db, child.id)?.nextPaymentDate).toBe("2026-10-13");
  expect(listRenewalConfirmations(ctx.db)[0]).toMatchObject({ expectedAmountMinor: 3000, receivedAmountMinor: 2900, currencyCode: "CNY", actor: "admin" });
});

it("rejects expired and tampered credentials and preserves invalidation after billing is changed back", async () => {
  const token = await spaceMail();
  expect(previewRenewal(ctx.db, "a".repeat(64), now)).toEqual({ status: "invalid" });
  expect(previewRenewal(ctx.db, token, new Date(now.getTime() + 7 * 86400000 - 1)).status).toBe("ready");
  expect(previewRenewal(ctx.db, token, new Date(now.getTime() + 7 * 86400000))).toEqual({ status: "expired" });
  updateSpaceRow(ctx.db, spaceId, { name: "Renamed" });
  expect(previewRenewal(ctx.db, token, now).status).toBe("ready");
  updateSpaceRow(ctx.db, spaceId, { amountMinor: 2600 });
  updateSpaceRow(ctx.db, spaceId, { amountMinor: 2500 });
  expect(previewRenewal(ctx.db, token, now)).toEqual({ status: "changed" });
  expect(listRenewalConfirmations(ctx.db)).toHaveLength(0);
});

it("rolls back date, token consumption and audit together when the audit cannot be saved", async () => {
  const token = await spaceMail();
  const preview = previewRenewal(ctx.db, token, now);
  if (preview.status !== "ready") throw new Error("expected preview");
  ctx.sqlite.exec("CREATE TEMP TRIGGER fail_audit BEFORE INSERT ON renewal_confirmation BEGIN SELECT RAISE(ABORT, 'simulated disk failure'); END");
  expect(await confirmRenewal(ctx.db, { token, proof: preview.proof }, now)).toEqual({ status: "error" });
  expect(getSpaceDetail(ctx.db, spaceId)?.space.expiryDate).toBe("2026-07-14T10:00:00");
  expect(previewRenewal(ctx.db, token, now).status).toBe("ready");
  expect(listRenewalConfirmations(ctx.db)).toHaveLength(0);
  ctx.sqlite.exec("DROP TRIGGER fail_audit");
  expect((await confirmRenewal(ctx.db, { token, proof: preview.proof }, now)).status).toBe("completed");
  expect(deleteSpaceCascade(ctx.db, spaceId, "Test Team").ok).toBe(true);
  expect(previewRenewal(ctx.db, token, now)).toEqual({ status: "used" });
  expect(listRenewalConfirmations(ctx.db)).toHaveLength(1);
});

it("lets only one of two same-period mail credentials advance the space", async () => {
  const first = await spaceMail(new Date(2026, 6, 12, 10));
  const second = await spaceMail();
  const p1 = previewRenewal(ctx.db, first, now);
  const p2 = previewRenewal(ctx.db, second, now);
  if (p1.status !== "ready" || p2.status !== "ready") throw new Error("expected previews");
  const results = await Promise.all([
    confirmRenewal(ctx.db, { token: first, proof: p1.proof }, now),
    confirmRenewal(ctx.db, { token: second, proof: p2.proof }, now),
  ]);
  expect(results.map(r => r.status).sort()).toEqual(["changed", "completed"]);
  expect(getSpaceDetail(ctx.db, spaceId)?.space.expiryDate).toBe("2026-08-14T10:00:00");
  expect(listRenewalConfirmations(ctx.db)).toHaveLength(1);
});

it("does not let an already-open admin form renew the period handled by email", async () => {
  const token = await spaceMail();
  const preview = previewRenewal(ctx.db, token, now);
  if (preview.status !== "ready") throw new Error("expected preview");
  await confirmRenewal(ctx.db, { token, proof: preview.proof }, now);
  expect(await renewSpace({ db: ctx.db, revalidate: vi.fn() }, spaceId, preview.target.revision)).toEqual({ ok: false, error: { code: "conflict" } });
  expect(getSpaceDetail(ctx.db, spaceId)?.space.expiryDate).toBe("2026-08-14T10:00:00");
});

it("does not let a concurrent admin renewal overwrite the committed email period after FX preparation", async () => {
  const token = await spaceMail();
  const preview = previewRenewal(ctx.db, token, now);
  if (preview.status !== "ready") throw new Error("expected preview");
  const [email, admin] = await Promise.all([
    confirmRenewal(ctx.db, { token, proof: preview.proof }, now),
    renewSpace({ db: ctx.db, revalidate: vi.fn() }, spaceId, preview.target.revision),
  ]);
  expect(email.status).toBe("completed");
  expect(admin).toEqual({ ok: false, error: { code: "conflict" } });
  expect(getSpaceDetail(ctx.db, spaceId)?.space.expiryDate).toBe("2026-08-14T10:00:00");
});

function makeChild(values: Partial<Parameters<typeof insertChildAccount>[1]> = {}) {
  return insertChildAccount(ctx.db, {
    spaceId, email: "member@example.com", contact: "wx-member", label: "Rented seat", joinedDate: "2026-01-13",
    monthlyAmountMinor: 1200, monthlyCurrencyCode: "CNY", monthlyRateUsed: "0.14", monthlyRateAsOf: now.toISOString(),
    monthlyRateSource: "frankfurter", monthlyAmountUsd: 168, monthlyPaymentDay: 13,
    billingPeriodUnit: "month", billingPeriodCount: 1, nextPaymentDate: "2026-07-13", ...values,
  });
}

function childCredential(child: ReturnType<typeof makeChild>, at = now) {
  const url = issueRenewalLink(ctx.db, "child", child.id, "admin@example.com", child.nextPaymentDate!, at)!;
  return new URL(url).searchParams.get("token")!;
}

it("requires a fresh signed preview if midnight changes an overdue child's resulting date", async () => {
  const before = new Date(2026, 6, 12, 23, 59);
  const after = new Date(2026, 6, 13, 0, 1);
  const child = makeChild({ nextPaymentDate: "2026-06-13" });
  const token = childCredential(child, before);
  const preview = previewRenewal(ctx.db, token, before);
  if (preview.status !== "ready") throw new Error("expected preview");
  expect(preview.newDate).toBe("2026-07-13");
  const input = { token, proof: preview.proof, receivedAmount: "12.00" };
  const changed = await confirmRenewal(ctx.db, input, after);
  expect(changed).toMatchObject({ status: "ready", newDate: "2026-08-13" });
  expect(getChildAccount(ctx.db, child.id)?.nextPaymentDate).toBe("2026-06-13");
  if (changed.status !== "ready") throw new Error("expected updated preview");
  expect((await confirmRenewal(ctx.db, { ...input, proof: changed.proof }, after)).status).toBe("completed");
});

it.each(["self-use", "delete", "changed-back"])("invalidates a child's credential after %s", async change => {
  const child = makeChild();
  const token = childCredential(child);
  const preview = previewRenewal(ctx.db, token, now);
  if (preview.status !== "ready") throw new Error("expected preview");
  if (change === "delete") deleteChildAccount(ctx.db, child.id);
  else if (change === "self-use") updateChildAccount(ctx.db, child.id, { monthlyRateSource: "self-use" });
  else {
    updateChildAccount(ctx.db, child.id, { monthlyPaymentDay: 14 });
    updateChildAccount(ctx.db, child.id, { monthlyPaymentDay: 13 });
  }
  expect(await confirmRenewal(ctx.db, { token, proof: preview.proof, receivedAmount: "12.00" }, now))
    .toEqual({ status: change === "changed-back" ? "changed" : "unavailable" });
  expect(listRenewalConfirmations(ctx.db)).toHaveLength(0);
});

it("uses zero-decimal currency precision and preserves a child's receipt after deletion", async () => {
  const child = makeChild({ monthlyCurrencyCode: "JPY", monthlyAmountMinor: 1200 });
  const token = childCredential(child);
  const preview = previewRenewal(ctx.db, token, now);
  if (preview.status !== "ready") throw new Error("expected preview");
  expect(await confirmRenewal(ctx.db, { token, proof: preview.proof, receivedAmount: "1200.01" }, now)).toEqual({ status: "amount-required" });
  const result = await confirmRenewal(ctx.db, { token, proof: preview.proof, receivedAmount: "1200" }, now);
  expect(result).toMatchObject({ status: "completed", newDate: "2026-08-13" });
  deleteChildAccount(ctx.db, child.id);
  expect(previewRenewal(ctx.db, token, new Date(now.getTime() + 8 * 86400000))).toEqual({ status: "used" });
  expect(listRenewalConfirmations(ctx.db)[0]).toMatchObject({ receivedAmountMinor: 1200, currencyCode: "JPY", minorUnit: 0 });
});

it("does not consume a space credential when the rate snapshot is unavailable", async () => {
  const token = await spaceMail();
  const preview = previewRenewal(ctx.db, token, now);
  if (preview.status !== "ready") throw new Error("expected preview");
  ctx.sqlite.exec("DELETE FROM fx_rate");
  expect(await confirmRenewal(ctx.db, { token, proof: preview.proof }, now)).toEqual({ status: "error" });
  expect(previewRenewal(ctx.db, token, now).status).toBe("ready");
  expect(listRenewalConfirmations(ctx.db)).toHaveLength(0);
});

it("rechecks expiry after waiting for a space rate lookup", async () => {
  const token = await spaceMail();
  vi.useFakeTimers();
  vi.setSystemTime(now);
  const preview = previewRenewal(ctx.db, token);
  if (preview.status !== "ready") throw new Error("expected preview");
  vi.mocked(ensureFreshRates).mockImplementationOnce(async () => {
    vi.setSystemTime(now.getTime() + 7 * 86400000);
    return undefined as never;
  });
  expect(await confirmRenewal(ctx.db, { token, proof: preview.proof })).toEqual({ status: "expired" });
  expect(getSpaceDetail(ctx.db, spaceId)?.space.expiryDate).toBe("2026-07-14T10:00:00");
});

it("serializes confirmations from two database connections without advancing twice", async () => {
  const token = await spaceMail();
  const preview = previewRenewal(ctx.db, token, now);
  if (preview.status !== "ready") throw new Error("expected preview");
  const dir = mkdtempSync(join(tmpdir(), "tam-renewal-"));
  const file = join(dir, "concurrent.db");
  await ctx.sqlite.backup(file);
  const first = new Database(file);
  const second = new Database(file);
  try {
    const input = { token, proof: preview.proof };
    const results = await Promise.all([confirmRenewal(drizzle(first), input, now, "link"), confirmRenewal(drizzle(second), input, now, "link")]);
    expect(results.map(result => result.status).sort()).toEqual(["completed", "used"]);
    expect(listRenewalConfirmations(drizzle(first))[0].actor).toMatch(/^email-token:\d+$/);
    expect(listRenewalConfirmations(drizzle(first))).toHaveLength(1);
    expect(getSpaceDetail(drizzle(second), spaceId)?.space.expiryDate).toBe("2026-08-14T10:00:00");
  } finally {
    first.close(); second.close();
    for (const suffix of ["", "-wal", "-shm"]) rmSync(file + suffix, { force: true });
    rmdirSync(dir);
  }
});

it.each([
  ["2028-02-29T10:00:00", "year", 1, "2029-02-28T10:00:00"],
  ["2026-01-31T10:00:00", "month", 1, "2026-02-28T10:00:00"],
  ["2026-01-31T10:00:00", "quarter", 2, "2026-07-31T10:00:00"],
] as const)("preserves space calendar rules from %s (%s × %s)", async (date, periodUnit, periodCount, expected) => {
  updateSpaceRow(ctx.db, spaceId, { expiryDate: date, periodUnit, periodCount });
  const url = issueRenewalLink(ctx.db, "space", spaceId, "admin@example.com", date, now)!;
  const token = new URL(url).searchParams.get("token")!;
  const preview = previewRenewal(ctx.db, token, now);
  if (preview.status !== "ready") throw new Error("expected preview");
  expect(preview.newDate).toBe(expected);
  expect(await confirmRenewal(ctx.db, { token, proof: preview.proof }, now)).toMatchObject({ status: "completed", newDate: expected });
});

it.each([
  ["2026-07-31", 31, "month", 1, "2026-08-31"],
  ["2026-07-31", 31, "year", 1, "2027-07-31"],
  ["2026-07-13", 13, "month", 2, "2026-09-13"],
] as const)("preserves child payment rules from %s (%s, %s × %s)", async (date, paymentDay, unit, count, expected) => {
  const child = makeChild({ nextPaymentDate: date, monthlyPaymentDay: paymentDay, billingPeriodUnit: unit, billingPeriodCount: count });
  const token = childCredential(child);
  const preview = previewRenewal(ctx.db, token, now);
  if (preview.status !== "ready") throw new Error("expected preview");
  expect(preview.newDate).toBe(expected);
  expect(await confirmRenewal(ctx.db, { token, proof: preview.proof, receivedAmount: "12.00" }, now)).toMatchObject({ status: "completed", newDate: expected });
});
