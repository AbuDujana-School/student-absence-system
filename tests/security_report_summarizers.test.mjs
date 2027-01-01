import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

async function runSummarizer(scriptPath, report, expectedStatus = 0) {
  const dir = await mkdtemp(join(tmpdir(), "school-security-report-"));
  try {
    const reportPath = join(dir, "report.json");
    await writeFile(reportPath, JSON.stringify(report), "utf8");
    const script = new URL(scriptPath, import.meta.url);
    const result = spawnSync(process.execPath, [script.pathname, reportPath], { encoding: "utf8" });
    assert.equal(result.status, expectedStatus, result.stderr);
    return result.stdout;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("Semgrep summary prints finding metadata but no message or source context", async () => {
  const output = await runSummarizer("../scripts/summarize-semgrep-report.mjs", {
    results: [{
      check_id: "javascript.express.security.audit.xss",
      path: "supabase/functions/student-affairs/index.ts",
      start: { line: 84, col: 5 },
      extra: {
        severity: "ERROR",
        message: "SENSITIVE-MESSAGE-MUST-NOT-PRINT",
        lines: "SENSITIVE-SOURCE-CODE-MUST-NOT-PRINT",
        metadata: { confidence: "HIGH" },
      },
    }],
  }, 1);
  assert.match(output, /javascript\.express\.security\.audit\.xss/);
  assert.match(output, /"line": 84/);
  assert.match(output, /"severity": "ERROR"/);
  assert.doesNotMatch(output, /SENSITIVE-MESSAGE-MUST-NOT-PRINT|SENSITIVE-SOURCE-CODE-MUST-NOT-PRINT/);
});

test("Trivy summary prints vulnerability metadata but not descriptions or source snippets", async () => {
  const output = await runSummarizer("../scripts/summarize-trivy-report.mjs", {
    Results: [{
      Target: "supabase/functions/student-affairs/deno.json",
      Type: "deno",
      Vulnerabilities: [{
        VulnerabilityID: "CVE-2026-12345",
        PkgName: "example-package",
        InstalledVersion: "1.0.0",
        FixedVersion: "1.0.1",
        Severity: "HIGH",
        Title: "SENSITIVE-VULN-TITLE-MUST-NOT-PRINT",
        Description: "SENSITIVE-DESCRIPTION-MUST-NOT-PRINT",
      }],
      Misconfigurations: [{
        ID: "AVD-DS-0001",
        Type: "Kubernetes Security Check",
        Title: "SENSITIVE-MISCONFIG-TITLE-MUST-NOT-PRINT",
        Message: "SENSITIVE-MISCONFIG-MESSAGE-MUST-NOT-PRINT",
        Severity: "CRITICAL",
        PrimaryURL: "https://avd.aquasec.com/misconfig/AVD-DS-0001",
        CauseMetadata: { Code: { Lines: [{ Content: "SENSITIVE-CODE-MUST-NOT-PRINT" }] } },
      }],
    }],
  }, 1);
  assert.match(output, /CVE-2026-12345/);
  assert.match(output, /AVD-DS-0001/);
  assert.match(output, /"severity": "HIGH"/);
  assert.match(output, /"severity": "CRITICAL"/);
  assert.doesNotMatch(output, /SENSITIVE-VULN-TITLE-MUST-NOT-PRINT|SENSITIVE-DESCRIPTION-MUST-NOT-PRINT|SENSITIVE-MISCONFIG-TITLE-MUST-NOT-PRINT|SENSITIVE-MISCONFIG-MESSAGE-MUST-NOT-PRINT|SENSITIVE-CODE-MUST-NOT-PRINT/);
});


test("Semgrep warning-only findings do not block the workflow", async () => {
  const output = await runSummarizer("../scripts/summarize-semgrep-report.mjs", {
    results: [{
      check_id: "javascript.lang.security.audit.example-warning",
      path: "index.html",
      start: { line: 12, col: 1 },
      extra: { severity: "WARNING", message: "NON-BLOCKING-WARNING" },
    }],
  });
  assert.match(output, /"blocking_findings": 0/);
  assert.match(output, /"WARNING": 1/);
});

test("Trivy medium-only findings do not block the workflow", async () => {
  const output = await runSummarizer("../scripts/summarize-trivy-report.mjs", {
    Results: [{
      Target: "supabase/functions/student-affairs/deno.json",
      Type: "deno",
      Vulnerabilities: [{
        VulnerabilityID: "CVE-2026-00001",
        PkgName: "example-package",
        InstalledVersion: "1.0.0",
        FixedVersion: "1.0.1",
        Severity: "MEDIUM",
      }],
    }],
  });
  assert.match(output, /"blocking_findings": 0/);
  assert.match(output, /"MEDIUM": 1/);
});
