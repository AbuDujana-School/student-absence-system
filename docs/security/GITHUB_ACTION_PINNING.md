# GitHub Actions immutable pin policy

All external actions in `.github/workflows/*.yml` and `.yaml` must be referenced by a full 40-character commit SHA. A human-readable version comment may follow the SHA, for example `uses: actions/checkout@<full-commit-sha> # v4`.

The following pins were verified against upstream tag refs and GitHub's commit-verification metadata during this change:

| Action | Upstream tag | Immutable commit |
|---|---|---|
| actions/checkout | v4 | `11d5960a326750d5838078e36cf38b85af677262` |
| actions/setup-node | v4 | `49933ea5288caeca8642d1e84afbd3f7d6820020` |
| actions/upload-artifact | v4 | `ea165f8d65b6e75b540449e92b4886f43607fa02` |
| denoland/setup-deno | v2.0.3 | `e95548e56dfa95d4e1a28d6f422fafe75c4c26fb` |

A dedicated CI test rejects mutable version tags in future workflow changes. Local composite actions (`./...`) and Docker action references (`docker://...`) are outside this GitHub-action SHA test and must be reviewed under their respective integrity controls.

These changes pin the existing versions; they do not upgrade action behavior, change the Node/Deno runtime, or alter job permissions.
