import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";

const root = new URL("../.github/workflows/", import.meta.url);
const paths = await readdir(root, { recursive: true });
const workflowFiles = paths.filter(path => /\.(?:yml|yaml)$/i.test(path));

test("all third-party GitHub Actions in workflow files are pinned to immutable 40-character commit SHAs", async () => {
  assert.ok(workflowFiles.length > 0, "workflow directory should contain YAML files");
  const findings = [];
  for (const relativePath of workflowFiles) {
    const source = await readFile(new URL(relativePath, root), "utf8");
    const lines = source.split(/\r?\n/);
    for (let index = 0; index < lines.length; index++) {
      const match = lines[index].match(/^\s*(?:-\s*)?uses:\s*([^\s#]+)/);
      if (!match) continue;
      const reference = match[1];
      if (reference.startsWith("./") || reference.startsWith("docker://")) continue;
      if (!/@[0-9a-f]{40}$/i.test(reference)) {
        findings.push(relative(relativePath, relativePath) + ":" + (index + 1) + " " + reference.replace(/@.*/, "@[UNPINNED]"));
      }
    }
  }
  assert.deepEqual(findings, [], "all third-party actions must use verified immutable SHAs");
});

test("critical common actions keep their verified immutable pins in this repository", async () => {
  const expected = new Map([
    ["actions/checkout", "11d5960a326750d5838078e36cf38b85af677262"],
    ["actions/setup-node", "49933ea5288caeca8642d1e84afbd3f7d6820020"],
    ["actions/upload-artifact", "ea165f8d65b6e75b540449e92b4886f43607fa02"],
    ["denoland/setup-deno", "e95548e56dfa95d4e1a28d6f422fafe75c4c26fb"],
  ]);
  const seen = new Map();
  for (const relativePath of workflowFiles) {
    const source = await readFile(new URL(relativePath, root), "utf8");
    for (const line of source.split(/\r?\n/)) {
      const match = line.match(/^\s*(?:-\s*)?uses:\s*([^\s#]+)/);
      if (!match) continue;
      const value = match[1];
      const at = value.lastIndexOf("@");
      if (at < 0) continue;
      const action = value.slice(0, at), sha = value.slice(at + 1);
      if (expected.has(action)) seen.set(action, sha);
    }
  }
  for (const [action, sha] of expected) {
    assert.equal(seen.get(action), sha, "unexpected or missing immutable pin for " + action);
  }
});
