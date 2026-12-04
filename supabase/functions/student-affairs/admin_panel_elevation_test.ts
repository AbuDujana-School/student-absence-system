import { assertEquals } from "jsr:@std/assert";
import { handleAdminPanelElevation } from "./admin_panel_elevation.ts";

const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
const general = { type: "admin", name: "مدير النظام العام", adminScope: "general", permissions: { teachers: true } };
function fixture(options: {
  session?: boolean;
  pinPrincipal?: any;
  blocked?: boolean;
} = {}) {
  const calls: Array<[string, ...unknown[]]> = [];
  return {
    calls,
    deps: {
      headers,
      async readSession() {
        calls.push(["readSession"]);
        return options.session === false ? null : { principal: { type: "teacher", name: "Teacher A" } };
      },
      async rateLimit() { calls.push(["rateLimit"]); return { key: "ip-key", blocked: options.blocked === true }; },
      async verifyGeneralAdminPin(pin: string) { calls.push(["verifyPin", pin]); return options.pinPrincipal === undefined ? general : options.pinPrincipal; },
      async failedLogin(key: string) { calls.push(["failedLogin", key]); },
      async clearFailedLogin(key: string) { calls.push(["clearFailedLogin", key]); },
      async issueSession(principal: any, now: number, ttlHours: number) {
        calls.push(["issueSession", principal, now, ttlHours]);
        return { token: "b".repeat(64), expires_at: new Date(now + ttlHours * 60 * 60 * 1000).toISOString() };
      },
      now: () => Date.parse("2026-12-04T08:00:00Z"),
    },
  };
}
async function request(body: unknown, deps: any) {
  return await handleAdminPanelElevation(new Request("https://unit.test/functions/v1/student-affairs", {
    method: "POST",
    headers: { authorization: "Bearer " + "a".repeat(64), "content-type": "application/json" },
    body: JSON.stringify(body),
  }), body, deps);
}
async function bodyOf(response: Response) { return await response.json(); }

Deno.test("temporary elevation requires a current app session before validating the PIN", async () => {
  const { deps, calls } = fixture({ session: false });
  const response = await request({ pin: "1234" }, deps);
  assertEquals(response.status, 401);
  assertEquals(calls.map(call => call[0]), ["readSession"]);
});

Deno.test("general administrator PIN issues a separate 30-minute elevated app session", async () => {
  const { deps, calls } = fixture();
  const response = await request({ pin: "1234" }, deps);
  assertEquals(response.status, 200);
  const body = await bodyOf(response);
  assertEquals(body.principal, { type: "admin", name: "مدير النظام العام" });
  assertEquals(body.token, "b".repeat(64));
  const issue = calls.find(call => call[0] === "issueSession");
  assertEquals(issue?.[3], 0.5);
  assert(calls.some(call => call[0] === "clearFailedLogin"));
});

Deno.test("teacher or Additional Admin PIN cannot issue general-admin elevation", async () => {
  for (const principal of [
    { type: "teacher", name: "Teacher A", permissions: { admin: true } },
    { type: "admin", name: "Additional A", adminScope: "additional", permissions: { dutyManagement: true } },
  ]) {
    const { deps, calls } = fixture({ pinPrincipal: principal });
    const response = await request({ pin: "1234" }, deps);
    assertEquals(response.status, 401);
    assertEquals(calls.some(call => call[0] === "issueSession"), false);
    assert(calls.some(call => call[0] === "failedLogin"));
  }
});

Deno.test("rate-limited or malformed elevation requests fail before PIN verification", async () => {
  const blocked = fixture({ blocked: true });
  const blockedResponse = await request({ pin: "1234" }, blocked.deps);
  assertEquals(blockedResponse.status, 429);
  assertEquals(blocked.calls.some(call => call[0] === "verifyPin"), false);

  const malformed = fixture();
  const malformedResponse = await request({ pin: "12a4" }, malformed.deps);
  assertEquals(malformedResponse.status, 400);
  assertEquals(malformed.calls.some(call => call[0] === "rateLimit" || call[0] === "verifyPin"), false);
});
