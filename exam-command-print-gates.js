/* Read-only print-approval gate calculation.
 * Receives a report-scoped state snapshot and never mutates it.
 */
function getPrintGateResults() {
  // Printing is intentionally unconditional. Operational readiness, reserve
  // coverage, cloud sync, release planning and committee validation must not
  // prevent the administrator from opening or printing any report.
  return [];
}
