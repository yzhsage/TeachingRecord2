import React, { useEffect, useMemo, useState } from "react";
import { onValue, ref, set } from "firebase/database";
import { ClipboardCopy, CircleCheck } from "lucide-react";
import { db } from "./firebase";
import { fmtDateShort } from "./dateFormat.js";
import { examTermLabel, examTermOf, nextExamTerm } from "./examRange.js";
import { RangeField } from "./ExamRangePanel.jsx";
import { todayStr } from "./schedule.js";
import { buildExamSummaryText, examZoneRows, upcomingExams } from "./workbench.js";

/* 段考專區: every school's exam dates and ranges for one term on a
   single screen, sorted by who exams first. Ranges edit in place and
   save to the same examRanges nodes the attendance-page panel uses. */
export default function ExamZone({ classes, calendarEvents, studentIndex, onToast }) {
  const today = todayStr();
  const [entries, setEntries] = useState({});
  const [status, setStatus] = useState("loading");
  const [picked, setPicked] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => onValue(ref(db, "examRanges"),
    (snapshot) => { setEntries(snapshot.val() || {}); setStatus("ready"); },
    (error) => { console.error("exam range load failed", error); setStatus("error"); }), []);

  const current = examTermOf(today);
  const term = picked || current;
  const year = current.split("-")[0];
  const terms = useMemo(() => {
    const thisYear = [1, 2].flatMap((half) => [1, 2, 3].map((nth) => `${year}-${half}-${nth}`));
    return [...new Set([...Object.values(entries).map((item) => item.term), ...thisYear, nextExamTerm(current), term])]
      .filter(Boolean).sort((a, b) => b.localeCompare(a));
  }, [entries, year, current, term]);

  const rows = useMemo(
    () => examZoneRows({ classes, events: calendarEvents, entries, term, today, studentIndex }),
    [classes, calendarEvents, entries, term, today, studentIndex]
  );
  const majorExams = useMemo(
    () => upcomingExams(calendarEvents, today, 120).filter((row) => row.event.type === "majorExam"),
    [calendarEvents, today]
  );
  const totalRanges = rows.reduce((sum, row) => sum + row.ranges.length, 0);
  const filledRanges = rows.reduce((sum, row) => sum + row.filled, 0);
  const missingRanges = totalRanges - filledRanges;

  function saveRange(row, range, text) {
    return set(ref(db, `examRanges/${range.key}`), text
      ? { id: range.key, term, grade: range.grade, school: row.school, subject: range.subject, text, updatedAt: new Date().toISOString() }
      : null);
  }

  async function copySummary() {
    const text = buildExamSummaryText(rows, term, (d) => fmtDateShort(d, { weekday: false }));
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      onToast?.("複製失敗，請確認瀏覽器允許剪貼簿權限。");
    }
  }

  return (
    <div className="view-pad exam-zone">
      <section className="today-head" aria-label="段考摘要">
        <h1>段考專區</h1>
        <div className="today-summary">
          <span>學校<b>{rows.length}</b>間</span>
          <span>範圍已填<b>{filledRanges}/{totalRanges}</b></span>
          {missingRanges > 0 && <span>還沒問到<b>{missingRanges}</b>項</span>}
        </div>
      </section>

      <div className="exam-zone-toolbar">
        <label>
          段考別
          <select className="filter-select" value={term} onChange={(e) => setPicked(e.target.value)} aria-label="選擇哪一次段考">
            {terms.map((item) => <option key={item} value={item}>{examTermLabel(item)}</option>)}
          </select>
        </label>
        <button className="btn-ghost btn-sm" onClick={copySummary} disabled={status !== "ready" || rows.length === 0}>
          {copied ? <CircleCheck size={15} /> : <ClipboardCopy size={15} />}
          {copied ? "已複製" : "複製整理文字"}
        </button>
      </div>

      {status === "loading" && <div className="empty-note empty-note-card">讀取段考範圍中…</div>}
      {status === "error" && <div className="load-error-banner" role="alert">讀不到段考範圍。請確認 Firebase 規則已發布，再重新整理。</div>}
      {status === "ready" && rows.length === 0 && (
        <div className="empty-note empty-note-card">班上學生還沒填學校，先到各班「學生與課表」設定學校，這裡就會依學校列出考程與範圍。</div>
      )}

      <div className="exam-zone-list">
        {rows.map((row) => (
          <article key={row.school} className="exam-zone-card">
            <header className="exam-zone-head">
              <div>
                <h2>{row.school}</h2>
                <p>
                  {row.dates.length
                    ? row.dates.map((d) => fmtDateShort(d)).join("、")
                    : "考程日期未公告（到行事曆新增學校段考事件後會顯示）"}
                </p>
              </div>
              <div className="exam-zone-badges">
                {row.daysUntil !== null && (
                  <span className={"tag " + (row.daysUntil <= 3 ? "tag-bad" : row.daysUntil <= 7 ? "tag-warn" : "tag-muted")}>
                    {row.daysUntil === 0 ? "今天考試" : `還有 ${row.daysUntil} 天`}
                  </span>
                )}
                <span className={"tag " + (row.missing ? "tag-warn" : "tag-good")}>
                  範圍 {row.filled}/{row.ranges.length}
                </span>
              </div>
            </header>
            <div className="exam-zone-ranges">
              {row.ranges.map((range) => (
                <RangeField
                  key={range.key}
                  label={`${[range.grade, range.subject].filter(Boolean).join(" ") || "範圍"}${range.classNames.length ? `（${range.classNames.join("、")}）` : ""}`}
                  ariaLabel={`${row.school}${range.grade}${range.subject}段考範圍`}
                  saved={range.text}
                  disabled={status !== "ready"}
                  onSave={(text) => saveRange(row, range, text)}
                />
              ))}
            </div>
          </article>
        ))}
      </div>

      {majorExams.length > 0 && (
        <>
          <div className="section-heading-row"><div className="section-label">大考倒數</div><span className="section-count">120 天內</span></div>
          <div className="dash-todos">
            {majorExams.map(({ event, dates, daysUntil }) => (
              <div key={event.id || event.title} className="dash-todo dash-todo-static">
                <span className="dash-todo-main">
                  <strong>{event.title}</strong>
                  <small>{dates.map((d) => fmtDateShort(d)).join("、")}</small>
                </span>
                <span className={"tag " + (daysUntil <= 14 ? "tag-bad" : daysUntil <= 30 ? "tag-warn" : "tag-muted")}>
                  {daysUntil === 0 ? "今天" : `還有 ${daysUntil} 天`}
                </span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
