# AGENTS.md — Abu Dujana School

This repository contains the production school system for Abu Dujana Al-Ansari School (Grades 9–12).

## Mandatory startup sequence
1. Read `AI_AGENT_RULES.md` completely.
2. Read `docs/ABUDUJANA_PROJECT_CONTEXT.md` completely before any material change.
3. Inspect the current `main`, recent commits, open pull requests, actual implementation, and relevant tests. Historical notes are not proof of current behavior.
4. Separate verified implementation facts, owner-approved decisions, and still-open requests.

## Non-negotiable safety rules
- Never delete, reset, replace, or seed over real school data.
- Do not change PIN/authentication, user roles, teacher permissions, or production database schema/data without explicit owner approval and a reviewed safe plan.
- Preserve student/teacher identities, names, schedules, attendance, behavior, exam assignments, offline operation, local storage, synchronization, and the Service Worker.
- Never expose secrets, PINs, or real student/teacher personal data in code, logs, tests, or public AI services.
- Use an isolated branch, minimal additive changes, regression tests, and a pull request. Do not merge or deploy before CI and impact review pass.
- Report status accurately: proposed, in progress, ready for review, merged (with SHA), or deployed (verified).

## Engineering conventions
- Arabic-first RTL UI; preserve the official school name and approved navy/green/gold identity. Do not use purple.
- Preserve existing data contracts, IDs, handlers, offline behavior, and A4 print behavior unless a necessary change is proven and tested.
- Verify the actual rendered PDF/Word output when changing print behavior.
- Do not invent build/test commands, schema, permissions, or completed functionality. Inspect the repository first.

The detailed system map, security checklist, exam-control requirements, academic analytics requirements, and workflow are in `docs/ABUDUJANA_PROJECT_CONTEXT.md`.
