/* Shared schedule logic: which classes meet on which dates.
   The calendar, attendance tab, dashboard and exam zone must all answer
   "does this class have a session on this date" the same way, so the
   rules live here instead of inside one screen. */

import { fmtTimeRange } from "./dateFormat.js";
import { isStudentStoppedOnDate } from "./students.js";

export function toDateStr(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
export function fromDateStr(s) {
  const [y, m, d] = String(s).split("-").map(Number);
  return new Date(y, m - 1, d);
}
export function addDays(dateStr, n) {
  const d = fromDateStr(dateStr);
  d.setDate(d.getDate() + n);
  return toDateStr(d);
}
export function todayStr() { return toDateStr(new Date()); }
export function weekdayOf(dateStr) { return fromDateStr(dateStr).getDay(); }

/** Whole days from `from` to `to` (negative when `to` is in the past). */
export function daysBetween(from, to) {
  return Math.round((fromDateStr(to) - fromDateStr(from)) / 86400000);
}

export function getSessionInfo(cls, dateStr) {
  const overrides = cls.overrides || [];
  const ov = overrides.find((o) => o.date === dateStr);
  if (ov) {
    if (ov.action === "add") return { scheduled: true, startTime: ov.time || "", endTime: ov.endTime || "", time: fmtTimeRange(ov.time, ov.endTime) };
    return { scheduled: false, startTime: "", endTime: "", time: "" };
  }
  const wd = weekdayOf(dateStr);
  for (const rule of cls.scheduleRules || []) {
    if (rule.effectiveFrom && dateStr < rule.effectiveFrom) continue;
    if (rule.effectiveTo && dateStr > rule.effectiveTo) continue;
    if (Number(rule.dayOfWeek) !== wd) continue;
    if (Number(rule.interval) === 2) {
      const anchor = rule.anchorDate || rule.effectiveFrom;
      if (!anchor) continue;
      const diffDays = Math.round((fromDateStr(dateStr) - fromDateStr(anchor)) / 86400000);
      if (diffDays % 14 !== 0) continue;
      return { scheduled: true, startTime: rule.startTime || "", endTime: rule.endTime || "", time: fmtTimeRange(rule.startTime, rule.endTime) };
    }
    return { scheduled: true, startTime: rule.startTime || "", endTime: rule.endTime || "", time: fmtTimeRange(rule.startTime, rule.endTime) };
  }
  return { scheduled: false, startTime: "", endTime: "", time: "" };
}

export function isClassDay(cls, dateStr) { return getSessionInfo(cls, dateStr).scheduled; }

/** Does this attendance blob have anything recorded for dateStr? */
export function hasSessionRecord(attendanceData, dateStr) {
  const day = attendanceData && attendanceData[dateStr];
  return !!(day && (Object.keys(day.records || {}).length > 0 || day.content));
}

/* THE single source of truth for "did/does this class have a session
   on this date": true if it matches the current schedule rules, OR if
   there's already attendance recorded for it. Every place that needs
   to answer that question must call this rather than checking
   isClassDay directly, so a later schedule-rule edit can never hide
   older real history again. */
export function isSessionDay(cls, dateStr, attendanceData) {
  return isClassDay(cls, dateStr) || hasSessionRecord(attendanceData, dateStr);
}

/** Students currently enrolled (試聽生 + 班內生), excluding anyone 停班. */
export function activeStudentCount(cls, dateStr = todayStr()) {
  return (cls.students || []).filter((s) => !isStudentStoppedOnDate(s, dateStr)).length;
}
