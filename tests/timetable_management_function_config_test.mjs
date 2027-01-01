import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const config = readFileSync(new URL("../supabase/config.toml", import.meta.url), "utf8");

test("timetable-management disables gateway JWT verification for its custom app sessions", () => {
  const lines = config.split(/\r?\n/);
  const header = "[functions.timetable-management]";
  const sectionIndexes = lines
    .map((line, index) => line.trim() === header ? index : -1)
    .filter(index => index >= 0);

  assert.equal(sectionIndexes.length, 1, "config.toml must contain exactly one timetable-management function section");

  const start = sectionIndexes[0];
  const nextSection = lines.findIndex((line, index) =>
    index > start && /^\s*\[[^\]]+\]\s*$/.test(line)
  );
  const sectionLines = lines.slice(start + 1, nextSection < 0 ? undefined : nextSection);
  const settings = sectionLines.filter(line => /^\s*verify_jwt\s*=/.test(line));

  assert.equal(settings.length, 1, "timetable-management must declare verify_jwt exactly once");
  assert.match(
    settings[0],
    /^\s*verify_jwt\s*=\s*false\s*(?:#.*)?$/,
    "timetable-management must keep gateway JWT verification disabled because it validates its own app session",
  );
});
