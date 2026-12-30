/* Pure helpers for 段考範圍. One entry per 學期段考 + 年級 + 學校 + 科目,
   so classes of the same grade and subject share what was asked. */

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
