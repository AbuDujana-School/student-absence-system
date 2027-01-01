# Static application security analysis

This workflow provides read-only analysis of application source and server runtime dependencies:

- **CodeQL v4** analyzes JavaScript/TypeScript with the `security-extended` and `security-and-quality` query suites. SARIF findings are uploaded to GitHub Code Scanning.
- **Semgrep 1.190.0** runs the OWASP Top 10 and security-audit rulesets locally. Anonymous metrics are disabled. The report prints finding identifiers, locations, severity and confidence only. Findings with severity `ERROR` fail the job.
- **Trivy v0.77.0** scans filesystem dependencies and supported infrastructure configuration for `HIGH` and `CRITICAL` issues. The report prints vulnerability/misconfiguration metadata only; those severities fail the job.
- **Deno 2.9.10 audit** resolves the runtime-only dependency graph from all seven deployed Supabase Edge Function entrypoints into a temporary lockfile, then runs `deno audit --level=high`. This covers the npm/JSR dependencies reachable from those Edge Functions and fails on high/critical advisories or an unavailable audit service.

The repository currently has no committed Deno lockfile. The Deno job therefore resolves the declared import graph at CI time and stores its generated lockfile under the runner's temporary directory; it does not add or change application manifests or deployment files. This is a vulnerability-advisory check, not a guarantee that every package is free of risk, and it does not prove the exact dependency versions in an already-deployed Edge Function artifact.

Trivy's current filesystem scan does not recognize the repository's Deno imports as a Deno dependency manifest. Its successful run must not be interpreted as evidence that those Deno dependencies were audited; the dedicated Deno job addresses that gap. Trivy continues to cover formats and configuration types it supports.

All third-party GitHub Actions used here are pinned to immutable commit SHAs. Workflow permissions are read-only except CodeQL's narrowly scoped `security-events: write` permission required to publish SARIF results.

These jobs do not connect to Supabase production, read or modify school records, change PINs, deploy Edge Functions, or alter application settings. Dependency graph resolution is performed by the CI runner from repository source only.
