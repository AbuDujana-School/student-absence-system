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
  assert.ok(handler.includes("hasStudentAffairsOwnedPermissions(permissions)"));
  assert.ok(handler.includes('if (role === "teacher") permissions.mustChangePin = true;'));
  assert.ok(handler.includes("hasSecretField(permissions)"));
});

test("batch beneficiary sync cannot create or overwrite Student Affairs-owned membership fields", () => {
  assert.ok(edge.includes('import {\n  hasStudentAffairsOwnedPermissions,\n  preserveStudentAffairsOwnedPermissions,\n} from "./beneficiary_permissions_policy.ts";'));

  const createStart = edge.indexOf('if (body?.action === "admin_create_beneficiary")');
  const createEnd = edge.indexOf('if (body?.action === "admin_update_beneficiary"', createStart);
  assert.ok(createStart >= 0 && createEnd > createStart);
  const directCreate = edge.slice(createStart, createEnd);
  assert.ok(directCreate.includes("hasStudentAffairsOwnedPermissions(permissions)"),
    "The direct create path must reject Student Affairs-owned permissions");

  const batchStart = edge.indexOf('if (body?.action === "app_sync_beneficiaries")');
  const batchEnd = edge.indexOf('if (body?.action === "app_duty_report_upsert")', batchStart);
  assert.ok(batchStart >= 0 && batchEnd > batchStart);
  const batch = edge.slice(batchStart, batchEnd);
  assert.ok(batch.includes("hasStudentAffairsOwnedPermissions(permissions)"),
    "A handcrafted new-account sync batch must not create a Student Affairs membership");
  assert.ok(batch.includes("preserveStudentAffairsOwnedPermissions(permissions, saved)"),
    "Existing Student Affairs membership must be restored from the canonical server record");
  assert.ok(batch.indexOf("hasStudentAffairsOwnedPermissions(permissions)") < batch.indexOf('db.rpc("admin_create_beneficiary"'),
    "Membership authorization must be checked before the service-role account creation RPC");
});

test("direct server-side beneficiary creation verifies the supplied PIN and rejects duplicates", () => {
  const start = edge.indexOf('if (body?.action === "admin_create_beneficiary")');
  const end = edge.indexOf('if (body?.action === "admin_update_beneficiary"', start);
  const handler = edge.slice(start, end);
  assert.ok(handler.includes("!validPin(body.new_pin)"),
    "Direct creation must require the new PIN rather than accepting only hash material");
  assert.ok(handler.includes("verifyExistingPin(body.new_pin, pinSalt, pinHash"),
    "Direct creation must verify the submitted PIN against the hash and salt");
  assert.ok(handler.includes("findAppPrincipal(body.new_pin"),
    "Direct creation must reject PINs already assigned to another principal");
});

test("database creation RPC is service-role only and forces first-login PIN change", () => {
  assert.match(migration, /security definer[\s\S]*?set search_path = ''/);
  assert.match(migration, /revoke all on function public\.admin_create_beneficiary[\s\S]*from public, anon, authenticated/);
  assert.match(migration, /grant execute on function public\.admin_create_beneficiary[\s\S]*to service_role/);
  assert.match(migration, /jsonb_set\(p_permissions, '\{mustChangePin\}', 'true'::jsonb, true\)/);
});


test("direct beneficiary updates preserve omitted permissions from the canonical server record", () => {
  const start = edge.indexOf('if (body?.action === "admin_update_beneficiary" || body?.action === "admin_delete_beneficiary")');
  const end = edge.indexOf('if (body?.action === "app_session")', start);
  assert.ok(start >= 0 && end > start);
  const handler = edge.slice(start, end);

  assert.ok(handler.includes('.select("role,permissions")'),
    "Direct permission updates must read the canonical target permission snapshot");
  assert.ok(handler.includes("preserveStudentAffairsOwnedPermissions(permissions, savedPermissions)"),
    "Missing reserve, duty, admin-records, reporting and future grants must be retained");
  assert.ok(handler.includes("containsSecretField(permissions)"),
    "Generic permission JSON must not accept credential or token fields");
  assert.ok(handler.includes("savedPermissions.admin === true || savedPermissions.additionalAdmin === true"),
    "Additional Admin must not edit another elevated account");
});
