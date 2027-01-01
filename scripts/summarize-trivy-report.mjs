import { readFile } from "node:fs/promises";

const path = process.argv[2];
if (!path) throw new Error("Usage: node scripts/summarize-trivy-report.mjs <report.json>");

const report = JSON.parse(await readFile(path, "utf8"));
const results = Array.isArray(report.Results) ? report.Results : [];
const findings = [];
for (const item of results) {
  for (const vulnerability of (item.Vulnerabilities || [])) {
    findings.push({
      kind: "vulnerability",
      target: String(item.Target || "unknown"),
      type: String(item.Type || "unknown"),
      id: String(vulnerability.VulnerabilityID || "unknown"),
      package: String(vulnerability.PkgName || "unknown"),
      installed: String(vulnerability.InstalledVersion || "unknown"),
      fixed: String(vulnerability.FixedVersion || ""),
      severity: String(vulnerability.Severity || "UNKNOWN").toUpperCase(),
    });
  }
  for (const misconfiguration of (item.Misconfigurations || [])) {
    findings.push({
      kind: "misconfiguration",
      target: String(item.Target || "unknown"),
      type: String(misconfiguration.Type || item.Type || "unknown"),
      id: String(misconfiguration.ID || misconfiguration.AVDID || "unknown"),
      severity: String(misconfiguration.Severity || "UNKNOWN").toUpperCase(),
      primary_url: String(misconfiguration.PrimaryURL || ""),
    });
  }
}
const counts = Object.create(null);
for (const finding of findings) counts[finding.severity] = (counts[finding.severity] || 0) + 1;
console.log(JSON.stringify({
  scanner: "Trivy",
  total_findings: findings.length,
  blocking_findings: findings.filter(finding => ["HIGH", "CRITICAL"].includes(finding.severity)).length,
  counts_by_severity: counts,
  findings,
}, null, 2));

const blockingFindings = findings.filter(finding => ["HIGH", "CRITICAL"].includes(finding.severity));
if (blockingFindings.length > 0) {
  console.error(`Trivy blocking findings: ${blockingFindings.length} (severity HIGH or CRITICAL).`);
  process.exitCode = 1;
}
