# Pending production cutovers

Files in this directory are deliberately **not** in Supabase CLI's active
`supabase/migrations/` directory. Normal `supabase db push` must not apply
them automatically.

## Teacher, administrator-settings and duty-report privilege cutover

`20261205120000_private_teacher_settings_duty.sql` is the final-stage
privilege cutover for the school application. It revokes direct browser-role access to teacher credential rows,
administrator settings, duty reports, and existing public sequences.
It must remain here until all of the following are verified in production:

1. All prerequisite migrations and the updated `student-affairs` Edge Function
   have been deployed and smoke-tested.
2. The updated frontend has been released through the official GitHub Pages path.
3. Installed PWA clients have adopted the new app shell, and an approved
   cutover window is available.

Only then should this migration be moved into `supabase/migrations/` in a
separate, explicitly reviewed final-cutover change, with a fresh timestamp
after every prerequisite migration. Do not use `migration repair` to simulate
execution: it changes migration history only and does not run this SQL.

The migration changes table grants, permissive policies and sequence grants
only. It does not update, delete or migrate school records, teacher accounts,
PIN material, permissions or duty history. Existing sequence permissions are
kept until this final cutover so older app shells continue working during rollout.
