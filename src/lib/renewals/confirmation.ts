import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { renewalConfirmation, renewalToken } from "@/db/schema";
import { getRenewalBaseUrl } from "@/db/settings";
import { normalizeRenewalBaseUrl } from "@/lib/renewal-links";
import { applySpaceRenewal, prepareSpaceRenewal } from "@/lib/mutations/spaces";
import { renewChildAccount } from "@/lib/mutations/child-accounts";
import { parseToMinor } from "@/lib/money";
import { getRenewalTarget, renewalNewDate, type RenewalDb, type RenewalKind, type RenewalTarget } from "./target";

export type CompletedRenewal = {
  status: "completed"; name: string; oldDate: string; newDate: string; spaceId: number;
};
export type ReadyRenewal = {
  status: "ready"; target: RenewalTarget; newDate: string; proof: string; authorization: "admin" | "bearer";
};
export type RenewalResult = ReadyRenewal | CompletedRenewal | {
  status: "invalid" | "expired" | "changed" | "unavailable" | "error" | "amount-required" | "difference-required" | "unauthorized" | "used";
};
export type ConfirmationInput = { token: string; proof: string; receivedAmount?: string; acceptDifference?: boolean };
const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");

function billingSnapshot(target: RenewalTarget): string {
  const { kind, id, spaceId, date, revision, amountMinor, currencyCode, minorUnit, period, paymentDay } = target;
  return JSON.stringify({ kind, id, spaceId, date, revision, amountMinor, currencyCode, minorUnit, period, paymentDay });
}

function previewProof(hash: string, target: RenewalTarget, newDate: string): string {
  const secret = process.env.APP_AUTH_SECRET;
  if (!secret) throw new Error("Missing auth configuration");
  return createHmac("sha256", secret).update(`${hash}:${target.revision}:${newDate}`).digest("hex");
}
function validProof(actual: string, expected: string) {
  return /^[a-f0-9]{64}$/.test(actual) && timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
}
function findToken(db: RenewalDb, token: string) {
  if (!/^[a-f0-9]{64}$/.test(token)) return undefined;
  return db.select().from(renewalToken).where(eq(renewalToken.tokenHash, tokenHash(token))).get();
}

export function issueRenewalLink(db: RenewalDb, kind: RenewalKind, targetId: number, recipientEmail: string, date: string, now = new Date(), authorization: "admin" | "bearer" = "bearer"): string | undefined {
  const base = normalizeRenewalBaseUrl(getRenewalBaseUrl(db));
  if (!base) return undefined;
  return db.transaction(tx => {
    const target = getRenewalTarget(tx, kind, targetId);
    if (!target || target.date !== date) return undefined;
    const token = randomBytes(32).toString("hex");
    tx.insert(renewalToken).values({ tokenHash: tokenHash(token), authorization, kind, targetId, recipientEmail,
      billingRevision: target.revision, billingSnapshot: billingSnapshot(target), oldDate: date,
      createdAt: now.getTime(), expiresAt: now.getTime() + 7 * 24 * 60 * 60 * 1000 }).run();
    return `${base}/renewal-confirmation?token=${token}`;
  });
}

export function listRenewalConfirmations(db: RenewalDb) {
  return db.select().from(renewalConfirmation).all();
}

export function previewRenewal(db: RenewalDb, token: string, now = new Date(), access: "admin" | "link" = "admin"): RenewalResult {
  const row = findToken(db, token);
  if (!row) return { status: "invalid" };
  if (row.authorization === "admin" && access !== "admin") return { status: "unauthorized" };
  // A bearer credential is spent after success; replay reveals no receipt details.
  if (row.state === "used") {
    if (row.authorization === "bearer") return { status: "used" };
    const audit = db.select().from(renewalConfirmation).where(eq(renewalConfirmation.tokenId, row.id)).get();
    return audit ? { status: "completed", name: audit.targetName, oldDate: audit.oldDate,
      newDate: audit.newDate, spaceId: audit.spaceId } : { status: "error" };
  }
  const target = getRenewalTarget(db, row.kind, row.targetId);
  if (!target) return { status: "unavailable" };
  if (row.state === "invalidated") return { status: "changed" };
  if (row.expiresAt <= now.getTime()) return { status: "expired" };
  if (target.revision !== row.billingRevision || target.date !== row.oldDate || billingSnapshot(target) !== row.billingSnapshot) return { status: "changed" };
  const newDate = renewalNewDate(target, now);
  return { status: "ready", target, newDate, proof: previewProof(row.tokenHash, target, newDate), authorization: row.authorization };
}

export async function confirmRenewal(db: RenewalDb, input: ConfirmationInput, now?: Date, access: "admin" | "link" = "admin"): Promise<RenewalResult> {
  const clock = () => now ?? new Date();
  try {
    const preview = previewRenewal(db, input.token, clock(), access);
    if (preview.status !== "ready") return preview;
    if (!validProof(input.proof, preview.proof)) return preview;
    let receivedAmountMinor: number | undefined;
    if (preview.target.kind === "child") {
      try {
        if (!input.receivedAmount || input.receivedAmount.length > 100) return { status: "amount-required" };
        receivedAmountMinor = parseToMinor(input.receivedAmount, preview.target.minorUnit);
        if (!Number.isSafeInteger(receivedAmountMinor) || receivedAmountMinor <= 0) return { status: "amount-required" };
      } catch { return { status: "amount-required" }; }
      if (receivedAmountMinor !== preview.target.amountMinor && input.acceptDifference !== true) return { status: "difference-required" };
    }
    const plan = preview.target.kind === "space"
      ? await prepareSpaceRenewal(db, preview.target.id, preview.target.revision) : null;
    if (plan && !plan.ok) {
      const latest = previewRenewal(db, input.token, clock(), access);
      return latest.status === "ready" ? { status: "error" } : latest;
    }
    return db.transaction(tx => {
      const at = clock();
      const current = previewRenewal(tx, input.token, at, access);
      if (current.status !== "ready") return current;
      if (!validProof(input.proof, current.proof)) return current;
      const row = findToken(tx, input.token)!;
      const consumed = tx.update(renewalToken).set({ state: "used" })
        .where(and(eq(renewalToken.id, row.id), eq(renewalToken.state, "pending"))).run();
      if (consumed.changes !== 1) throw new Error("Concurrent confirmation");
      const result = plan?.ok ? applySpaceRenewal(tx, current.target.id, plan)
        : renewChildAccount({ db: tx, revalidate: () => {} }, current.target.id, { expectedRevision: current.target.revision, now: at });
      if (!result.ok) throw new Error("Billing state changed");
      tx.insert(renewalConfirmation).values({ tokenId: row.id, kind: row.kind, targetId: row.targetId,
        spaceId: current.target.spaceId, targetName: current.target.name, oldDate: current.target.date,
        newDate: current.newDate, expectedAmountMinor: current.target.amountMinor,
        receivedAmountMinor,
        currencyCode: current.target.currencyCode, minorUnit: current.target.minorUnit,
        amountUsd: plan?.ok ? plan.values.amountUsd : null,
        actor: access === "admin" ? "admin" : `email-token:${row.id}`, confirmedAt: at.toISOString() }).run();
      return { status: "completed" as const, name: current.target.name, oldDate: current.target.date,
        newDate: current.newDate, spaceId: current.target.spaceId };
    }, { behavior: "immediate" });
  } catch { return { status: "error" }; }
}
