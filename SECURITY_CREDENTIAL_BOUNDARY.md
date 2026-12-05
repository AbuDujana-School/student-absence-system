# Credential, PIN, and offline-login security boundary

Updated: 2026-12-05

## Changes in this security checkpoint

- First-run database initialization requires an explicitly supplied administrator PIN containing 4–10 digits.
- Initialization refuses to replace a browser database that already contains school data, credentials, duty settings, or pending dirty changes.
- Initialization and credential migration do not manufacture the known default PIN `1234`.
- A failed legacy administrator-PIN conversion preserves the existing stored verifier instead of clearing it.
- The secure school-data gateway strips PIN hashes, salts, bearer tokens, and other secret fields from directory/settings responses.
- The current signed-in account can obtain only its own offline verifier through the authenticated `app_get_own_offline_credential` action.
- A secret-free teacher-directory refresh preserves cached verifiers only while the same principal-scoped private cache remains active. Switching to another account deliberately clears the previous principal's private cache, including other teachers' locally cached verifiers, before hydrating the new account.

These changes do not rewrite an existing teacher PIN, administrator PIN, custom-user PIN, account identity, role, or permission row.

## Verified online credential flow

- Online PIN verification is performed by the `student-affairs` Edge Function. It resolves the canonical account on the server and returns a sanitized principal plus an opaque app session, not a directory of PIN hashes or salts.
- Every protected read revalidates the current app session and reloads the principal's current permissions.
- The own-offline-credential action returns only the authenticated principal's verifier. It does not return credentials for other teachers.
- Teacher directory reads may contain permitted profile and role data, but generic reads remove PIN hashes/salts and other credential material.
- PIN changes and beneficiary creation/update are validated by the server and persisted through narrowly scoped service-role RPCs. Rotating a PIN revokes sessions belonging to that exact account; unrelated teachers and records are not reset.

## Offline-login compatibility boundary

Offline login still uses the credentials already stored in the device's local snapshot.

- A device upgraded from the previous application may retain the verifier for the account whose private snapshot remains active. This is not a promise to retain every verifier that an older version once downloaded: changing accounts clears the previous principal-scoped cache, including other teachers' cached verifiers.
- After a successful online login, the device fetches and saves the verifier for that signed-in account only. Subsequent offline login is supported for that account while its private snapshot remains active; signing in as another account replaces that active private snapshot.
- A new or cleared browser profile does not receive all teachers' PIN verifiers through the generic directory. Each account must complete one successful online login on that device before its own verifier is available for offline login there.
- Therefore, a device cannot authenticate every teacher offline merely because an older version once cached their verifiers. It can authenticate the account matching its last active private snapshot; other teachers must sign in online again after a scope switch. This is an intentional confidentiality boundary, but it is a material compatibility limitation for shared school devices and remains a blocker for production adoption until the school accepts or replaces this behavior.

Do not re-enable broad directory credential reads merely to make a fresh device cache every PIN. Any future multi-account offline provisioning must use a separately reviewed device-enrollment or equivalent protected design, with explicit device scope, revocation, secure local storage, and a tested recovery path.

## Rollout and production safeguards

- The final browser-role lockdown for `teachers`, `school_settings`, and `duty_reports` remains staged in `supabase/pending-migrations/`; it must not be applied before the matching frontend and Edge Function are deployed and verified.
- No production credential values are read or modified by these tests.
- No production rows, teacher identities, permissions, student records, attendance, behavior, reserve assignments, or duty history are changed by this checkpoint.
- No production RLS/grant migration or Edge Function deployment is implied by merging this branch.
- Before final cutover, test existing offline devices, newly provisioned devices, account switching, own-PIN rotation, forced first-login PIN change, and recovery when the server login endpoint is unreachable.
