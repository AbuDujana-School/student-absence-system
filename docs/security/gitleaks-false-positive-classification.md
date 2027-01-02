# Gitleaks historical finding classification

Scan basis: complete Git history across all fetched remote branches and tags, revalidated on 2027-01-02.

## Exact fingerprints allowlisted

The full-history scan identified 100 exact fingerprints, classified as follows:

- 34 `jwt` fingerprints: decoded JWT samples use the Supabase `anon` role and refer to the school's existing production or development Supabase project. These are publishable client keys, not `service_role` tokens.
- 63 `generic-api-key` fingerprints: inspected occurrences were Supabase `sb_publishable` public keys, static storage-key names, labelled slot values, or deterministic Exam Control test-fixture identifiers. No `sb_secret`, service-role credential, or private key was identified in these inspected lines.
- 3 `github-pat` fingerprints: these are three historical detections representing two distinct classic GitHub Personal Access Token values committed in public history in `index.html` on 2026-11-04. The token values are not stored in this document or in scan summaries.

On 2027-01-02, the repository owner reviewed the account's GitHub **Tokens (classic)** and **Fine-grained personal access tokens** settings pages; both displayed no tokens created. The historical PATs remain treated as compromised and must never be reused. Their three exact historical fingerprints are allowlisted only to prevent already-reviewed historic occurrences from blocking the full-history scan. This account-page check is evidence of the current token lists, not independent cryptographic proof of the historical tokens' revocation status.

Only the 100 exact Gitleaks fingerprints are ignored in `.gitleaksignore`. There are no path-wide, rule-wide, or regex-wide suppressions. Any newly introduced PAT, or any changed historical occurrence producing a different fingerprint, remains detectable and will fail the full-history check.

## Revalidation

`tests/gitleaks_classified_allowlist_test.mjs` verifies the 97 previously classified public-key/test-fixture fingerprints, the exact three historical PAT fingerprints, the total count, uniqueness, and fingerprint syntax. The workflow continues to check out complete history, fetch all remote branches and tags, and run `gitleaks git --log-opts=--all` across all available refs.
