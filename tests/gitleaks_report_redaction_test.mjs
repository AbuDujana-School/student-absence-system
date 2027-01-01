import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

test("Gitleaks summary emits file metadata only and never prints match or secret fields", async () => {
  const dir = await mkdtemp(join(tmpdir(), "gitleaks-redaction-"));
  try {
    const reportPath = join(dir, "report.json");
    const sample = [{
      RuleID: "generic-api-key",
      File: "backups/old-config.js",
      Commit: "0123456789abcdef",
      StartLine: 42,
      EndLine: 42,
      Fingerprint: "0123456789abcdef0123456789abcdef",
      Match: "THIS-MUST-NEVER-APPEAR",
      Secret: "THIS-MUST-NEVER-APPEAR-EITHER",
      Author: "not-needed@example.invalid",
      Message: "do not print this message",
    }];
    await writeFile(reportPath, JSON.stringify(sample), "utf8");
    const script = new URL("../scripts/summarize-gitleaks-report.mjs", import.meta.url);
    const result = spawnSync(process.execPath, [script.pathname, reportPath], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /generic-api-key/);
    assert.match(result.stdout, /backups\/old-config\.js/);
    assert.match(result.stdout, /"start_line": 42/);
    assert.match(result.stdout, /0123456789abcdef0123456789abcdef/);
    assert.doesNotMatch(result.stdout, /THIS-MUST-NEVER-APPEAR/);
    assert.doesNotMatch(result.stdout, /not-needed@example\.invalid/);
    assert.doesNotMatch(result.stdout, /do not print this message/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
