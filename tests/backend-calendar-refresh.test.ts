import { createHash } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { closeDb, getDb } from "@/server/db";
import { seal, unseal, workspaceSchedule } from "@/server/google-calendar";
import type { Principal } from "@/server/policy";
import { seedDemo } from "@/server/seed";
import { principalFor } from "@/server/service";
import * as schema from "@/server/schema";

let owner: Principal;
let connectionId: string;
let expired: string;

beforeAll(async () => {
  process.env.DEMO_MODE = "true";
  process.env.PGLITE_DATA_DIR = "memory://";
  process.env.BETTER_AUTH_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = "isolated-calendar-tests-only-123456789";
  process.env.DEMO_PASSWORD = "isolated-test-password-123456";
  process.env.DEMO_EMAIL = "demo@samgad.example";
  process.env.GOOGLE_CALENDAR_CLIENT_ID = "test-only-client";
  process.env.GOOGLE_CALENDAR_CLIENT_SECRET = "test-only-secret";
  delete process.env.DATABASE_URL;
  delete process.env.RESEND_API_KEY;
  await seedDemo();
  const db = await getDb();
  const manager = (await db.select().from(schema.user)).find(u => u.email === process.env.DEMO_EMAIL)!;
  owner = await principalFor(manager.id, manager.name);
  connectionId = createHash("sha256").update(owner.organizationId + ":" + owner.userId).digest("hex");
}, 60_000);

beforeEach(async () => {
  expired = seal({access_token:"expired", refresh_token:"fixture-refresh-token", expiresAt:0, scheduleCalendarId:"fixture-calendar"});
  await (await getDb()).insert(schema.calendarConnections).values({id:connectionId, userId:owner.userId, organizationId:owner.organizationId, encryptedTokens:expired})
    .onConflictDoUpdate({target:schema.calendarConnections.id, set:{encryptedTokens:expired}});
});
afterEach(() => vi.unstubAllGlobals());
afterAll(closeDb);

it.each([
  [400, "invalid_grant", 409, /לחבר.*מחדש/],
  [401, "invalid_client", 502, /הגדרות החיבור/],
  [400, "temporarily_unavailable", 503, /מאוחר יותר/],
  [429, "rate_limited", 503, /מאוחר יותר/],
  [503, "invalid_grant", 503, /מאוחר יותר/],
  [400, "unexpected", 502, /לרענן/],
] as const)("classifies Google %i %s on an actual schedule read", async (upstream, error, status, message) => {
  const google = vi.fn().mockResolvedValue(Response.json({error,error_description:"fixture-sensitive"}, {status:upstream}));
  vi.stubGlobal("fetch", google);
  const load = workspaceSchedule(owner);
  await expect(load).rejects.toMatchObject({status, message: expect.stringMatching(message)});
  await expect(load).rejects.not.toThrow("fixture-sensitive");
  expect(google).toHaveBeenCalledOnce();
  expect((await (await getDb()).select().from(schema.calendarConnections))[0].encryptedTokens).toBe(expired);
});

it("treats a timeout as temporary and a later retry reads the selected schedule", async () => {
  const google = vi.fn()
    .mockRejectedValueOnce(new DOMException("fixture timeout","TimeoutError"))
    .mockResolvedValueOnce(Response.json({access_token:"new-fixture-access",expires_in:3600}))
    .mockResolvedValueOnce(Response.json({items:[]}));
  vi.stubGlobal("fetch", google);
  await expect(workspaceSchedule(owner)).rejects.toMatchObject({status:503});
  await expect(workspaceSchedule(owner)).resolves.toMatchObject({connected:true,events:[]});
  expect(google).toHaveBeenCalledTimes(3);
  expect(google.mock.calls[2][0]).toContain("calendars/fixture-calendar/events?");
  const [row] = await (await getDb()).select().from(schema.calendarConnections);
  expect(unseal(row.encryptedTokens)).toMatchObject({access_token:"new-fixture-access",refresh_token:"fixture-refresh-token",scheduleCalendarId:"fixture-calendar"});
});
