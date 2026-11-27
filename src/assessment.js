export const SCORE_BANDS = [
  { key: "excellent", label: "90–100", min: 90, max: 100, color: "#3F7D5C" },
  { key: "good", label: "80–89", min: 80, max: 90, color: "#4C6C99" },
  { key: "fair", label: "70–79", min: 70, max: 80, color: "#B8863B" },
  { key: "pass", label: "60–69", min: 60, max: 70, color: "#8C6D3F" },
  { key: "below", label: "未達 60", min: -Infinity, max: 60, color: "#B23A34" },
];

export function numericScore(value) {
  if (value === undefined || value === null || String(value).trim() === "") return null;
  const number = Number(String(value).trim());
  return Number.isFinite(number) ? number : null;
}

export function scoreBand(value) {
  const score = numericScore(value);
  if (score === null) return null;
  return SCORE_BANDS.find((band) => score >= band.min && score <= band.max) || (score > 100 ? SCORE_BANDS[0] : SCORE_BANDS[SCORE_BANDS.length - 1]);
}

export function scorePercent(value) {
  const score = numericScore(value);
  if (score === null) return 0;
  return Math.max(0, Math.min(100, score));
}

export function scoreDelta(values) {
  const scores = values.map(numericScore).filter((value) => value !== null);
  if (scores.length < 2) return { first: scores[0] ?? null, latest: scores.at(-1) ?? null, delta: null };
  return { first: scores[0], latest: scores.at(-1), delta: scores.at(-1) - scores[0] };
}

export function buildScoreDistribution(values) {
  const scores = values.map(numericScore).filter((value) => value !== null);
  const total = scores.length;
  return SCORE_BANDS.map((band) => {
    const count = scores.filter((score) => score >= band.min && (band.max === 100 ? score <= band.max : score < band.max)).length;
    return { ...band, count, percent: total ? Math.round((count / total) * 1000) / 10 : 0 };
  });
}

export function median(values) {
  const scores = values.map(numericScore).filter((value) => value !== null).sort((a, b) => a - b);
  if (!scores.length) return null;
  const middle = Math.floor(scores.length / 2);
  return scores.length % 2 ? scores[middle] : (scores[middle - 1] + scores[middle]) / 2;
}

/**
 * Return whether a student should be counted as enrolled on an assessment date.
 * joinDate is inclusive and endDate is the first date the student no longer attends;
 * legacy stopped/active flags without an endDate remain stopped for all dates.
 */
import { isStudentStoppedOnDate } from "./students.js";

export function isStudentEnrolledOnDate(student, dateStr) {
  if (!student || !dateStr) return true;
  if (student.joinDate && dateStr < student.joinDate) return false;
  return !isStudentStoppedOnDate(student, dateStr);
}

export function studentsEnrolledOnDate(students, dateStr) {
  return (students || []).filter((student) => isStudentEnrolledOnDate(student, dateStr));
}

export function assessmentCapacity(columns) {
  return (columns || []).reduce((total, column) => {
    const count = Number(column?.enrolledCount);
    return total + (Number.isFinite(count) && count >= 0 ? count : 0);
  }, 0);
}

export function updateAssessmentColumn(column, { name, segment, subject } = {}) {
  if (!column || !String(name || "").trim()) return column;
  const next = { ...column, name: String(name).trim() };
  if (segment !== undefined) next.segment = String(segment).trim();
  if (subject !== undefined) {
    // "" means 未指定: drop the key instead of storing an empty tag
    if (String(subject).trim()) next.subject = String(subject).trim();
    else delete next.subject;
  }
  return next;
}

/** Subject tabs of a class's 平時考 / 段考 table: the class's own subjects in the
    teacher's order, then any other subject name found on an exam, then "" (shown as
    未分科) when some exam has no subject. Scores of different subjects are never
    mixed: the table, averages, distribution and trend all belong to ONE tab. */
export function assessmentSubjectTabs(columns, classSubjects = []) {
  const own = [...new Set((Array.isArray(classSubjects) ? classSubjects : []).filter(Boolean))];
  const list = Array.isArray(columns) ? columns : [];
  const extra = [...new Set(list.map((column) => column?.subject).filter((subject) => subject && !own.includes(subject)))];
  const hasUntagged = list.some((column) => !column?.subject);
  return [...own, ...extra, ...(hasUntagged ? [""] : [])];
}

/** The tab to show: the one asked for if it still exists, otherwise the first tab that has exams. */
export function activeSubjectTab(tabs, columns, requested) {
  if (tabs.includes(requested)) return requested;
  const list = Array.isArray(columns) ? columns : [];
  const withExams = tabs.find((tab) => list.some((column) => (column?.subject || "") === tab));
  return withExams ?? tabs[0] ?? "";
}

/** The exams that belong to one subject tab ("" = no subject). */
export const columnsOfSubject = (columns, subject) => (Array.isArray(columns) ? columns : []).filter((column) => (column?.subject || "") === subject);

/* ---------- order of the exams in a table ---------------------------------
   An exam column has no position of its own, and a 段考 has no date. The order
   used to be "whatever order the database returned the columns in", which is
   the alphabetical order of their ids. Columns made by older versions of the
   app can have ids that do not sort by creation time, so a newer 段考 could
   appear in front of an older one after a reload.

   The order is now decided by the exam itself:
     1. its date, or when it was created (for exams without a date)
     2. the exact creation time
     3. the numbers in its name, read as numbers: 一段 before 二段, 第3次 before 第10次
   Exams whose creation time is unknown (older data) count as the oldest. */

/** App-made ids are Date.now().toString(36) + a few random characters. */
export function idCreatedAt(id) {
  const match = /^([0-9a-z]{8})[0-9a-z]{5,6}$/.exec(String(id || ""));
  if (!match) return null;
  const ms = parseInt(match[1], 36);
  // an id cannot be newer than "now": that also rejects random-looking ids that only happen to decode to a time
  return ms > Date.UTC(2015, 0, 1) && ms < Date.now() + 2 * 86400000 ? ms : null;
}

/** When the exam was created, in ms: the saved createdAt, else read from the id, else null. */
export function columnCreatedAt(column) {
  const saved = Number(column?.createdAt);
  if (Number.isFinite(saved) && saved > 0) return saved;
  return idCreatedAt(column?.id);
}

/** Taiwan calendar date (UTC+8) of a time in ms, "YYYY-MM-DD". */
export function dateOfMs(ms) {
  return new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

/** The date an exam sorts by: its own date, else the day it was created, else "" (unknown = oldest). */
export function columnSortDate(column) {
  if (column?.date) return String(column.date);
  const created = columnCreatedAt(column);
  return created === null ? "" : dateOfMs(created);
}

const CHINESE_DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
function chineseNumber(token) {
  if (!token.includes("十")) return Number([...token].map((ch) => CHINESE_DIGITS[ch]).join(""));
  let total = 0;
  let current = 0;
  for (const ch of token) {
    if (ch === "十") { total += (current || 1) * 10; current = 0; } else current = CHINESE_DIGITS[ch];
  }
  return total + current;
}
function nameTokens(name) {
  const tokens = [];
  for (const match of String(name ?? "").matchAll(/(\d+)|([零〇一二兩三四五六七八九十]+)|([^\d零〇一二兩三四五六七八九十]+)/g)) {
    tokens.push(match[1] !== undefined ? Number(match[1]) : match[2] !== undefined ? chineseNumber(match[2]) : match[3]);
  }
  return tokens;
}

/** Compares exam names so that the numbers in them count as numbers
    (高二上一段 < 高二上二段, 第三次 < 第十次, 高一 < 高二, 上 < 下). */
export function naturalNameCompare(a, b) {
  const left = nameTokens(a);
  const right = nameTokens(b);
  for (let i = 0; i < Math.min(left.length, right.length); i += 1) {
    const x = left[i];
    const y = right[i];
    if (typeof x === "number" && typeof y === "number") { if (x !== y) return x < y ? -1 : 1; }
    else if (typeof x === "number") return -1;
    else if (typeof y === "number") return 1;
    else if (x !== y) return x < y ? -1 : 1;
  }
  return left.length - right.length;
}

/** Sort function for exam columns (and for the same exam rows on a student card). */
export function compareAssessmentColumns(a, b) {
  const byDate = columnSortDate(a).localeCompare(columnSortDate(b));
  if (byDate) return byDate;
  const x = columnCreatedAt(a) ?? -Infinity;
  const y = columnCreatedAt(b) ?? -Infinity;
  if (x !== y) return x < y ? -1 : 1;
  return naturalNameCompare(a?.name, b?.name);
}

/** Who counted as a student of the class when an exam was held.
    An exam is placed in time by its own date or, for a 段考 (no date), by the day
    it was created. Students who joined later, or had already stopped, are left out.
    When neither is known (older data) everyone on the list is counted and
    `known` is false, so the screen can say "名單" instead of "當時". */
export function enrolledForColumn(students, column) {
  const when = columnSortDate(column);
  return { when, known: Boolean(when), students: studentsEnrolledOnDate(students, when) };
}
