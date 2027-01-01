import { readFile } from "node:fs/promises";

const path = process.argv[2];
if (!path) throw new Error("Usage: node scripts/summarize-semgrep-report.mjs <report.json>");

const report = JSON.parse(await readFile(path, "utf8"));
const results = Array.isArray(report.results) ? report.results : [];
const counts = Object.create(null);
const findings = results.map((result) => {
  const severity = String(result.extra?.severity || "UNKNOWN").toUpperCase();
  counts[severity] = (counts[severity] || 0) + 1;
  return {
    rule_id: String(result.check_id || "unknown"),
    path: String(result.path || "unknown"),
    line: Number.isInteger(result.start?.line) ? result.start.line : null,
    severity,
    confidence: String(result.extra?.metadata?.confidence || "unknown"),
  };
});
console.log(JSON.stringify({
  scanner: "Semgrep CE",
  total_findings: findings.length,
  blocking_findings: findings.filter(finding => finding.severity === "ERROR").length,
  counts_by_severity: counts,
  findings,
}, null, 2));

const blockingFindings = findings.filter(finding => finding.severity === "ERROR");
if (blockingFindings.length > 0) {
  console.error(`Semgrep blocking findings: ${blockingFindings.length} (severity ERROR).`);
  process.exitCode = 1;
}
