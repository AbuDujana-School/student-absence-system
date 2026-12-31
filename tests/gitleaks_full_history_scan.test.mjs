import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const workflow = await readFile(new URL("../.github/workflows/gitleaks-secret-scan.yml", import.meta.url), "utf8");

test("Gitleaks checks out complete history and fetches all remote branch refs", () => {
  assert.match(workflow, /fetch-depth:\s*0/);
  assert.match(workflow, /git fetch --force --prune --tags origin '\+refs\/heads\/\*:refs\/remotes\/origin\/\*'/);
  assert.match(workflow, /git for-each-ref --format=/);
});

test("the scanner version and actions are pinned, and secret output is redacted", () => {
  assert.match(workflow, /gitleaks\/gitleaks-action@e0c47f4f8be36e29cdc102c57e68cb5cbf0e8d1e/);
  assert.match(workflow, /actions\/checkout@d23441a48e516b6c34aea4fa41551a30e30af803/);
  assert.match(workflow, /GITLEAKS_VERSION:\s*"8\.30\.1"/);
  assert.match(workflow, /gitleaks detect --redact/);
  assert.match(workflow, /--log-opts=--all/);
  assert.match(workflow, /GITLEAKS_ENABLE_COMMENTS:\s*"false"/);
});
