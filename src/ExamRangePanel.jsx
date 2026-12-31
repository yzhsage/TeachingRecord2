import React, { useEffect, useRef, useState } from "react";
import { onValue, ref, set } from "firebase/database";
import { db } from "./firebase";
import { eventDates } from "./calendar";
import { fmtDateShort } from "./dateFormat.js";
import { examRangeCombosForClass, examRangeKey, examTermLabel, examTermOf, nextExamTerm, rangeTextFor } from "./examRange.js";

export function RangeField({ label, ariaLabel, saved, disabled, onSave }) {
  const [draft, setDraft] = useState(saved);
  const [state, setState] = useState("");
  const dirty = useRef(false);
  useEffect(() => { if (!dirty.current) setDraft(saved); }, [saved]);

  async function save() {
    if (!dirty.current) return;
    setState("儲存中…");
    try {
      await onSave(draft.trim());
      dirty.current = false;
      setState("✓ 已儲存");
    } catch (error) {
      console.error("exam range save failed", error);
      setState("儲存失敗，點一下欄位再離開可重試");
    }
  }

  return (
    <label className="field">
      <span>{label}{state && <em className="exam-range-state" role="status">{state}</em>}</span>
      <textarea className="journal-textarea" rows={1} maxLength={500} value={draft} disabled={disabled} placeholder="還沒問到" aria-label={ariaLabel}
        onChange={(e) => { dirty.current = true; setState("尚未儲存"); setDraft(e.target.value); }} onBlur={save} />
    </label>
  );
}

export default function ExamRangePanel({ cls, date, events, studentIndex }) {
  const [entries, setEntries] = useState({});
  const [status, setStatus] = useState("loading");
  const [picked, setPicked] = useState("");

  useEffect(() => onValue(ref(db, "examRanges"),
    (snapshot) => { setEntries(snapshot.val() || {}); setStatus("ready"); },
    (error) => { console.error("exam range load failed", error); setStatus("error"); }), []);

  const current = examTermOf(date);
  const term = picked || current;
  const year = current.split("-")[0];
  const thisYear = [1, 2].flatMap((half) => [1, 2, 3].map((nth) => `${year}-${half}-${nth}`));
  const terms = [...new Set([...Object.values(entries).map((item) => item.term), ...thisYear, nextExamTerm(current), term])]
    .sort((a, b) => b.localeCompare(a));
  // Same derivation as the 段考專區: only students still in class, their
  // own school/grade, and senior-high 數學 split into 數學A / 數學B.
  const combos = examRangeCombosForClass(cls, { studentIndex, today: date });
  const schools = [...new Set(combos.map((c) => c.school))];
  const keyOf = (combo) => examRangeKey({ term, grade: combo.grade, school: combo.school, subject: combo.subject });
  const textOf = (combo) => rangeTextFor(entries, { term, grade: combo.grade, school: combo.school, subject: combo.subject });
  const filled = combos.filter((combo) => textOf(combo)).length;

  function examDate(school) {
    const dates = (events || [])
      .filter((event) => event.type === "schoolExam" && (!event.schools?.length || event.schools.includes(school)))
      .map((event) => eventDates(event)[0])
      .filter((day) => day && examTermOf(day) === term)
      .sort();
    return dates.length ? fmtDateShort(dates[0]) : "";
  }

  function save(combo, text) {
    const id = keyOf(combo);
    return set(ref(db, `examRanges/${id}`), text ? { id, term, grade: combo.grade, school: combo.school, subject: combo.subject, text, updatedAt: new Date().toISOString() } : null);
  }

  return (
    <details className="panel exam-range">
      <summary>段考範圍<span className="section-hint">{examTermLabel(term)} · 已填 {filled}/{combos.length}</span></summary>
      <select className="filter-select" value={term} onChange={(e) => setPicked(e.target.value)} aria-label="選擇哪一次段考">
        {terms.map((item) => <option key={item} value={item}>{examTermLabel(item)}</option>)}
      </select>
      {status === "error" && <div className="field-error" role="alert">讀不到段考範圍。請確認 Firebase 規則已發布，再重新整理。</div>}
      {schools.length === 0 && <div className="empty-note">班上學生還沒填學校，請到「學生與課表」設定。</div>}
      {schools.map((school) => (
        <div className="exam-range-school" key={school}>
          <strong>{school}{examDate(school) && <span className="section-hint"> {examDate(school)} 考</span>}</strong>
          {combos.filter((combo) => combo.school === school).map((combo) => (
            <RangeField key={keyOf(combo)} label={[combo.grade, combo.subject].filter(Boolean).join(" ") || "範圍"} ariaLabel={`${school}${combo.grade}${combo.subject}段考範圍`}
              saved={textOf(combo)} disabled={status !== "ready"} onSave={(text) => save(combo, text)} />
          ))}
        </div>
      ))}
    </details>
  );
}
