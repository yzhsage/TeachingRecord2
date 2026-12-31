/* Pure helpers for 段考範圍. One entry per 學期段考 + 年級 + 學校 + 科目,
   so classes of the same grade and subject share what was asked.
   Senior-high 數學 splits into 數學A / 數學B tracks with different
   ranges, so those are separate subjects here. */

import { isStudentStoppedOnDate, studentDisplay } from "./students.js";

const NTH = ["一", "二", "三"];

/** "2026-12-30" -> "115-1-3" (115 學年上學期第三次). Only a first guess: the screen lets the teacher switch. */
export function examTermOf(dateStr) {
  const [y, m, d] = String(dateStr).split("-").map(Number);
  const upper = m >= 8 || m === 1;
  const year = y - 1911 - (m >= 8 ? 0 : 1);
  let nth;
  if (upper) nth = m >= 8 && m <= 10 ? 1 : m === 11 || (m === 12 && d <= 7) ? 2 : 3;
  else nth = m <= 3 || (m === 4 && d <= 7) ? 1 : m <= 5 ? 2 : 3;
  return `${year}-${upper ? 1 : 2}-${nth}`;
}

export function examTermLabel(term) {
  const [year, half, nth] = term.split("-").map(Number);
  return `${year}${half === 1 ? "上" : "下"} 第${NTH[nth - 1]}次段考`;
}

export function nextExamTerm(term) {
  let [year, half, nth] = term.split("-").map(Number);
  nth += 1;
  if (nth > 3) { nth = 1; half += 1; }
  if (half > 2) { half = 1; year += 1; }
  return `${year}-${half}-${nth}`;
}

/** Firebase keys cannot hold . # $ [ ] / ; Chinese text is kept as is. */
export function examRangeKey({ term, grade, school, subject }) {
  return [term, grade, school, subject]
    .map((part) => String(part || "-").replace(/[%.#$[\]/|]/g, (ch) => `%${ch.charCodeAt(0).toString(16)}`))
    .join("|");
}

/**
 * The range subject for one student: senior-high 數學 becomes 數學A or
 * 數學B when the student's group （數A/數B) says so, or when the class
 * itself is a single-track class （班名或科目寫數A/數B）. Junior-high
 * 數A/數B groups are just class groups sharing one range, so they stay
 * plain 數學.
 */
export function trackSubject(subject, grade, group, classHint = "") {
  const sub = String(subject || "").trim();
  if (!/^高/.test(String(grade || ""))) return sub;
  if (/^數學[AB]$/.test(sub)) return sub;
  if (!/數學|數A|數B/.test(sub)) return sub;
  const fromGroup = String(group || "").match(/(?:數學|數)\s*([AB])/);
  if (fromGroup) return `數學${fromGroup[1]}`;
  const hint = String(classHint || "");
  const hasA = /(?:數學|數)\s*A/.test(hint);
  const hasB = /(?:數學|數)\s*B/.test(hint);
  if (hasA !== hasB) return `數學${hasA ? "A" : "B"}`;
  return sub;
}

/**
 * Every (school, grade, subject) range a class needs, from the students
 * still in class on `today`. Shared by the attendance-page panel and the
 * 段考專區 so both always ask for exactly the same ranges.
 */
export function examRangeCombosForClass(cls, { studentIndex, today } = {}) {
  const subjects = (cls.subjects || []).length ? cls.subjects : [cls.subject || ""];
  const classHint = `${cls.subject || ""} ${cls.name || ""}`;
  const combos = new Map();
  for (const student of cls.students || []) {
    if (today && isStudentStoppedOnDate(student, today)) continue;
    if (today && student.joinDate && student.joinDate > today) continue;
    const display = studentDisplay(student, studentIndex, cls);
    const school = String(display.school || "").trim();
    if (!school) continue;
    const grade = String(display.grade || cls.grade || "").trim();
    for (const subject of subjects) {
      const tracked = trackSubject(subject, grade, display.group, classHint);
      const key = `${school}|${grade}|${tracked}`;
      if (!combos.has(key)) combos.set(key, { school, grade, subject: tracked });
    }
  }
  return [...combos.values()].sort((a, b) =>
    a.school.localeCompare(b.school, "zh-Hant") ||
    a.grade.localeCompare(b.grade, "zh-Hant") ||
    a.subject.localeCompare(b.subject, "zh-Hant"));
}

/**
 * Text for one range, falling back to entries saved under older keys:
 * before the 數學A/數學B split both tracks shared subject "數學", and
 * older panels keyed by class grade instead of the student's grade.
 * The old entry stays untouched; editing the field saves under the
 * current key, which then takes over.
 */
export function rangeTextFor(entries, { term, grade, school, subject }) {
  const exact = entries?.[examRangeKey({ term, grade, school, subject })]?.text;
  if (exact) return exact;
  const subjects = [subject];
  if (/^數學[AB]$/.test(subject || "")) subjects.push("數學", `數${subject.slice(-1)}`);
  for (const sub of subjects) {
    const text = entries?.[examRangeKey({ term, grade, school, subject: sub })]?.text;
    if (text) return text;
  }
  const legacy = Object.values(entries || {}).find((item) =>
    item && item.term === term && item.school === school && subjects.includes(item.subject) && item.text);
  return legacy?.text || "";
}
