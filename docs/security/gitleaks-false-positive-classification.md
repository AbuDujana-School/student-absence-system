# Gitleaks historical finding classification

Scan basis: full Git history across remote branches, completed on 2026-12-31.

## Exact fingerprints allowlisted

The repository-wide scan reported 97 unique fingerprints that were individually classified from their historical source lines:

- 34 `jwt` fingerprints: each decoded JWT sample uses the Supabase `anon` role and refers to the school's existing production or development Supabase project. These are publishable client keys, not `service_role` tokens.
- 63 `generic-api-key` fingerprints: inspected occurrences were Supabase `sb_publishable` public keys, static storage-key names, labelled slot values, or deterministic Exam Control test-fixture identifiers. No `sb_secret`, service-role credential, or private key was identified in these inspected lines.

Only exact Gitleaks fingerprints are ignored in `.gitleaksignore`. There are no path-wide, rule-wide, or regex-wide suppressions. Future changes, new commits, and new values remain scannable.

## Findings deliberately not allowlisted

Three `github-pat` fingerprints remain active and are intentionally absent from `.gitleaksignore`. They represent two distinct classic GitHub Personal Access Token values that were committed in public history in `index.html` on 2026-11-04. Their values are never recorded in this document or the scan summary. Treat both tokens as compromised and revoke them in GitHub Settings → Developer settings → Personal access tokens → Tokens (classic).

The PAT findings are retained as CI failures until the two tokens have been revoked. Do not suppress these fingerprints before revocation.

## Revalidation

`tests/gitleaks_classified_allowlist_test.mjs` checks the exact fingerprint count, syntax, and the absence of every known PAT fingerprint from the allowlist. `gitleaks detect --log-opts=--all` continues to inspect all fetched branch histories.
