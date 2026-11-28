import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createTestDb, type TestDb } from "@/test/db-harness";
import { createSessionToken } from "@/lib/auth";
const state = vi.hoisted(() => ({ db: null as unknown as TestDb, token: undefined as string | undefined }));
vi.mock("@/db", () => ({ get db() { return state.db; } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: state.token }) }) }));
import { GET, POST } from "./route";
let ctx: ReturnType<typeof createTestDb>;
beforeEach(() => { vi.stubEnv("APP_AUTH_SECRET", "test-route-secret"); ctx = createTestDb(); state.db = ctx.db; state.token = undefined; });
afterEach(() => { ctx.sqlite.close(); vi.unstubAllEnvs(); });
const address = "https://billing.example.com/api/renewal-confirmation";
it("requires a real admin session on reads and writes and rejects cross-site submissions", async () => {
  expect((await GET(new Request(address))).status).toBe(401);
  expect((await POST(new Request(address, { method: "POST" }))).status).toBe(401);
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
