type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as JsonRecord : {};
}

/** Only the General Admin may grant academic entry or the broad school-read scope. */
export function hasAcademicAccessGrant(permissions: unknown): boolean {
  const current = asRecord(permissions);
  const overrides = asRecord(current.additionalAdminOverrides);
  return current.academicPerformance === true ||
    current.academicPerformanceScope === "school_read" ||
    overrides.academicPerformance === true ||
    overrides.academicPerformanceScope === "school_read";
}

/**
 * An additional administrator may continue managing ordinary beneficiary
 * permissions, but the two academic-access keys must be byte-for-byte stable
 * at both the top level and in additional-admin overrides.
 */
export function preservesAcademicAccessGrant(previousValue: unknown, nextValue: unknown): boolean {
  const previous = asRecord(previousValue);
  const next = asRecord(nextValue);
  const previousOverrides = asRecord(previous.additionalAdminOverrides);
  const nextOverrides = asRecord(next.additionalAdminOverrides);
  const keys = ["academicPerformance", "academicPerformanceScope"];
  const unchanged = (before: JsonRecord, after: JsonRecord, key: string): boolean => {
    const hadBefore = Object.prototype.hasOwnProperty.call(before, key);
    const hasAfter = Object.prototype.hasOwnProperty.call(after, key);
    return hadBefore === hasAfter &&
      (!hadBefore || JSON.stringify(before[key]) === JSON.stringify(after[key]));
  };
  return keys.every(key => unchanged(previous, next, key)) &&
    keys.every(key => unchanged(previousOverrides, nextOverrides, key));
}
