import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [subscriptionSource, dispatchSource] = await Promise.all([
  readFile(new URL("../supabase/functions/teacher-push-subscriptions/index.ts", import.meta.url), "utf8"),
  readFile(new URL("../supabase/functions/send-teacher-lesson-notifications/index.ts", import.meta.url), "utf8"),
]);

test("teacher Push subscription diagnostics log only a bounded error code", () => {
  assert.match(subscriptionSource, /function safeErrorCode\(error: unknown\): string/);
  assert.match(subscriptionSource, /console\.error\("Teacher push subscription request failed:", safeErrorCode\(error\)\)/);
  assert.doesNotMatch(subscriptionSource, /console\.(?:error|warn)\([^;\n]*\.message/);
});

test("Push delivery ledger stores a bounded HTTP summary, never the provider error body", () => {
  assert.match(dispatchSource, /function pushErrorSummary\(statusCode: number\): string/);
  assert.match(dispatchSource, /const statusCode = pushErrorStatus\(error\);\s*const message = pushErrorSummary\(statusCode\);/);
  assert.match(dispatchSource, /last_error: message/);
  assert.doesNotMatch(dispatchSource, /const message = error instanceof Error \? error\.message/);
  assert.doesNotMatch(dispatchSource, /console\.(?:error|warn)\([^;\n]*\.message/);
});
