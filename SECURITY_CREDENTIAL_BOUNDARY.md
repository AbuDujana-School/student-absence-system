# Credential and PIN security checkpoint

Updated: 2026-12-05

## Changes in this checkpoint

- First-run database initialization now requires an explicitly supplied 4–10 digit administrator PIN.
- Initialization refuses to replace a database that already contains school data, credential records, or pending dirty changes.
- Credential migration no longer manufactures the known default PIN `1234` when the administrator record is missing.
- A failed legacy administrator-PIN conversion preserves the existing stored value instead of clearing it.
- A static regression test runs in the security-hardening workflow.

These changes do not alter an existing teacher PIN, administrator PIN, custom-user PIN, account role, or permission record.

## Verified credential flow

- Online PIN verification is performed by the `student-affairs` Edge Function. It reads the administrator verifier from `school_settings`, and teacher/custom-user verifiers from `teachers`; it returns a sanitized principal and an opaque application session, not PIN hashes or salts.
- `app_session` re-resolves the current principal on the server and returns that projected identity.
- The browser uses the server login first. The existing local PIN verifier remains a compatibility path only when the authentication endpoint is unavailable or the browser is offline; local-only sessions are blocked from cloud reads and writes.
- Offline login currently depends on the locally restored credential snapshot. The normal sync still downloads teacher PIN verifier columns and the administrator verifier to preserve this existing behavior.

## Important work not yet changed

The browser still holds PIN verifiers in its in-memory database and offline snapshots. Those fields also flow through the legacy direct school-data synchronization path. Removing them now would change offline login availability, especially on a device that has not previously cached the credentials.

A safe replacement requires a separately tested device-scoped offline-auth design and reviewed PIN-change/reset server actions. Do not revoke the legacy read path or change credential columns until that contract preserves existing PINs and the required offline behavior.

PIN-change writes still participate in the legacy general synchronization path. The server login verifier and the browser write path must be migrated together so a successful PIN change cannot leave the server verifier, legacy compatibility verifier, local cache, and teacher session out of agreement.

## Safety constraints retained

- No production credential values were read or changed during this checkpoint.
- No PIN hashes, salts, tokens, or raw PINs were added to logs or fixtures.
- No production RLS/grant changes or Supabase function deployment were performed.
- No rows, teacher identities, student records, schedules, permissions, attendance, behavior, reserve, or duty records were modified.
