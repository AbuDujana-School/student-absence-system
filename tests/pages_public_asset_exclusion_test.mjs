import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [config, redirects, notFound] = await Promise.all([
  readFile(new URL("../_config.yml", import.meta.url), "utf8"),
  readFile(new URL("../_redirects", import.meta.url), "utf8"),
  readFile(new URL("../404.html", import.meta.url), "utf8"),
]);

test("Jekyll excludes private diagnostics, audit docs, backups, Supabase source, and test files from Pages output", () => {
  assert.ok(config.split(/\r?\n/).includes("  - _redirects"), "Cloudflare redirect manifest must be included in the Jekyll output");
  assert.ok(config.split(/\r?\n/).includes("  - _routes.json"), "Cloudflare Functions route manifest must be included in the Jekyll output");
  assert.ok(config.split(/\r?\n/).includes("  - functions/"), "Pages Function source must be excluded from static output");
  assert.match(config, /^exclude:\s*$/m);
  for (const entry of [
    "admin-login-diagnostics.html",
    "backups/",
    "docs/",
    "AGENTS.md",
    "AI_AGENT_RULES.md",
    "GEMINI.md",
    "PWA-README.md",
    "SECURITY_MIGRATION_PLAN.md",
    "SMART_SUBSTITUTION_IMPLEMENTATION_PLAN.md",
    "STUDENT_AFFAIRS_SECURITY_PREVIEW.md",
    "TEACHER_LESSON_NOTIFICATIONS.md",
    "supabase/",
    "tests/",
  ]) {
    assert.ok(config.split(/\r?\n/).includes("  - " + entry), "missing Jekyll exclusion for " + entry);
  }
});

test("Cloudflare Pages returns HTTP 404 for the same internal-only paths", () => {
  const rules = redirects.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  for (const route of [
    "/admin-login-diagnostics.html",
    "/backups/*",
    "/docs",
    "/docs/*",
    "/AGENTS.html",
    "/AI_AGENT_RULES.html",
    "/GEMINI.html",
    "/PWA-README.html",
    "/SECURITY_MIGRATION_PLAN.html",
    "/SMART_SUBSTITUTION_IMPLEMENTATION_PLAN.html",
    "/STUDENT_AFFAIRS_SECURITY_PREVIEW.html",
    "/TEACHER_LESSON_NOTIFICATIONS.html",
    "/supabase/*",
    "/tests/*",
  ]) {
    assert.ok(rules.includes(route + " /404.html 404"), "missing HTTP 404 rule for " + route);
  }
});

test("the custom 404 page contains no application session or school data", () => {
  assert.match(notFound, /<html lang="ar" dir="rtl">/);
  assert.match(notFound, /name="robots" content="noindex, nofollow"/);
  assert.match(notFound, /الصفحة غير متاحة/);
  assert.doesNotMatch(notFound, /app_login|student_affairs|localStorage|pin_hash|SUPABASE/);
});
