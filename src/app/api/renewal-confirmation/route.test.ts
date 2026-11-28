import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createTestDb, type TestDb } from "@/test/db-harness";
import { createSessionToken } from "@/lib/auth";
import { setRenewalBaseUrl } from "@/db/settings";
import { seedCurrencies } from "@/db/seed";
import { insertChannel } from "@/db/channels";
import { insertSpaceWithMother } from "@/db/spaces";
import { insertChildAccount } from "@/db/childAccounts";
import { issueRenewalLink, previewRenewal, listRenewalConfirmations } from "@/lib/renewals/confirmation";
const state = vi.hoisted(() => ({ db: null as unknown as TestDb, token: undefined as string | undefined }));
vi.mock("@/db", () => ({ get db() { return state.db; } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: state.token }) }) }));
import { GET, POST } from "./route";
let ctx: ReturnType<typeof createTestDb>;
beforeEach(() => { vi.stubEnv("APP_AUTH_SECRET", "test-route-secret"); ctx = createTestDb(); state.db = ctx.db; state.token = undefined; setRenewalBaseUrl(ctx.db, "https://billing.example.com"); });
afterEach(() => { ctx.sqlite.close(); vi.unstubAllEnvs(); vi.useRealTimers(); });
const address = "https://billing.example.com/api/renewal-confirmation";
it("reveals no details without a valid capability and rejects cross-site submissions", async () => {
  expect(await (await GET(new Request(address))).json()).toEqual({ status: "invalid" });
  expect((await POST(new Request(address, { method: "POST" }))).status).toBe(403);
  state.token = await createSessionToken();
  const read = await GET(new Request(address + "?token=bad"));
  expect(await read.json()).toEqual({ status: "invalid" });
  expect(read.headers.get("Cache-Control")).toContain("no-store");
  expect(read.headers.get("Referrer-Policy")).toBe("no-referrer");
  for (const origin of [undefined, "https://evil.example.com"]) {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (origin) headers.origin = origin;
    expect((await POST(new Request(address, { method: "POST", headers, body: JSON.stringify({ token: "x", proof: "x" }) }))).status).toBe(403);
  }
  expect((await POST(new Request(address, { method: "POST", headers: { origin: "https://billing.example.com", "content-type": "application/json" }, body: "{}" }))).status).toBe(400);
});

it("does not turn legacy admin links into anonymous permissions", async () => {
  seedCurrencies(ctx.db);
  const channel = insertChannel(ctx.db, "Visa");
  const space = insertSpaceWithMother(ctx.db, { name: "Legacy Team", country: "US", paymentChannelId: channel.id,
    currencyCode: "USD", amountMinor: 100, periodUnit: "month", periodCount: 1, expiryDate: "2026-12-28T10:00:00" }, "owner@example.com");
  const url = issueRenewalLink(ctx.db, "space", space.id, "admin@example.com", space.expiryDate!, new Date(), "admin")!;
  const token = new URL(url).searchParams.get("token")!;
  expect((await GET(new Request(address + `?token=${token}`))).status).toBe(401);
  const preview = previewRenewal(ctx.db, token);
  if (preview.status !== "ready") throw new Error("expected admin preview");
  const post = await POST(new Request(address, { method: "POST", headers: { origin: "https://billing.example.com" },
    body: JSON.stringify({ token, proof: preview.proof }) }));
  expect(post.status).toBe(401);
  state.token = await createSessionToken();
  expect((await GET(new Request(address + `?token=${token}`))).status).toBe(200);
});

it("accepts the trusted external HTTPS origin behind an internal HTTP reverse proxy", async () => {
  state.token = await createSessionToken();
  const response = await POST(new Request("http://localhost:3000/api/renewal-confirmation", {
    method: "POST", headers: { origin: "https://billing.example.com", "content-type": "application/json" },
    body: JSON.stringify({ token: "a".repeat(64), proof: "b".repeat(64) }),
  }));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: "invalid" });
});

it.each(["https://billing.example.com", "http://198.51.100.42:3000"])("confirms a real child without a login at %s and rejects reuse", async publicOrigin => {
  setRenewalBaseUrl(ctx.db, publicOrigin);
  vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 6, 13, 10));
  state.token = undefined;
  seedCurrencies(ctx.db);
  const channel = insertChannel(ctx.db, "Visa");
  const space = insertSpaceWithMother(ctx.db, { name: "HTTP Team", country: "US", paymentChannelId: channel.id, currencyCode: "USD", amountMinor: 2500 }, "owner@example.com");
  const child = insertChildAccount(ctx.db, { spaceId: space.id, email: "renter@example.com", contact: "wx-renter", joinedDate: "2026-06-13",
    monthlyAmountMinor: 1200, monthlyCurrencyCode: "CNY", monthlyRateUsed: "0.14", monthlyRateAsOf: new Date().toISOString(),
    monthlyRateSource: "frankfurter", monthlyAmountUsd: 168, monthlyPaymentDay: 13, nextPaymentDate: "2026-07-13" });
  const url = issueRenewalLink(ctx.db, "child", child.id, "admin@example.com", child.nextPaymentDate!)!;
  const token = new URL(url).searchParams.get("token")!;
  const read = await GET(new Request(address + `?token=${token}`));
  const preview = await read.json();
  expect(preview).toMatchObject({ status: "ready", newDate: "2026-08-13" });
  const request = () => new Request("http://localhost:3000/api/renewal-confirmation", { method: "POST",
    headers: { origin: publicOrigin, "content-type": "application/json" },
    body: JSON.stringify({ token, proof: preview.proof, receivedAmount: "12.00" }) });
  const completed = await (await POST(request())).json();
  expect(completed).toMatchObject({ status: "completed", newDate: "2026-08-13" });
  expect(listRenewalConfirmations(ctx.db)[0].actor).toMatch(/^email-token:\d+$/);
  expect(await (await POST(request())).json()).toEqual({ status: "used" });
  state.token = await createSessionToken(Date.now() - 8 * 86400000);
  const reused = await GET(new Request(address + `?token=${token}`));
  expect(reused.status).toBe(200);
  expect(await reused.json()).toEqual({ status: "used" });
});
