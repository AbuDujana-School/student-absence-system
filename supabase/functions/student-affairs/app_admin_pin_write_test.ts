import { assertEquals, assert } from "jsr:@std/assert";
import { handleAdminPinWrite } from "./app_admin_pin_write.ts";

const headers = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};

const generalAdmin = {
  type: "admin",
  name: "مدير النظام العام",
  adminScope: "general" as const,
};

function fixture(options: {
  session?: { principal: typeof generalAdmin } | { principal: { type: string; name: string; adminScope?: "general" | "additional" } } | null;
  databaseError?: { code?: string; message?: string } | null;
} = {}) {
  const calls: Array<[string, ...unknown[]]> = [];
  const deps = {
    headers,
    async readSession(_authorization: string | null) {
      return options.session === undefined
        ? { principal: generalAdmin }
        : options.session;
    },
    db: {
      from(table: string) {
        calls.push(["from", table]);
        return {
          async upsert(row: Record<string, unknown>, config: unknown) {
            calls.push(["upsert", row, config]);
            return { error: options.databaseError || null };
          },
        };
      },
    },
  };
  return { deps, calls };
}

async function request(body: Record<string, unknown>, deps: any) {
  return await handleAdminPinWrite(new Request("https://unit.test/functions/v1/student-affairs", {
    method: "POST",
    headers: {
      authorization: "Bearer " + "a".repeat(64),
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  }), body, deps);
}

Deno.test("admin PIN writer rejects missing sessions before touching the database", async () => {
  const { deps, calls } = fixture({ session: null });
  const response = await request({
    pin_hash: "a".repeat(64),
    pin_salt: "b".repeat(32),
  }, deps);
  assertEquals(response.status, 401);
  assertEquals(calls.length, 0);
});

Deno.test("admin PIN writer is restricted to the General System Administrator", async () => {
  const principals = [
    { type: "teacher", name: "مدير مفوض", adminScope: undefined },
    { type: "admin", name: "مدير إضافي", adminScope: "additional" as const },
    { type: "admin", name: "اسم آخر", adminScope: "general" as const },
  ];
  for (const principal of principals) {
    const { deps, calls } = fixture({ session: { principal } });
    const response = await request({
      pin_hash: "a".repeat(64),
      pin_salt: "b".repeat(32),
    }, deps);
    assertEquals(response.status, 403);
    assertEquals(calls.length, 0);
  }
});

Deno.test("admin PIN writer rejects malformed hashes or salts before database access", async () => {
  const invalidPayloads = [
    { pin_hash: "not-a-hash", pin_salt: "b".repeat(32) },
    { pin_hash: "a".repeat(63), pin_salt: "b".repeat(32) },
    { pin_hash: "a".repeat(64), pin_salt: "short" },
    { pin_hash: "a".repeat(64), pin_salt: "g".repeat(32) },
  ];
  for (const payload of invalidPayloads) {
    const { deps, calls } = fixture();
    const response = await request(payload, deps);
    assertEquals(response.status, 400);
    assertEquals(calls.length, 0);
  }
});

Deno.test("General System Administrator can update only the admin_pin setting", async () => {
  const { deps, calls } = fixture();
  const response = await request({
    pin_hash: "A".repeat(64),
    pin_salt: "B".repeat(32),
  }, deps);
  assertEquals(response.status, 200);
  assertEquals(await response.json(), { ok: true });
  assertEquals(calls.length, 2);
  assertEquals(calls[0], ["from", "school_settings"]);
  const save = calls[1];
  assertEquals(save[0], "upsert");
  assertEquals(save[1], {
    key: "admin_pin",
    value: { hash: "a".repeat(64), salt: "b".repeat(32) },
  });
  assertEquals(save[2], { onConflict: "key" });
  assert(!JSON.stringify(await response.clone().json()).includes("pin_hash"));
});

Deno.test("database errors return a safe response without exposing internal details", async () => {
  const { deps, calls } = fixture({
    databaseError: { code: "42501", message: "sensitive database detail" },
  });
  const response = await request({
    pin_hash: "a".repeat(64),
    pin_salt: "b".repeat(32),
  }, deps);
  assertEquals(response.status, 500);
  const body = await response.json();
  assertEquals(body.error.includes("sensitive database detail"), false);
  assertEquals(calls.some(([kind]) => kind === "upsert"), true);
});
