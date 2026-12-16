// =========================================================================
// MODULE 9: Exam Control Date & Time Utilities
// =========================================================================
'use strict';

function commandTimelineDateKey(value) {
  const parts = String(value || '').replace(/-/g, '/').split('/');
  if (parts.length !== 3) return '';
  return String(parts[0]).padStart(4, '0') + '/' +
    String(parts[1]).padStart(2, '0') + '/' +
    String(parts[2]).padStart(2, '0');
}

function dayKey(value) {
  return commandTimelineDateKey(value);
}

function commandTimelineTodayKey() {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: 'Asia/Muscat',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return values.year + '/' + values.month + '/' + values.day;
}

function commandTimelineDateLabel(value) {
  const parts = commandTimelineDateKey(value).split('/');
  if (parts.length !== 3 || parts.some(part => !part)) return String(value || '');
  const date = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]), 12));
  return new Intl.DateTimeFormat('ar-OM', {
    timeZone: 'Asia/Muscat',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  }).format(date);
}

function commandTimelineTimeMinutes(value) {
  const parts = String(value || '').split(':');
  if (parts.length < 2) return NaN;
  const hour = Number(parts[0]), minute = Number(parts[1]);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return NaN;
  return hour * 60 + minute;
}
function scheduleDateDay(dateValue) {
  const parts = String(dateValue || '').split('/');
  if (parts.length !== 3) return '';
  const date = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]), 12);
  return new Intl.DateTimeFormat('ar-OM', { weekday: 'long' }).format(date);
}

function scheduleTimeMinutes(value) {
  const match = /^(\d{2}):(\d{2})$/.exec(String(value || ''));
  return match ? Number(match[1]) * 60 + Number(match[2]) : NaN;
}
function omanDateInputValue(offsetDays = 0) {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: 'Asia/Muscat', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  const date = new Date(Date.UTC(Number(values.year), Number(values.month) - 1, Number(values.day) + Number(offsetDays || 0), 12));
  return date.getUTCFullYear() + '-' + String(date.getUTCMonth() + 1).padStart(2, '0') + '-' + String(date.getUTCDate()).padStart(2, '0');
}

function dateInputToKey(value) {
  return String(value || '').slice(0, 10).replace(/-/g, '/');
}

function formatExamCloudLastSync(value) {
  const timestamp = Date.parse(value || "");
  if (!Number.isFinite(timestamp)) return "لم تتم مزامنة سابقة";
  try {
    return "آخر مزامنة: " + new Intl.DateTimeFormat("ar-OM", {
      timeZone: "Asia/Muscat",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit"
    }).format(new Date(timestamp));
  } catch (error) {
    return "آخر مزامنة: " + new Date(timestamp).toLocaleString();
  }
}
