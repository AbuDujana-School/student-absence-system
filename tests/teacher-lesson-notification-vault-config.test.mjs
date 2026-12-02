import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(
  new URL("../supabase/migrations/20261202050000_teacher_lesson_notification_vault_config.sql", import.meta.url),
  "utf8",
);
const subscription = await readFile(
  new URL("../supabase/functions/teacher-push-subscriptions/index.ts", import.meta.url),
  "utf8",
);
const dispatcher = await readFile(
  new URL("../supabase/functions/send-teacher-lesson-notifications/index.ts", import.meta.url),
  "utf8",
);

test("Vault runtime configuration is exposed only to service_role", () => {
  assert.match(migration, /security definer/i);
  assert.match(migration, /set search_path = ''/i);
  assert.match(migration, /vault\.decrypted_secrets/);
  assert.match(migration, /revoke all on function public\.get_teacher_lesson_notification_config\(\) from public, anon, authenticated/i);
  assert.match(migration, /grant execute on function public\.get_teacher_lesson_notification_config\(\) to service_role/i);
});

test("both Edge Functions retrieve runtime credentials through the guarded Vault RPC", () => {
  assert.match(subscription, /db\.rpc\("get_teacher_lesson_notification_config"\)/);
  assert.match(dispatcher, /db\.rpc\("get_teacher_lesson_notification_config"\)/);
  assert.doesNotMatch(subscription, /Deno\.env\.get\("VAPID_PUBLIC_KEY"\)/);
  assert.doesNotMatch(dispatcher, /Deno\.env\.get\("(TEACHER_LESSON_CRON_SECRET|VAPID_PUBLIC_KEY|VAPID_PRIVATE_KEY|VAPID_SUBJECT)"\)/);
});
