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
test("only the General System Administrator can grant academic entry or school-wide read scope", () => {
  const createStart = edge.indexOf('if (body?.action === "admin_create_beneficiary")');
  const updateStart = edge.indexOf('if (body?.action === "admin_update_beneficiary"', createStart);
  const appSessionStart = edge.indexOf('if (body?.action === "app_session"', updateStart);
  assert.ok(createStart >= 0 && updateStart > createStart && appSessionStart > updateStart);
  const createHandler = edge.slice(createStart, updateStart);
  const updateHandler = edge.slice(updateStart, appSessionStart);
  assert.match(createHandler, /permissions\.academicPerformance === true/);
  assert.match(createHandler, /permissions\.academicPerformanceScope === "school_read"/);
  assert.match(createHandler, /requestedOverrides\.academicPerformance === true/);
  assert.match(createHandler, /منح دخول التحصيل أو نطاق الاطلاع الشامل متاح لمدير النظام العام فقط/);
  assert.match(updateHandler, /effectiveAcademicEntry/);
  assert.match(updateHandler, /normalizedScope/);
  assert.match(updateHandler, /إدارة صلاحيات الدخول ونطاق الاطلاع في منظومة التحصيل متاحة لمدير النظام العام فقط/);
  assert.match(updateHandler, /db\.rpc\("admin_manage_beneficiary"/);
});

