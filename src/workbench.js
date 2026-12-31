/* Pure summaries behind the 今日工作台 and 段考專區 screens.
   Everything here only reads data the app already loads (classes,
   attendance, fees, calendar events, exam ranges) — no new storage. */

import { eventDates } from "./calendar.js";
import { normalizeAttendanceStatus } from "./attendance.js";
import { examRangeKey, examTermLabel, examTermOf } from "./examRange.js";
import { addDays, daysBetween, getSessionInfo } from "./schedule.js";
import { isStudentStoppedOnDate, membershipAtDate, studentDisplay } from "./students.js";

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
export const chargeAmount = (c) => num(c.tuition) + num(c.materials) - num(c.discount);

/** Students expected on the attendance list that day. */
export function expectedStudents(cls, dateStr, attendanceData) {
  return (cls.students || []).filter((s) => {
    const m = membershipAtDate(s, dateStr, attendanceData);
    return m === "trial" || m === "active";
  });
}

/**
 * Attendance completeness for one class on one date.
 * A whole-day 延課／假期 counts as done; otherwise every expected
 * student needs a status.
 */
export function attendanceProgress(cls, dateStr, attendanceData) {
  const day = (attendanceData || {})[dateStr] || {};
  const records = day.records || {};
  const expected = expectedStudents(cls, dateStr, attendanceData);
  const marked = expected.filter((s) => {
    const v = records[s.id];
    return v !== undefined && v !== "" && !(Array.isArray(v) && v.length === 0);
  }).length;
  const wholeDay = expected.length > 0 && expected.every((s) =>
    normalizeAttendanceStatus(records[s.id]).some((x) => x === "延課" || x === "假期"));
  return {
    expected: expected.length,
    marked,
    done: wholeDay || (expected.length > 0 && marked >= expected.length),
    started: marked > 0 || Boolean(day.content),
  };
}

/** Classes meeting on `dateStr`, earliest first, with 點名 progress. */
export function sessionsOn(classes, dateStr, attendanceMap) {
  return classes
    .map((cls) => ({ cls, session: getSessionInfo(cls, dateStr) }))
    .filter(({ cls, session }) => session.scheduled || attendanceProgress(cls, dateStr, attendanceMap[cls.id]).started)
    .map(({ cls, session }) => ({
      cls,
      time: session.time,
      startTime: session.startTime,
      progress: attendanceProgress(cls, dateStr, attendanceMap[cls.id]),
    }))
    .sort((a, b) => (a.startTime || "99:99").localeCompare(b.startTime || "99:99") || a.cls.name.localeCompare(b.cls.name, "zh-Hant"));
}

/**
 * Scheduled sessions in the past `lookbackDays` days (not counting
 * today) with nobody marked. National holidays are skipped: no class
 * was expected even if the weekly rule says otherwise.
 */
export function unmarkedSessions(classes, attendanceMap, events, today, lookbackDays = 7) {
  const holidays = new Set(
    (events || []).filter((e) => e.type === "nationalHoliday").flatMap((e) => eventDates(e))
  );
  const rows = [];
  for (let back = 1; back <= lookbackDays; back += 1) {
    const date = addDays(today, -back);
    if (holidays.has(date)) continue;
    for (const cls of classes) {
      if (!getSessionInfo(cls, date).scheduled) continue;
      const progress = attendanceProgress(cls, date, attendanceMap[cls.id]);
      if (progress.expected > 0 && !progress.done) rows.push({ cls, date, progress });
    }
  }
  return rows.sort((a, b) => b.date.localeCompare(a.date) || a.cls.name.localeCompare(b.cls.name, "zh-Hant"));
}

/** Absences (請假／曠課) in [from, to] whose day has no video link yet. */
export function missingVideoRows(classes, attendanceMap, from, to) {
  const rows = [];
  for (const cls of classes) {
    const data = attendanceMap[cls.id] || {};
    for (const [date, day] of Object.entries(data)) {
      if (date < from || date > to || day?.videoUrl) continue;
      const absent = Object.entries(day?.records || {})
        .filter(([, v]) => normalizeAttendanceStatus(v).some((x) => x === "請假" || x === "曠課"))
        .map(([studentId]) => (cls.students || []).find((s) => s.id === studentId)?.name || studentId);
      if (absent.length) rows.push({ cls, date, absent });
    }
  }
  return rows.sort((a, b) => b.date.localeCompare(a.date) || a.cls.name.localeCompare(b.cls.name, "zh-Hant"));
}

/** Overdue unpaid charges grouped by class, then student. */
export function overdueFeeRows(classes, feeMap, today) {
  const rows = [];
  for (const cls of classes) {
    if (!cls.hasFee) continue;
    const charges = (feeMap[cls.id]?.charges || []).filter((c) => !c.paid && c.periodEnd && c.periodEnd < today);
    if (!charges.length) continue;
    const byStudent = new Map();
    for (const c of charges) {
      const name = (cls.students || []).find((s) => s.id === c.studentId)?.name || c.studentId;
      const row = byStudent.get(c.studentId) || { studentId: c.studentId, name, amount: 0, count: 0 };
      row.amount += chargeAmount(c);
      row.count += 1;
      byStudent.set(c.studentId, row);
    }
    const students = [...byStudent.values()].sort((a, b) => b.amount - a.amount);
    rows.push({ cls, students, total: students.reduce((sum, s) => sum + s.amount, 0) });
  }
  return rows.sort((a, b) => b.total - a.total);
}

/** School exams and major exams starting within `withinDays` days. */
export function upcomingExams(events, today, withinDays = 14) {
  return (events || [])
    .filter((e) => e.type === "schoolExam" || e.type === "majorExam")
    .map((event) => {
      const dates = eventDates(event);
      const upcoming = dates.filter((d) => d >= today);
      return { event, dates, first: upcoming[0] || "", daysUntil: upcoming.length ? daysBetween(today, upcoming[0]) : Infinity };
    })
    .filter((row) => row.first && row.daysUntil <= withinDays)
    .sort((a, b) => a.first.localeCompare(b.first) || a.event.title.localeCompare(b.event.title, "zh-Hant"));
}

/**
 * 段考專區 rows for one term: one row per school that students attend,
 * with its exam dates from the calendar and every grade/subject range
 * the teacher still has to ask about.
 */
export function examZoneRows({ classes, events, entries, term, today, studentIndex }) {
  const combos = new Map(); // school -> Map<key, {grade, subject, classNames}>
  for (const cls of classes) {
    const subjects = (cls.subjects || []).length ? cls.subjects : [cls.subject || ""];
    for (const student of cls.students || []) {
      // Only students still in class today: a student who quit （停班） or
      // has not joined yet must not keep their school/grade on the list.
      if (isStudentStoppedOnDate(student, today)) continue;
      if (student.joinDate && student.joinDate > today) continue;
      const display = studentDisplay(student, studentIndex, cls);
      const school = (display.school || "").trim();
      if (!school) continue;
      const grade = (display.grade || cls.grade || "").trim();
      if (!combos.has(school)) combos.set(school, new Map());
      for (const subject of subjects) {
        const key = `${grade}|${subject}`;
        const combo = combos.get(school).get(key) || { grade, subject, classNames: [] };
        if (!combo.classNames.includes(cls.name)) combo.classNames.push(cls.name);
        combos.get(school).set(key, combo);
      }
    }
  }
  const examEvents = (events || []).filter((e) => e.type === "schoolExam");
  const rows = [...combos.entries()].map(([school, comboMap]) => {
    const dates = [...new Set(examEvents
      .filter((e) => (!e.schools?.length || e.schools.includes(school)))
      .flatMap((e) => eventDates(e))
      .filter((d) => examTermOf(d) === term))].sort();
    const ranges = [...comboMap.values()]
      .sort((a, b) => a.grade.localeCompare(b.grade, "zh-Hant") || a.subject.localeCompare(b.subject, "zh-Hant"))
      .map((combo) => {
        const key = examRangeKey({ term, grade: combo.grade, school, subject: combo.subject });
        return { ...combo, key, text: entries?.[key]?.text || "" };
      });
    const first = dates.find((d) => d >= today) || "";
    return {
      school,
      dates,
      first,
      daysUntil: first ? daysBetween(today, first) : null,
      ranges,
      filled: ranges.filter((r) => r.text).length,
      missing: ranges.filter((r) => !r.text).length,
    };
  });
  return rows.sort((a, b) => {
    if (a.first && b.first) return a.first.localeCompare(b.first);
    if (a.first) return -1;
    if (b.first) return 1;
    return a.school.localeCompare(b.school, "zh-Hant");
  });
}

/** Plain-text 段考 summary the teacher can paste into LINE or notes. */
export function buildExamSummaryText(rows, term, formatDate) {
  const lines = [`【${examTermLabel(term)}】`];
  for (const row of rows) {
    const when = row.dates.length ? row.dates.map(formatDate).join("、") : "日期未公告";
    lines.push(`${row.school}：${when}`);
    for (const r of row.ranges) {
      lines.push(`　${[r.grade, r.subject].filter(Boolean).join(" ")}：${r.text || "（還沒問到）"}`);
    }
  }
  return lines.join("\n");
}

/**
 * Build per-class attendance maps from the raw student-first rows,
 * keeping only dates >= `since`. The dashboard never needs older
 * history, and assembling every class's full history on landing was
 * what made the first screen slow.
 */
export function recentAttendanceByClass(classes, attendanceRows, journalRows, since) {
  const known = new Set(classes.map((c) => c.id));
  const map = {};
  const dayOf = (classId, date) => {
    if (!map[classId]) map[classId] = {};
    if (!map[classId][date]) map[classId][date] = { note: "", content: "", videoUrl: "", records: {} };
    return map[classId][date];
  };
  for (const row of Object.values(journalRows || {})) {
    if (!row || !known.has(row.classId) || !row.date || row.date < since) continue;
    const day = dayOf(row.classId, row.date);
    day.note = row.note || ""; day.content = row.content || ""; day.videoUrl = row.videoUrl || "";
  }
  for (const row of Object.values(attendanceRows || {})) {
    if (!row || !known.has(row.classId) || !row.date || row.date < since) continue;
    dayOf(row.classId, row.date).records[row.studentId] = row.status;
  }
  return map;
}

/** Group raw fee rows into the per-class { charges } shape. */
export function feesByClass(classes, feeRows) {
  const known = new Set(classes.map((c) => c.id));
  const map = {};
  for (const row of Object.values(feeRows || {})) {
    if (!row || !known.has(row.classId)) continue;
    if (!map[row.classId]) map[row.classId] = { charges: [] };
    map[row.classId].charges.push(row);
  }
  return map;
}
