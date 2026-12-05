# Credential, PIN, and offline-login security boundary

Updated: 2026-12-05

## Changes in this security checkpoint

- First-run database initialization requires an explicitly supplied administrator PIN containing 4–10 digits.
- Initialization refuses to replace a browser database that already contains school data, credentials, duty settings, or pending dirty changes.
- Initialization and credential migration do not manufacture the known default PIN `1234`.
- A failed legacy administrator-PIN conversion preserves the existing stored verifier instead of clearing it.
- The secure school-data gateway strips PIN hashes, salts, bearer tokens, and other secret fields from directory/settings responses.
- The current signed-in account can obtain only its own offline verifier through the authenticated `app_get_own_offline_credential` action.
- Existing local credential entries are preserved when a secret-free teacher directory refresh replaces profile data; a missing verifier in the response must not erase a verifier already cached on that device.

These changes do not rewrite an existing teacher PIN, administrator PIN, custom-user PIN, account identity, role, or permission row.

## Verified online credential flow

- Online PIN verification is performed by the `student-affairs` Edge Function. It resolves the canonical account on the server and returns a sanitized principal plus an opaque app session, not a directory of PIN hashes or salts.
- Every protected read revalidates the current app session and reloads the principal's current permissions.
- The own-offline-credential action returns only the authenticated principal's verifier. It does not return credentials for other teachers.
- Teacher directory reads may contain permitted profile and role data, but generic reads remove PIN hashes/salts and other credential material.
- PIN changes and beneficiary creation/update are validated by the server and persisted through narrowly scoped service-role RPCs. Rotating a PIN revokes sessions belonging to that exact account; unrelated teachers and records are not reset.

## Offline-login compatibility boundary

Offline login still uses the credentials already stored in the device's local snapshot.

- A device upgraded from the previous application can retain credential verifiers it already had cached. The secure profile refresh preserves those local entries instead of replacing them with null values.
- After a successful online login, the device fetches and saves the verifier for that signed-in account only. Subsequent offline login for that account can use that device's saved snapshot.
- A new or cleared browser profile does not receive all teachers' PIN verifiers through the generic directory. Each account must complete one successful online login on that device before its own verifier is available for offline login there.
- Therefore, a device that has never cached a particular teacher's verifier cannot authenticate that teacher offline. This is an intentional confidentiality boundary, but it is a rollout consideration for shared school devices and must be explained and tested before production adoption.

Do not re-enable broad directory credential reads merely to make a fresh device cache every PIN. Any future multi-account offline provisioning must use a separately reviewed device-enrollment or equivalent protected design, with explicit device scope, revocation, secure local storage, and a tested recovery path.

## Rollout and production safeguards

- The final browser-role lockdown for `teachers`, `school_settings`, and `duty_reports` remains staged in `supabase/pending-migrations/`; it must not be applied before the matching frontend and Edge Function are deployed and verified.
- No production credential values are read or modified by these tests.
- No production rows, teacher identities, permissions, student records, attendance, behavior, reserve assignments, or duty history are changed by this checkpoint.
- No production RLS/grant migration or Edge Function deployment is implied by merging this branch.
- Before final cutover, test existing offline devices, newly provisioned devices, account switching, own-PIN rotation, forced first-login PIN change, and recovery when the server login endpoint is unreachable.
