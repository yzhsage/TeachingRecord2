import React, { useEffect, useMemo, useState } from "react";
import { CalendarClock, ChevronRight, CircleAlert, CircleCheck, Clock, Video, Wallet } from "lucide-react";
import { fmtDateShort, twoCalendarMonthsAgo } from "./dateFormat.js";
import { activeStudentCount, todayStr } from "./schedule.js";
import { missingVideoRows, overdueFeeRows, sessionsOn, unmarkedSessions, upcomingExams } from "./workbench.js";

/* 今日工作台: everything that needs the teacher today, in one place.
   Reads the same per-class records the other screens load; clicking a
   row jumps straight to the screen that fixes it. */
export default function Dashboard({ classes, calendarEvents, loadRecord, onOpenClass, onNavigate, backupOverdue, daysSinceBackup, onOpenBackup }) {
  const today = todayStr();
  const [attendanceMap, setAttendanceMap] = useState({});
  const [feeMap, setFeeMap] = useState({});
  const [status, setStatus] = useState("loading");
  const classKey = classes.map((c) => c.id).join("|");

  useEffect(() => {
    let cancelled = false;
    setStatus("loading");
    (async () => {
      const [attendancePairs, feePairs] = await Promise.all([
        Promise.all(classes.map(async (cls) => [cls.id, await loadRecord(`attendance:${cls.id}`, {})])),
        Promise.all(classes.filter((c) => c.hasFee).map(async (cls) => [cls.id, await loadRecord(`fee:${cls.id}`, { charges: [] })])),
      ]);
      if (cancelled) return;
      setAttendanceMap(Object.fromEntries(attendancePairs));
      setFeeMap(Object.fromEntries(feePairs));
      setStatus("ready");
    })().catch(() => { if (!cancelled) setStatus("error"); });
    return () => { cancelled = true; };
    // reload only when the class list really changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [classKey]);

  const sessions = useMemo(() => sessionsOn(classes, today, attendanceMap), [classes, attendanceMap, today]);
  const unmarked = useMemo(() => unmarkedSessions(classes, attendanceMap, calendarEvents, today), [classes, attendanceMap, calendarEvents, today]);
  const missingVideos = useMemo(
    () => missingVideoRows(classes, attendanceMap, twoCalendarMonthsAgo(), today),
    [classes, attendanceMap, today]
  );
  const overdue = useMemo(() => overdueFeeRows(classes, feeMap, today), [classes, feeMap, today]);
  const exams = useMemo(() => upcomingExams(calendarEvents, today, 21), [calendarEvents, today]);
  const overduePeople = overdue.reduce((sum, row) => sum + row.students.length, 0);
  const overdueTotal = overdue.reduce((sum, row) => sum + row.total, 0);
  const todoCount = unmarked.length + missingVideos.length + overduePeople + (backupOverdue ? 1 : 0);
  const studentTotal = classes.reduce((sum, cls) => sum + activeStudentCount(cls), 0);

  return (
    <div className="view-pad dashboard">
      <section className="today-head" aria-label="今日摘要">
        <h1>今日工作台</h1>
        <div className="today-summary">
          <span>{fmtDateShort(today)}</span>
          <span>課程<b>{sessions.length}</b>班</span>
          <span>學生<b>{studentTotal}</b>人</span>
          <span>待處理<b>{status === "ready" ? todoCount : "…"}</b>項</span>
        </div>
      </section>

      {status === "loading" && <div className="empty-note empty-note-card">讀取今日資料中…</div>}
      {status === "error" && <div className="load-error-banner" role="alert">部分資料讀取失敗，請重新整理；資料沒有遺失。</div>}

      {status === "ready" && (
        <>
          <div className="section-heading-row"><div className="section-label">今日課程</div><span className="section-count">{sessions.length} 班</span></div>
          {sessions.length === 0 && <div className="empty-note empty-note-card">今天沒有排課。</div>}
          <div className="card-list">
            {sessions.map(({ cls, time, progress }) => (
              <button key={cls.id} className="class-card class-card-vivid" onClick={() => onOpenClass(cls.id, "attendance", today)}>
                <div className="class-card-body">
                  <div className="class-card-title">{cls.name}</div>
                  <div className="class-card-sub">{cls.subject}{cls.grade ? ` · ${cls.grade}` : ""} · {activeStudentCount(cls)} 人</div>
                </div>
                {time && <div className="class-card-time"><Clock size={13} /> {time}</div>}
                <span className={"tag " + (progress.done ? "tag-good" : progress.started ? "tag-warn" : "tag-bad")}>
                  {progress.done ? "已點名" : progress.started ? `點名 ${progress.marked}/${progress.expected}` : "尚未點名"}
                </span>
                <ChevronRight size={18} color="#8792A2" />
              </button>
            ))}
          </div>

          <div className="section-heading-row"><div className="section-label">待處理</div><span className="section-count">{todoCount} 項</span></div>
          {todoCount === 0 && (
            <div className="empty-note empty-note-card dash-clear"><CircleCheck size={18} /> 都處理完了，沒有待辦。</div>
          )}
          <div className="dash-todos">
            {backupOverdue && (
              <button className="dash-todo" onClick={onOpenBackup}>
                <CircleAlert size={17} />
                <span className="dash-todo-main"><strong>備份過期</strong><small>{daysSinceBackup === null ? "還沒有備份過資料" : `已經 ${daysSinceBackup} 天沒有備份`}</small></span>
                <span className="dash-todo-go">立即備份</span>
              </button>
            )}
            {unmarked.map(({ cls, date, progress }) => (
              <button key={`${cls.id}|${date}`} className="dash-todo" onClick={() => onOpenClass(cls.id, "attendance", date)}>
                <CircleAlert size={17} />
                <span className="dash-todo-main"><strong>{cls.name} 尚未點名</strong><small>{fmtDateShort(date)} · 已標 {progress.marked}/{progress.expected} 人</small></span>
                <span className="dash-todo-go">去點名</span>
              </button>
            ))}
            {missingVideos.slice(0, 5).map(({ cls, date, absent }) => (
              <button key={`${cls.id}|${date}`} className="dash-todo" onClick={() => onNavigate("videos")}>
                <Video size={17} />
                <span className="dash-todo-main"><strong>{cls.name} 缺課影片未填</strong><small>{fmtDateShort(date)} · {absent.join("、")}</small></span>
                <span className="dash-todo-go">填連結</span>
              </button>
            ))}
            {missingVideos.length > 5 && (
              <button className="dash-todo" onClick={() => onNavigate("videos")}>
                <Video size={17} />
                <span className="dash-todo-main"><strong>還有 {missingVideos.length - 5} 次缺課影片未填</strong><small>近兩個月共 {missingVideos.length} 次</small></span>
                <span className="dash-todo-go">全部查看</span>
              </button>
            )}
            {overdue.map(({ cls, students, total }) => (
              <button key={cls.id} className="dash-todo" onClick={() => onOpenClass(cls.id, "fee", today)}>
                <Wallet size={17} />
                <span className="dash-todo-main"><strong>{cls.name} 學費逾期</strong><small>{students.map((s) => `${s.name} $${s.amount.toLocaleString()}`).join("、")} · 共 ${total.toLocaleString()}</small></span>
                <span className="dash-todo-go">看收費</span>
              </button>
            ))}
          </div>

          <div className="section-heading-row"><div className="section-label">即將到來的考試</div><span className="section-count">21 天內</span></div>
          {exams.length === 0 && <div className="empty-note empty-note-card">未來 21 天沒有已登錄的段考或大考。</div>}
          <div className="dash-todos">
            {exams.map(({ event, dates, daysUntil }) => (
              <button key={event.id || event.title} className="dash-todo" onClick={() => onNavigate("exams")}>
                <CalendarClock size={17} />
                <span className="dash-todo-main">
                  <strong>{event.title}</strong>
                  <small>{dates.map((d) => fmtDateShort(d, { weekday: false })).join("、")}{event.schools?.length ? ` · ${event.schools.join("、")}` : ""}</small>
                </span>
                <span className={"tag " + (daysUntil <= 3 ? "tag-bad" : daysUntil <= 7 ? "tag-warn" : "tag-muted")}>
                  {daysUntil === 0 ? "今天" : `還有 ${daysUntil} 天`}
                </span>
              </button>
            ))}
          </div>
          {overdueTotal > 0 && <p className="dash-footnote">逾期學費合計 ${overdueTotal.toLocaleString()}（{overduePeople} 人）。</p>}
        </>
      )}
    </div>
  );
}
