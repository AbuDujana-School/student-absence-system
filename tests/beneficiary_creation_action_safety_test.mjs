import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const edge = await readFile(new URL("../supabase/functions/student-affairs/index.ts", import.meta.url), "utf8");
const migration = await readFile(new URL("../supabase/migrations/20261203100000_admin_create_beneficiary.sql", import.meta.url), "utf8");

test("beneficiary creation requires an active server-validated app session and teacher-management permission", () => {
  const start = edge.indexOf('if (body?.action === "admin_create_beneficiary")');
  const end = edge.indexOf('if (body?.action === "admin_update_beneficiary"', start);
  assert.ok(start >= 0 && end > start);
  const handler = edge.slice(start, end);
  assert.ok(handler.includes("readAuthorizedAppSession(req.headers.get(\"authorization\"))"));
  assert.ok(handler.includes("hasFullAdministrativeAccess(principal)"));
  assert.ok(handler.includes('principal.permissions?.teachers === true'));
  assert.ok(handler.includes('db.rpc("admin_create_beneficiary"'));
});

test("ordinary beneficiary creation cannot elevate accounts or overwrite Student Affairs-owned fields", () => {
  const start = edge.indexOf('if (body?.action === "admin_create_beneficiary")');
  const end = edge.indexOf('if (body?.action === "admin_update_beneficiary"', start);
  const handler = edge.slice(start, end);
  assert.ok(handler.includes("permissions.admin === true || permissions.additionalAdmin === true"));
  assert.ok(handler.includes("studentAffairsOwnedKeys"));
  assert.ok(handler.includes("hasStudentAffairsOwnedValue(permissions[key])"));
  assert.ok(handler.includes('if (role === "teacher") permissions.mustChangePin = true;'));
  assert.ok(handler.includes("hasSecretField(permissions)"));
});

test("database creation RPC is service-role only and forces first-login PIN change", () => {
  assert.match(migration, /security definer[\s\S]*?set search_path = ''/);
  assert.match(migration, /revoke all on function public\.admin_create_beneficiary[\s\S]*from public, anon, authenticated/);
  assert.match(migration, /grant execute on function public\.admin_create_beneficiary[\s\S]*to service_role/);
  assert.match(migration, /jsonb_set\(p_permissions, '\{mustChangePin\}', 'true'::jsonb, true\)/);
});
