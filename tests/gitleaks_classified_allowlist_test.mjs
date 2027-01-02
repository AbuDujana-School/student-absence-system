import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const ignore = (await readFile(new URL("../.gitleaksignore", import.meta.url), "utf8"))
  .split(/\r?\n/).map(line => line.trim()).filter(Boolean);

const knownPatFingerprints = [
  "abcfc776242a997c5a61f171ac458d3394eb0689:index.html:github-pat:514",
  "011fcf93efd2e103d4b2c8bc0239366bfd14244c:index.html:github-pat:514",
  "2bbcf600c8871402ce2093c2eea0b662eaf5834f:index.html:github-pat:515",
];

test("allowlist contains 97 classified public-key/test fingerprints and exactly three reviewed historical PAT fingerprints", () => {
  assert.equal(ignore.length, 100);
  assert.equal(new Set(ignore).size, ignore.length);

  for (const fingerprint of ignore) {
    assert.match(
      fingerprint,
      /^[0-9a-f]{40}:[^:]+:(?:generic-api-key|jwt|github-pat):\d+$/,
      "allowlist entries must be exact commit/file/rule/line fingerprints",
    );
  }

  const patEntries = ignore.filter(value => value.includes(":github-pat:"));
  const nonPatEntries = ignore.filter(value => !value.includes(":github-pat:"));
  assert.deepEqual([...patEntries].sort(), [...knownPatFingerprints].sort());
  assert.equal(nonPatEntries.length, 97);
  assert.ok(nonPatEntries.every(value => /:(?:generic-api-key|jwt):\d+$/.test(value)));
});

test("only the three reviewed historical PAT fingerprints are allowlisted", () => {
  for (const fingerprint of knownPatFingerprints) {
    assert.equal(ignore.includes(fingerprint), true);
  }
  assert.equal(ignore.filter(value => value.includes(":github-pat:")).length, 3);
});
