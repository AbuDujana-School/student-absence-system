import { assertEquals, assert } from "jsr:@std/assert";
import {
  createAdminCredentialRevision,
  createOfflineCredentialRevision,
  isValidOfflineCredentialMaterial,
} from "./app_offline_credential_policy.ts";

Deno.test("offline credential material accepts only bounded hexadecimal hash and salt values", () => {
  assertEquals(isValidOfflineCredentialMaterial("a".repeat(64), "b".repeat(32)), true);
  assertEquals(isValidOfflineCredentialMaterial("a".repeat(63), "b".repeat(32)), false);
  assertEquals(isValidOfflineCredentialMaterial("a".repeat(64), "b".repeat(15)), false);
  assertEquals(isValidOfflineCredentialMaterial("x".repeat(64), "b".repeat(32)), false);
});

Deno.test("offline credential revision is stable and does not expose the source verifier", async () => {
  const input = { role: "teacher", hash: "a".repeat(64), salt: "b".repeat(32), permissions: { attendance: true } };
  const revision = await createOfflineCredentialRevision(input);
  const same = await createOfflineCredentialRevision({ ...input });
  assert(revision);
  assertEquals(revision, same);
  assertEquals(revision.length, 64);
  assertEquals(revision.includes(input.hash), false);
  assertEquals(revision.includes(input.salt), false);
});

Deno.test("offline credential revision rotates when PIN material or effective permissions change", async () => {
  const input = { role: "teacher", hash: "a".repeat(64), salt: "b".repeat(32), permissions: { attendance: true } };
  const baseline = await createOfflineCredentialRevision(input);
  const changedPin = await createOfflineCredentialRevision({ ...input, hash: "c".repeat(64) });
  const changedSalt = await createOfflineCredentialRevision({ ...input, salt: "d".repeat(32) });
  const changedPermissions = await createOfflineCredentialRevision({ ...input, permissions: { attendance: false } });
  const changedRole = await createOfflineCredentialRevision({ ...input, role: "custom" });
  for (const result of [changedPin, changedSalt, changedPermissions, changedRole]) {
    assert(result);
    assert(result !== baseline);
  }
});

Deno.test("admin credential revision uses the same non-secret comparison contract", async () => {
  const revision = await createAdminCredentialRevision({ hash: "a".repeat(64), salt: "b".repeat(32) });
  assert(revision);
  assertEquals(revision.length, 64);
  assertEquals(await createAdminCredentialRevision({ pin: "1234" }), null);
  assertEquals(await createAdminCredentialRevision(null), null);
});
