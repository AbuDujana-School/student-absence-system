import { readFile } from "node:fs/promises";

const reportPath = process.argv[2];
if (!reportPath) {
  throw new Error("Usage: node scripts/summarize-gitleaks-report.mjs <redacted-report.json>");
}

const raw = await readFile(reportPath, "utf8");
const report = JSON.parse(raw);
if (!Array.isArray(report)) {
  throw new Error("Unexpected Gitleaks JSON report shape");
}

const findings = report.map((finding) => ({
  rule: String(finding.RuleID || "unknown"),
  file: String(finding.File || "unknown"),
  commit: String(finding.Commit || "").slice(0, 12),
  start_line: Number.isInteger(finding.StartLine) ? finding.StartLine : null,
  end_line: Number.isInteger(finding.EndLine) ? finding.EndLine : null,
  fingerprint: typeof finding.Fingerprint === "string" ? finding.Fingerprint : null,
}));

const byRule = Object.create(null);
for (const finding of findings) {
  byRule[finding.rule] = (byRule[finding.rule] || 0) + 1;
}

console.log(JSON.stringify({
  total_findings: findings.length,
  counts_by_rule: byRule,
  findings,
}, null, 2));
