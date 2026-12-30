// A missing JSON value must never become a recorded zero via Number(null/""/false).
export function strictComponentScore(value: unknown, maximum: number): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= maximum ? value : null;
}
