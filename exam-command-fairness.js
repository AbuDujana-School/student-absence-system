// =========================================================================
// MODULE 5A: Pure Fairness Metrics
// =========================================================================
'use strict';

function computeFairnessMetrics(stats, committees, validation) {
  if (!stats || stats.length === 0 || !committees || committees.length === 0) {
    return {
      hoursPct: 0, daysPct: 0, afternoonPct: 0, safetyPct: 0,
      hoursVariance: 0, daysVariance: 0, afternoonVariance: 0
    };
  }
  // Population variance measures the squared dispersion across the full retained
  // teacher roster. It is diagnostic only in this pass; allocation scores remain unchanged.
  const populationVariance = values => {
    if (!values.length) return 0;
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    const variance = values.reduce((sum, value) => sum + ((value - mean) ** 2), 0) / values.length;
    return Number(variance.toFixed(4));
  };
  const gcdInteger = (a, b) => {
    let x = Math.abs(Math.round(a)), y = Math.abs(Math.round(b));
    while (y) { const remainder = x % y; x = y; y = remainder; }
    return x;
  };
  const hoursArr = stats.map(t => Number(t.hours) || 0);
  const avgH = hoursArr.reduce((a, b) => a + b, 0) / stats.length || 1;
  const maxDiffH = Math.max(...hoursArr) - Math.min(...hoursArr);
  // Compare hour balance with the smallest mathematically possible spread for
  // the schedule's indivisible hour unit and this retained roster size.
  const hourUnits = committees.map(c => Math.round((Number(c.hours) || 0) * 100)).filter(value => value > 0);
  const hourQuantumUnits = hourUnits.reduce((gcd, value) => gcdInteger(gcd, value), 0) || 50;
  const totalMonitorHourUnits = committees.reduce((sum, committee) =>
    sum + Math.round((Number(committee.hours) || 0) * 100) * getRequiredMonitorCount(committee), 0);
  const idealHoursSpread = totalMonitorHourUnits % (stats.length * hourQuantumUnits) === 0
    ? 0 : hourQuantumUnits / 100;
  const excessHoursSpread = Math.max(0, maxDiffH - idealHoursSpread);
  const hoursPct = Math.max(0, Math.min(100, Math.round(100 - (excessHoursSpread / Math.max(avgH, 1)) * 35)));

  const daysArr = stats.map(t => t.daysSet.size);
  const maxDiffD = Math.max(...daysArr) - Math.min(...daysArr);
  const totalTeacherDays = daysArr.reduce((sum, value) => sum + value, 0);
  const idealDaysSpread = totalTeacherDays % stats.length === 0 ? 0 : 1;
  const excessDaysSpread = Math.max(0, maxDiffD - idealDaysSpread);
  const daysPct = Math.max(0, Math.min(100, Math.round(100 - excessDaysSpread * 14)));

  const aftArr = stats.map(t => t.afternoonCount);
  const maxDiffAft = Math.max(...aftArr) - Math.min(...aftArr);
  const totalAfternoonDuties = aftArr.reduce((sum, value) => sum + value, 0);
  const idealAfternoonSpread = totalAfternoonDuties % stats.length === 0 ? 0 : 1;
  const excessAfternoonSpread = Math.max(0, maxDiffAft - idealAfternoonSpread);
  const afternoonPct = Math.max(0, Math.min(100, Math.round(100 - excessAfternoonSpread * 20)));

  const safetyPct = committees.length === 0 ? 0 : Math.max(0, Math.round(100 - (validation.violations.length / committees.length) * 100));
  const hoursVariance = populationVariance(hoursArr);
  const daysVariance = populationVariance(daysArr);
  const afternoonVariance = populationVariance(aftArr);
  return { hoursPct, daysPct, afternoonPct, safetyPct, hoursVariance, daysVariance, afternoonVariance };
}
