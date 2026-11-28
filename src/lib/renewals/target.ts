import { getSpaceDetail } from "@/db/spaces";
import { getChildAccount } from "@/db/childAccounts";
import { getCurrencyMinorUnit } from "@/db/currencies";
import { addPeriod, renewPaymentDueDate, type Period } from "@/lib/expiry";

export type RenewalDb = Parameters<typeof getSpaceDetail>[0];
export type RenewalKind = "space" | "child";
export type RenewalTarget = {
  kind: RenewalKind;
  id: number;
  spaceId: number;
  name: string;
  details: string;
  date: string;
  revision: number;
  amountMinor: number;
  currencyCode: string;
  minorUnit: number;
  period: Period;
  paymentDay?: number;
};

export function validPeriod(unit: string | null, count: number | null): Period | null {
  if ((unit !== "month" && unit !== "quarter" && unit !== "year") || !Number.isInteger(count) || count! <= 0) return null;
  return { unit, count: count! };
}

export function getRenewalTarget(db: RenewalDb, kind: RenewalKind, id: number): RenewalTarget | null {
  if (kind === "child") {
    const child = getChildAccount(db, id);
    if (!child?.nextPaymentDate || child.monthlyRateSource === "self-use" || child.monthlyAmountMinor <= 0) return null;
    const parent = getSpaceDetail(db, child.spaceId);
    const minorUnit = getCurrencyMinorUnit(db, child.monthlyCurrencyCode);
    const period = validPeriod(child.billingPeriodUnit, child.billingPeriodCount);
    if (!parent || minorUnit === undefined || !period) return null;
    return { kind, id, spaceId: child.spaceId, name: `${parent.space.name} · ${child.email}`,
      details: [child.label, child.contact].filter(Boolean).join(" · "),
      date: child.nextPaymentDate, revision: child.billingRevision, amountMinor: child.monthlyAmountMinor,
      currencyCode: child.monthlyCurrencyCode, minorUnit, period, paymentDay: child.monthlyPaymentDay };
  }
  const row = getSpaceDetail(db, id);
  if (!row?.space.expiryDate) return null;
  const s = row.space;
  const period = validPeriod(s.periodUnit ?? "month", s.periodCount ?? 1);
  if (!period) return null;
  return { kind, id, spaceId: id, name: s.name,
    details: `支付渠道：${row.paymentChannel.name} · ${s.amountUsd === null ? "暂无美元成本快照" : `美元成本 ${(s.amountUsd / 100).toFixed(2)} USD`}`,
    date: s.expiryDate!, revision: s.billingRevision, amountMinor: s.amountMinor,
    currencyCode: s.currencyCode, minorUnit: row.currency.minorUnit, period };
}

export function renewalNewDate(target: RenewalTarget, now: Date): string {
  return target.kind === "space" ? addPeriod(target.date, target.period)
    : renewPaymentDueDate(target.paymentDay!, target.period, target.date, now);
}
