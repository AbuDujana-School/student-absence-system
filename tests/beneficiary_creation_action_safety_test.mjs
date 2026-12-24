import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const edge = await readFile(new URL("../supabase/functions/student-affairs/index.ts", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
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

test("custom beneficiary creation uses the authenticated credential RPC, never generic school-data sync", async () => {
  const start = html.indexOf("async function addCustomUser()");
  const end = html.indexOf("function renderCustomUsersList()", start);
  assert.ok(start >= 0 && end > start, "custom user creation handler must exist");
  const handler = html.slice(start, end);
  assert.match(handler, /appAuthRequest\(\{[\s\S]*action:\s*['"]admin_create_beneficiary['"]/);
  assert.match(handler, /principal_role:\s*['"]custom['"]/);
  assert.match(handler, /pin_hash:\s*rec\.hash/);
  assert.match(handler, /pin_salt:\s*rec\.salt/);
  assert.ok(handler.indexOf("await appAuthRequest") < handler.indexOf("db.customUsers.push"));
  assert.match(handler, /dirtySets\.teachers\.delete\(name\)/);
  assert.doesNotMatch(handler, /dirtySets\.teachers\.add\(name\)/);
  assert.doesNotMatch(handler, /saveSystemDataToCloud\(\)/);
});
