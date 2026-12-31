# Static application security analysis

This workflow adds three read-only source and dependency analysis jobs:

- **CodeQL v4** for JavaScript/TypeScript, using the `security-extended` and `security-and-quality` query suites. SARIF findings are uploaded to GitHub Code Scanning.
- **Semgrep 1.190.0** using the public OWASP Top 10 and security-audit rulesets. The CLI runs locally in the workflow without a Semgrep App token; anonymous metrics are disabled. Only rule IDs, file paths, lines, severity and confidence are printed.
- **Trivy v0.70.0** filesystem scan for high/critical dependency vulnerabilities and security misconfiguration. It excludes the Git object store and historical snapshots/backups. Only vulnerability/misconfiguration metadata is printed.

All third-party GitHub Actions are pinned to immutable commit SHAs. Permissions are read-only except the CodeQL job's narrowly scoped `security-events: write` needed to publish SARIF findings.

The Semgrep and Trivy jobs are initially report-only: detected findings do not automatically fail the build or change any application files. They must be reviewed before individual fixes are proposed. This avoids disabling existing school functions based on untriaged scanner suggestions.

No database, Supabase Edge Function, student record, PIN, deployment or application setting is changed by these jobs.
