import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createTestDb, type TestDb } from "@/test/db-harness";

const state = vi.hoisted(() => ({ db: null as unknown as TestDb, token: undefined as string | undefined }));
vi.mock("@/db", () => ({ get db() { return state.db; } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: state.token }) }) }));
import { updateRenewalSettings } from "@/actions/renewal-settings";
import { getRenewalBaseUrl } from "@/db/settings";
import { createSessionToken } from "@/lib/auth";

let ctx: ReturnType<typeof createTestDb>;
beforeEach(async () => {
  vi.stubEnv("APP_AUTH_SECRET", "test-renewal-secret");
  ctx = createTestDb();
  state.db = ctx.db;
  state.token = await createSessionToken();
});
afterEach(() => { ctx.sqlite.close(); vi.unstubAllEnvs(); });

it("saves and clears the shared address, rejects unsafe URLs and unauthorized writes", async () => {
  expect(getRenewalBaseUrl(ctx.db)).toBe("");
  expect(await updateRenewalSettings("https://billing.example.com/")).toEqual({ ok: true });
  expect(getRenewalBaseUrl(ctx.db)).toBe("https://billing.example.com");
  for (const address of ["ftp://billing.example.com", "javascript:alert(1)", "https://user:pass@example.com", "http://user:pass@example.com", "https://example.com/?token=x", "http://example.com/#x"]) {
    expect(await updateRenewalSettings(address)).toMatchObject({ ok: false });
    expect(getRenewalBaseUrl(ctx.db)).toBe("https://billing.example.com");
  }
  state.token = undefined;
  expect(await updateRenewalSettings("")).toMatchObject({ ok: false });
  expect(getRenewalBaseUrl(ctx.db)).toBe("https://billing.example.com");
  state.token = await createSessionToken();
  expect(await updateRenewalSettings("")).toEqual({ ok: true });
  expect(getRenewalBaseUrl(ctx.db)).toBe("");
});

it.each(["http://198.51.100.42:3000", "http://intranet.example:3000", "https://billing.example.com"])("saves the explicitly configured address in production: %s", async address => {
  vi.stubEnv("NODE_ENV", "production");
  expect(await updateRenewalSettings(address + "/")).toEqual({ ok: true });
  expect(getRenewalBaseUrl(ctx.db)).toBe(address);
});
