import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";

const workflowDir = ".github/workflows";
const files = readdirSync(workflowDir).filter(name => /\\.ya?ml$/i.test(name));

assert.ok(files.length > 0, "GitHub Actions workflow files must be present");

for (const name of files) {
  const file = join(workflowDir, name);
  const source = readFileSync(file, "utf8");
  const match = source.match(/^permissions:\\s*\\n((?:^[ \\t]+[^\\n]*\\n?)*)/m);
  assert.ok(match, `${name} must declare explicit workflow permissions`);

  const entries = match[1]
    .split("\\n")
    .map(line => line.trim())
    .filter(Boolean);
  assert.deepEqual(
    entries,
    ["contents: read"],
    `${name} must use the least-privilege contents: read token only`,
  );
}

console.log(`Verified least-privilege permissions in all ${files.length} GitHub Actions workflows.`);
