# Academic component reads — 31 December 2026

The browser has several independent consumers of the same grade report: individual marks, teacher analysis, student detail and report summaries.

The frontend change shares only byte-identical overlapping requests for the three explicitly read-only component operations within one page and the same existing app token. Backend handlers and per-request authentication are unchanged. No completed-result cache or new persistence; independent consumers receive independent clones. A local non-allowlisted action or multipart upload clears pending sharing and prevents sharing while that operation is active. A changed token prevents an old result from being delivered. Cross-device mutations are not tracked by this page; no completed result is cached in this change.

Synthetic regression: 20 overlapping identical component reads -> one network request (95% fewer in this scenario); different scopes and options remain separate; failures retry; reads around mutation and upload remain independent. Local full Node suite: 558/558. This is not a measured production or billing reduction. No data, permissions, database or offline policy changes. Prepared locally on top of pending PR #1191; review and CI after #1191 is merged.
