import React, { useState, useEffect, useRef, useMemo } from "react";
import {
  ChevronLeft, ChevronRight, Plus, X, ArrowLeft, Archive, ArchiveRestore,
  Users, ClipboardList, GraduationCap, Wallet, Settings2, CalendarDays, Video,
  Trash2, Pencil, CircleDot, Clock, BadgeCheck, Check
} from "lucide-react";
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer
} from "recharts";
import _ from "lodash";
import { signOut } from "firebase/auth";
import { db, auth } from "./firebase";
import { cleanupOrphanStudentProfiles, deleteClassRecordsFromStorage, loadStudentFirstKey, removeStudentEnrollmentFromStorage, saveStudentFirstKey } from "./studentFirstStorage";
import { mergeClassLists } from "./classSync.js";
import StudentOverview from "./StudentOverview.jsx";
import { startPortalAutoPublish } from "./portalPublish";
import { eventTypeMeta, eventDates, eventsOnDate, isContinuousEvent, normalizeEvent } from "./calendar";
import { activeSubjectTab, assessmentCapacity, assessmentSubjectTabs, buildScoreDistribution, columnsOfSubject, compareAssessmentColumns, enrolledForColumn, median, numericScore, scoreBand, scoreDelta, scorePercent, studentsEnrolledOnDate, updateAssessmentColumn } from "./assessment";
import { ATTENDANCE_MODIFIER_STATUSES, ATTENDANCE_STATUSES, attendanceHasStatus, findAttendanceAnomalies, normalizeAttendanceStatus, serializeAttendanceStatus, summarizeAttendanceRecords, toggleAttendanceStatus, wholeDayAttendanceStatus } from "./attendance";
import { DateField, TimeField } from "./DateTimeFields.jsx";
import { normalizeVideoLink } from "./videoLink.js";
import { FONT_IMPORT_CSS, THEME_VARS_CSS, THEME_COMPONENTS_CSS, STATUS_STYLE, CHART_THEME } from "./theme.js";
import { WEEKDAYS as WEEKDAY_FULL, fmtDate, fmtDateShort, fmtDateRange, fmtTimeRange, ruleWeekLabel, twoCalendarMonthsAgo, weekdayLabel } from "./dateFormat.js";
import { formatStudentSchoolGroup, isStudentStoppedOnDate, membershipAtDate, mergeStudentIndex, removeStudentFromRecords, removeStudentFromStudentIndex, studentDisplay, toggleTrial, validateStudentIndex } from "./students";

/* ------------------------------------------------------------------ */
/* Constants                                                           */
/* ------------------------------------------------------------------ */

const STATUS_LIST = ATTENDANCE_STATUSES;
const CLASS_COLORS = ["#B8863B", "#3F7D5C", "#4C6C99", "#7A5EA8", "#B23A34", "#3E8FA8", "#8C6D3F"];
const STUDENT_GROUPS = ["", "數A", "數B"];

/* ------------------------------------------------------------------ */
/* Date helpers                                                        */
/* ------------------------------------------------------------------ */

function toDateStr(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
function fromDateStr(s) {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}
function addDays(dateStr, n) {
  const d = fromDateStr(dateStr);
  d.setDate(d.getDate() + n);
  return toDateStr(d);
}
function todayStr() { return toDateStr(new Date()); }
function weekdayOf(dateStr) { return fromDateStr(dateStr).getDay(); }
function formatDisplay(dateStr) { return fmtDateShort(dateStr); }
function genId() { return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`; }
function parseTimeMinutes(t) {
  if (!t) return Infinity;
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}

/* ------------------------------------------------------------------ */
/* Stats helpers                                                       */
/* ------------------------------------------------------------------ */

function mean(arr) { if (!arr.length) return null; return arr.reduce((a, b) => a + b, 0) / arr.length; }
function stddev(arr) {
  if (arr.length < 2) return null;
  const m = mean(arr);
  const variance = arr.reduce((a, b) => a + (b - m) ** 2, 0) / arr.length;
  return Math.sqrt(variance);
}
function fmtNum(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  return Math.round(n * 10) / 10;
}

/* ------------------------------------------------------------------ */
/* Schedule logic                                                       */
/* ------------------------------------------------------------------ */

function formatTimeRange(startTime, endTime) { return fmtTimeRange(startTime, endTime); }
function getSessionInfo(cls, dateStr) {
  const overrides = cls.overrides || [];
  const ov = overrides.find((o) => o.date === dateStr);
  if (ov) {
    if (ov.action === "add") return { scheduled: true, startTime: ov.time || "", endTime: ov.endTime || "", time: formatTimeRange(ov.time, ov.endTime) };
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
      return { scheduled: true, startTime: rule.startTime || "", endTime: rule.endTime || "", time: formatTimeRange(rule.startTime, rule.endTime) };
    }
    return { scheduled: true, startTime: rule.startTime || "", endTime: rule.endTime || "", time: formatTimeRange(rule.startTime, rule.endTime) };
  }
  return { scheduled: false, startTime: "", endTime: "", time: "" };
}
function isClassDay(cls, dateStr) { return getSessionInfo(cls, dateStr).scheduled; }
/* Does this attendance blob have anything recorded for dateStr? */
function hasSessionRecord(attendanceData, dateStr) {
  const day = attendanceData && attendanceData[dateStr];
  return !!(day && (Object.keys(day.records || {}).length > 0 || day.content));
}
/* THE single source of truth for "did/does this class have a session
   on this date": true if it matches the current schedule rules, OR if
   there's already attendance recorded for it. Every place that needs
   to answer that question — the calendar dots, the day's class list,
   the attendance-tab badge, and the nav-arrow boundary — must call
   this (or findAdjacentClassDay, which uses it) rather than checking
   isClassDay directly, so a later schedule-rule edit can never hide
   older real history again. */
function isSessionDay(cls, dateStr, attendanceData) {
  return isClassDay(cls, dateStr) || hasSessionRecord(attendanceData, dateStr);
}
function findAdjacentClassDay(cls, dateStr, direction, attendanceData) {
  let d = dateStr;
  const recordedDates = attendanceData ? Object.keys(attendanceData).filter((k) => hasSessionRecord(attendanceData, k)) : [];
  const boundary = earliestScheduledDate(cls, recordedDates);
  for (let i = 0; i < 1500; i++) {
    d = addDays(d, direction);
    if (direction < 0 && boundary && d < boundary) return dateStr;
    if (isSessionDay(cls, d, attendanceData)) return d;
  }
  return addDays(dateStr, direction);
}
/* Earliest date this class could ever have a session: the earliest
   scheduleRule.effectiveFrom, the earliest one-off "add" override, or
   (if given) the earliest date that already has attendance recorded —
   this last one matters because editing/replacing a schedule rule
   shouldn't make older real history unreachable via the nav arrows. */
function earliestScheduledDate(cls, recordedDates) {
  const froms = (cls.scheduleRules || []).map((r) => r.effectiveFrom).filter(Boolean);
  const overrideAdds = (cls.overrides || []).filter((o) => o.action === "add").map((o) => o.date);
  const recorded = recordedDates || [];
  const all = [...froms, ...overrideAdds, ...recorded];
  if (!all.length) return null;
  return all.sort()[0];
}
function scheduleSummary(cls) {
  const rules = (cls.scheduleRules || []).filter((r) => !r.effectiveTo || r.effectiveTo >= todayStr());
  if (rules.length === 0) return "尚未設定課表";
  return rules
    .map((r) => {
      const from = r.effectiveFrom && r.effectiveFrom > todayStr() ? `（自 ${fmtDate(r.effectiveFrom, { weekday: false })} 起）` : "";
      const time = formatTimeRange(r.startTime, r.endTime);
      return `${ruleWeekLabel(r.interval, r.dayOfWeek)}${time ? ` ${time}` : ""}${from}`;
    })
    .join("、");
}
/* Same data as scheduleSummary, but split into one { day, time } entry
   per schedule rule instead of a single joined string — used on the
   class detail header so multiple sessions (e.g. 週二 + 週四) can be
   laid out as separate, aligned lines instead of wrapping mid-string. */
function scheduleLines(cls) {
  const rules = (cls.scheduleRules || []).filter((r) => !r.effectiveTo || r.effectiveTo >= todayStr());
  if (rules.length === 0) return [{ day: "尚未設定課表", time: "" }];
  return rules.map((r) => {
    const from = r.effectiveFrom && r.effectiveFrom > todayStr() ? `（自 ${fmtDate(r.effectiveFrom, { weekday: false })} 起）` : "";
    return { day: ruleWeekLabel(r.interval, r.dayOfWeek), time: `${formatTimeRange(r.startTime, r.endTime)}${from}` };
  });
}
/* Days until (and time of) this class's next occurrence from `fromDate`,
   inclusive of today. Used to order the class list by upcoming schedule. */
function nextSessionInfo(cls, fromDate) {
  for (let i = 0; i < 14; i++) {
    const d = addDays(fromDate, i);
    const session = getSessionInfo(cls, d);
    if (session.scheduled) return { daysUntil: i, startTime: session.startTime, time: session.time };
  }
  return { daysUntil: Infinity, startTime: "", time: "" };
}
function colorForClass(id) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % CLASS_COLORS.length;
  return CLASS_COLORS[h];
}

/* ------------------------------------------------------------------ */
/* Class-to-class navigation: treats every class's weekly schedule     */
/* rules as slots on one shared weekly timetable (Sun 00:00 → Sat      */
/* 23:59) so the "<" / ">" arrows can step to the adjacent class       */
/* regardless of which real calendar date is currently open.          */
/* ------------------------------------------------------------------ */

function nearestDateForWeekday(fromDate, targetDayOfWeek) {
  let best = fromDate;
  let bestAbs = Infinity;
  for (let off = -6; off <= 6; off++) {
    const d = addDays(fromDate, off);
    if (weekdayOf(d) === targetDayOfWeek && Math.abs(off) < bestAbs) {
      bestAbs = Math.abs(off);
      best = d;
    }
  }
  return best;
}
function buildWeeklySlots(classes) {
  const slots = [];
  classes.forEach((c) => {
    (c.scheduleRules || []).forEach((r) => {
      if (r.effectiveTo && r.effectiveTo < todayStr()) return;
      const sortKey = Number(r.dayOfWeek) * 1440 + parseTimeMinutesSafe(r.startTime);
      slots.push({ classId: c.id, dayOfWeek: Number(r.dayOfWeek), startTime: r.startTime || "", sortKey });
    });
  });
  slots.sort((a, b) => a.sortKey - b.sortKey || a.classId.localeCompare(b.classId));
  return slots;
}
function parseTimeMinutesSafe(t) {
  if (!t) return 0;
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}
function getAdjacentClass(cls, classes, direction, referenceDate) {
  const slots = buildWeeklySlots(classes);
  if (slots.length < 2) return null;
  const mySlots = slots.filter((s) => s.classId === cls.id);
  if (mySlots.length === 0) return null;
  const refDate = referenceDate || todayStr();
  const refWeekday = weekdayOf(refDate);
  // Prefer whichever of this class's own slots matches the weekday
  // currently on screen — that way repeatedly pressing the arrow walks
  // through the week continuously instead of jumping based on the
  // real-world clock (which made some classes unreachable whenever two
  // classes shared the same weekday slot).
  const anchor = mySlots.find((s) => s.dayOfWeek === refWeekday) || mySlots[0];
  const anchorIdx = slots.findIndex((s) => s === anchor);
  const n = slots.length;
  const targetIdx = ((anchorIdx + direction) % n + n) % n;
  const target = slots[targetIdx];
  const targetClass = classes.find((c) => c.id === target.classId);
  if (!targetClass) return null;
  return { cls: targetClass, date: nearestDateForWeekday(refDate, target.dayOfWeek) };
}
function dedupeById(arr) {
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}
function isStoppedAt(student, dateStr) {
  return isStudentStoppedOnDate(student, dateStr);
}
/* "Current" (today) membership when no specific date/attendance is in
   scope — used by places (like the fee tab) that just need to know
   whether someone is still enrolled at all. */
function getMembership(s) {
  if (isStoppedAt(s, todayStr())) return "stopped";
  return "active";
}
/* Number of students currently enrolled (試聽生 + 班內生), excluding
   anyone marked 停班 — this is what should show as "N 位學生" anywhere
   in the UI, as opposed to cls.students.length which also counts
   students who have since left the class. */
function activeStudentCount(cls) {
  return (cls.students || []).filter((s) => getMembership(s) !== "stopped").length;
}

function isStudentOnAttendanceList(student, dateStr, attendanceData) {
  const membership = membershipAtDate(student, dateStr, attendanceData);
  return membership === "trial" || membership === "active";
}

/* ------------------------------------------------------------------ */
/* Storage helpers                                                     */
/* ------------------------------------------------------------------ */

/* Load failures are tracked app-wide. A failed read used to come back as
   "empty", which both hid the records and let the next save overwrite the
   real data with that empty copy. Now a failed read throws, the store stays
   "not ready" (so it is never saved), and a banner offers 重新讀取. */
const loadErrorListeners = new Set();
let failedLoadKeys = new Set();
let loadRetryToken = 0;
function notifyLoadErrors() { loadErrorListeners.forEach((fn) => fn()); }
function markLoadFailed(key) { failedLoadKeys.add(key); notifyLoadErrors(); }
function markLoadOk(key) { if (failedLoadKeys.delete(key)) notifyLoadErrors(); }
function retryFailedLoads() { loadRetryToken += 1; failedLoadKeys = new Set(); notifyLoadErrors(); }
function useLoadErrors() {
  const [, force] = useState(0);
  useEffect(() => {
    const fn = () => force((n) => n + 1);
    loadErrorListeners.add(fn);
    return () => { loadErrorListeners.delete(fn); };
  }, []);
  return { failedCount: failedLoadKeys.size, retryToken: loadRetryToken };
}

async function loadKey(key, fallback) {
  try {
    const value = await loadStudentFirstKey(key, fallback);
    markLoadOk(key);
    return value;
  } catch (e) {
    console.error("firebase load failed", key, e);
    markLoadFailed(key);
    throw e;
  }
}
function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonNegativeNumber(value) {
  if (value === undefined || value === null || value === "") return true;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0;
}

function validateStoreValue(key, value) {
  if (key === "classIndex") {
    return Array.isArray(value) && value.every((cls) => isRecord(cls) && typeof cls.id === "string" && Array.isArray(cls.students || []) && Array.isArray(cls.scheduleRules || []) && Array.isArray(cls.overrides || []));
  }
  if (key === "studentIndex") return validateStudentIndex(value);
  if (key === "calendar:events") {
    return Array.isArray(value) && value.every((event) => normalizeEvent(event) && typeof event.id === "string" && event.id.length > 0);
  }
  if (key === "lastBackupAt") return value === null || (typeof value === "string" && !Number.isNaN(new Date(value).getTime()));
  if (key.startsWith("attendance:")) return isRecord(value) && Object.values(value).every((day) => isRecord(day) && isRecord(day.records || {}));
  if (key.startsWith("quiz:") || key.startsWith("exam:")) {
    return isRecord(value) && Array.isArray(value.columns) && isRecord(value.scores) && value.columns.every((col) => isRecord(col) && typeof col.id === "string" && typeof col.name === "string") && Object.values(value.scores).every((colScores) => isRecord(colScores) && Object.values(colScores).every((cell) => isRecord(cell) && isNonNegativeNumber(cell.score)));
  }
  if (key.startsWith("fee:")) {
    return isRecord(value) && Array.isArray(value.charges) && value.charges.every((charge) => isRecord(charge) && typeof charge.id === "string" && typeof charge.studentId === "string" && isNonNegativeNumber(charge.tuition) && isNonNegativeNumber(charge.materials) && isNonNegativeNumber(charge.discount) && (!charge.periodStart || !charge.periodEnd || charge.periodEnd >= charge.periodStart));
  }
  return true;
}

async function saveKey(key, value) {
  if (!validateStoreValue(key, value)) {
    console.error("store validation failed", key);
    return false;
  }
  memoryCache.set(key, value);
  try {
    const sanitized = JSON.parse(JSON.stringify(value));
    await enqueueStudentFirstSave(key, sanitized);
    return true;
  } catch (e) {
    console.error("firebase save failed", key, e);
    return false;
  }
}
const pendingStudentFirstSaves = new Map();
const SAVE_TIMEOUT_MS = 15000;
function withSaveTimeout(promise, key) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`Firebase 儲存逾時：${key}`)), SAVE_TIMEOUT_MS)),
  ]);
}
function enqueueStudentFirstSave(key, value) {
  const previous = pendingStudentFirstSaves.get(key) || Promise.resolve();
  const next = previous.catch(() => {}).then(() => withSaveTimeout(saveStudentFirstKey(key, value), key));
  pendingStudentFirstSaves.set(key, next);
  next.then(() => {
    if (pendingStudentFirstSaves.get(key) === next) pendingStudentFirstSaves.delete(key);
  }, () => {
    if (pendingStudentFirstSaves.get(key) === next) pendingStudentFirstSaves.delete(key);
  });
  return next;
}
/* Module-level (not React state) cache, keyed by storage key. This is
   the actual fix for "switch class/tab, come back, edit is gone": that
   was a race between the debounced save (still in flight) and the
   fresh reload-from-storage that happens whenever a tab remounts. By
   keeping the authoritative value in memory for the whole session, a
   remount reuses it instantly instead of re-fetching — so it can never
   read back a stale value while a save is still pending underneath.
   saveKey() also writes through to this cache so that direct saves
   (backup restore, demo import) can never be masked by a stale entry
   left over from an earlier visit to the same class. */
const memoryCache = new Map();
function useCachedStore(key, fallback) {
  const [value, setValue] = useState(() => (memoryCache.has(key) ? memoryCache.get(key) : fallback));
  const [ready, setReady] = useState(() => memoryCache.has(key));
  const { retryToken } = useLoadErrors();

  useEffect(() => {
    let cancelled = false;
    if (memoryCache.has(key)) {
      setValue(memoryCache.get(key));
      setReady(true);
      return;
    }
    setReady(false);
    (async () => {
      try {
        const loaded = await loadKey(key, fallback);
        if (cancelled) return;
        memoryCache.set(key, loaded);
        setValue(loaded);
        setReady(true);
      } catch {
        // Stay not-ready: nothing is saved until a real copy has been read.
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, retryToken]);

  function update(updater) {
    setValue((prev) => {
      const next = typeof updater === "function" ? updater(prev) : updater;
      memoryCache.set(key, next);
      return next;
    });
  }

  return [value, update, ready];
}

const dirtySaveKeys = new Set();

/* Robust debounced save: compares content, not a "first run" flag,
   so it survives React StrictMode's double-invoked effects without
   re-saving or clobbering data. */
function useDebouncedSave(value, key, ready, delay = 700) {
  const [status, setStatus] = useState("idle");
  const [retryToken, setRetryToken] = useState(0);
  const timer = useRef(null);
  const lastSaved = useRef(null);
  const initialized = useRef(false);
  const saveAttempt = useRef(0);
  const latestValue = useRef(value);
  const latestKey = useRef(key);
  latestValue.current = value;
  latestKey.current = key;

  useEffect(() => {
    if (!ready) return;
    if (!initialized.current) {
      initialized.current = true;
      lastSaved.current = value;
      return;
    }
    if (_.isEqual(value, lastSaved.current) && retryToken === 0) return;
    setStatus("saving");
    dirtySaveKeys.add(key);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      timer.current = null;
      const attempt = ++saveAttempt.current;
      const ok = await saveKey(key, value);
      if (attempt !== saveAttempt.current) return;
      if (ok) {
        dirtySaveKeys.delete(key);
        lastSaved.current = value;
        setStatus("saved");
      } else {
        setStatus("error");
      }
    }, delay);
    // Only clears the pending timer so a fresh one can be scheduled on
    // the next change — does NOT run on real unmount discarding data,
    // that's handled by the separate effect below.
    return () => { if (timer.current) clearTimeout(timer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, ready, retryToken]);

  // Flush any still-pending save the moment this component actually
  // unmounts (e.g. switching tabs right after an edit) so a quick edit
  // is never silently dropped just because the debounce hadn't fired yet.
  useEffect(() => {
    return () => {
      if (timer.current) {
        clearTimeout(timer.current);
        timer.current = null;
        const flushingKey = latestKey.current;
        saveKey(flushingKey, latestValue.current).finally(() => {
          dirtySaveKeys.delete(flushingKey);
        });
      } else {
        dirtySaveKeys.delete(latestKey.current);
      }
    };
  }, []);

  return { status, retry: () => setRetryToken((n) => n + 1) };
}

/* ------------------------------------------------------------------ */
/* Small shared UI bits                                                 */
/* ------------------------------------------------------------------ */

function SaveIndicator({ status, onRetry }) {
  if (!status || status === "idle") return null;
  if (status === "error") {
    return <button type="button" className="save-indicator save-indicator-error" onClick={onRetry}>儲存失敗，點此重試</button>;
  }
  return <span className="save-indicator">{status === "saving" ? "儲存中…" : "✓ 已儲存"}</span>;
}
function IconBtn({ onClick, children, title, danger, disabled }) {
  return (
    <button onClick={disabled ? undefined : onClick} title={title} aria-label={title} disabled={disabled} className={"icon-btn" + (danger ? " icon-btn-danger" : "")} type="button">
      {children}
    </button>
  );
}
/* Inline confirm-to-delete (no native confirm() dialogs, which don't
   reliably work inside sandboxed previews). */
function ConfirmDelete({ onConfirm, title, label, buttonLabel }) {
  const [confirming, setConfirming] = useState(false);
  if (confirming) {
    return (
      <span className="confirm-inline">
        <span className="confirm-inline-label">{label || "確定刪除？"}</span>
        <button className="btn-ghost btn-xs" onClick={() => setConfirming(false)}>取消</button>
        <button className="btn-danger btn-xs" onClick={() => { setConfirming(false); onConfirm(); }}>刪除</button>
      </span>
    );
  }
  if (buttonLabel) return <button className="btn-danger btn-xs" title={title || buttonLabel} onClick={() => setConfirming(true)}><Trash2 size={14} /> {buttonLabel}</button>;
  return <IconBtn danger title={title || "刪除"} onClick={() => setConfirming(true)}><Trash2 size={15} /></IconBtn>;
}
/* Neutral (non-destructive-red) inline confirm, for consequential but
   reversible actions like marking a student 停班. */
function ConfirmAction({ onConfirm, label, confirmText, children }) {
  const [confirming, setConfirming] = useState(false);
  if (confirming) {
    return (
      <span className="confirm-inline confirm-inline-neutral">
        <span className="confirm-inline-label confirm-inline-label-neutral">{label}</span>
        <button className="btn-ghost btn-xs" onClick={() => setConfirming(false)}>取消</button>
        <button className="btn-primary btn-sm" onClick={() => { setConfirming(false); onConfirm(); }}>{confirmText || "確定"}</button>
      </span>
    );
  }
  return <button className="btn-ghost btn-xs" onClick={() => setConfirming(true)}>{children}</button>;
}
function Toast({ message, onClose }) {
  if (!message) return null;
  return (
    <div className="toast">
      <span>{message}</span>
      <button onClick={onClose} aria-label="關閉" title="關閉"><X size={14} /></button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* App                                                                  */
/* ------------------------------------------------------------------ */

export default function App() {
  const [ready, setReady] = useState(false);
  const [classes, setClassesRaw] = useState([]);
  const [view, setView] = useState("today");
  const [selectedId, setSelectedId] = useState(null);
  const [selectedTab, setSelectedTab] = useState("attendance");
  const [jumpDate, setJumpDate] = useState(todayStr());
  const [showArchived, setShowArchived] = useState(false);
  const [toast, setToast] = useState(null);
  const [returnView, setReturnView] = useState("today");
  const [backupOpen, setBackupOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [lastBackupAt, setLastBackupAt] = useState(undefined); // undefined = still loading
  const fileInputRef = useRef(null);
  const [calendarEvents, setCalendarEvents, calendarReady] = useCachedStore("calendar:events", []);
  const [studentIndex, setStudentIndex, studentIndexReady] = useCachedStore("studentIndex", {});
  const [officialEvents, setOfficialEvents] = useState([]);
  const [officialCalendarStatus, setOfficialCalendarStatus] = useState("loading");

  // Every write to `classes` goes through this so duplicate ids can never
  // accumulate, no matter what caused them.
  function setClasses(updater) {
    setClassesRaw((prev) => {
      const next = typeof updater === "function" ? updater(prev) : updater;
      return dedupeById(next);
    });
  }

  const { failedCount: failedLoadCount, retryToken: loadRetry } = useLoadErrors();
  const [classLoadFailed, setClassLoadFailed] = useState(false);
  useEffect(() => {
    if (ready) return;
    let cancelled = false;
    setClassLoadFailed(false);
    (async () => {
      try {
        const idx = await loadKey("classIndex", []);
        if (cancelled) return;
        setClasses(dedupeById(idx));
        setReady(true);
      } catch {
        if (!cancelled) setClassLoadFailed(true);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadRetry]);

  const classIdxSave = useDebouncedSave(classes, "classIndex", ready);
  useDebouncedSave(studentIndex, "studentIndex", studentIndexReady);

  useEffect(() => {
    const onBeforeUnload = (event) => {
      if (dirtySaveKeys.size === 0 && pendingStudentFirstSaves.size === 0) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  // Keeps what families see up to date after every save (no 同步 button).
  useEffect(() => {
    if (!ready) return undefined;
    return startPortalAutoPublish();
  }, [ready]);

  useEffect(() => {
    if (!ready || !studentIndexReady) return;
    setStudentIndex((previous) => mergeStudentIndex(previous, classes));
    // The class roster remains authoritative for membership dates; this index
    // only fills a stable student-first profile fallback for historical views.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, studentIndexReady, classes]);

  useEffect(() => {
    if (!ready || !classes.length) return;
    cleanupOrphanStudentProfiles(classes).catch((error) => console.error("orphan student cleanup failed", error));
    // This startup pass only repairs orphan profiles left by older releases.
    // The classIndex save path handles future roster/class deletions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  function updateClass(id, updater) {
    setClasses((prev) => prev.map((c) => (c.id === id ? updater({ ...c }) : c)));
  }
  function addClass(newCls) {
    setClasses((prev) => (prev.some((c) => c.id === newCls.id) ? prev : [...prev, newCls]));
  }
  async function deleteClass(id) {
    try {
      await deleteClassRecordsFromStorage(id);
      for (const prefix of ["attendance", "quiz", "exam", "fee"]) {
        memoryCache.delete(`${prefix}:${id}`);
      }
      setClasses((prev) => prev.filter((c) => c.id !== id));
      setToast("已永久刪除班級及其所有紀錄。");
    } catch (error) {
      console.error("class delete failed", id, error);
      setToast("刪除班級紀錄失敗，請確認網路後再試。");
    }
  }
  async function purgeStudentRecords(classId, studentId, hasFee) {
    const getCachedOrLoad = async (key, fallback) => (memoryCache.has(key) ? memoryCache.get(key) : loadKey(key, fallback));
    try {
      const [attendance, quiz, exam, fee] = await Promise.all([
        getCachedOrLoad(`attendance:${classId}`, {}),
        getCachedOrLoad(`quiz:${classId}`, { columns: [], scores: {} }),
        getCachedOrLoad(`exam:${classId}`, { columns: [], scores: {} }),
        getCachedOrLoad(`fee:${classId}`, { charges: [] }),
      ]);
      const cleaned = removeStudentFromRecords(studentId, { attendance, quiz, exam, fee });
      const nextStudentIndex = removeStudentFromStudentIndex(studentIndex, studentId, classId);
      const shouldWriteFee = hasFee || (fee?.charges || []).length > 0;
      const results = await Promise.all([
        saveKey(`attendance:${classId}`, cleaned.attendance),
        saveKey(`quiz:${classId}`, cleaned.quiz),
        saveKey(`exam:${classId}`, cleaned.exam),
        saveKey("studentIndex", nextStudentIndex),
        ...(shouldWriteFee ? [saveKey(`fee:${classId}`, cleaned.fee)] : []),
      ]);
      if (results.some((ok) => !ok)) {
        setToast("永久清除未完成，部分資料未刪除。請確認網路後再試一次。");
        return false;
      }
      await removeStudentEnrollmentFromStorage(studentId, classId);
      memoryCache.set("studentIndex", nextStudentIndex);
      setStudentIndex(nextStudentIndex);
      setToast("已永久清除這位學生在本班的資料。");
      return true;
    } catch (error) {
      console.error("student purge failed", classId, studentId, error);
      setToast("永久清除失敗，請確認網路後再試。");
      return false;
    }
  }

  useEffect(() => {
    (async () => {
      try {
        const v = await loadKey("lastBackupAt", null);
        setLastBackupAt(v);
      } catch {
        // Keep "unknown" (undefined) so no false backup warning is shown.
      }
    })();
  }, [loadRetry]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setOfficialCalendarStatus("loading");
      try {
        const base = import.meta.env.BASE_URL || "/";
        const [holidayRes, examRes] = await Promise.all([
          fetch(`${base}calendar/national-holidays.json`),
          fetch(`${base}calendar/major-exams.json`),
        ]);
        if (!holidayRes.ok || !examRes.ok) throw new Error("calendar asset unavailable");
        const [holidayBundle, examBundle] = await Promise.all([holidayRes.json(), examRes.json()]);
        const bundled = [...(holidayBundle.events || []), ...(examBundle.events || [])]
          .map(normalizeEvent)
          .filter(Boolean);
        if (!cancelled) {
          setOfficialEvents(bundled);
          setOfficialCalendarStatus("ready");
        }
      } catch (e) {
        console.error("calendar asset load failed", e);
        if (!cancelled) setOfficialCalendarStatus("error");
      }
    })();
    return () => { cancelled = true; };
  }, []);

  function addCalendarEvent(event) {
    const normalized = normalizeEvent({ ...event, id: genId(), readOnly: false, source: "手動建立" });
    if (!normalized) return false;
    setCalendarEvents((prev) => [...prev, normalized]);
    return true;
  }

  function updateCalendarEvent(id, event) {
    const normalized = normalizeEvent({ ...event, id, readOnly: false, source: "手動建立" });
    if (!normalized) return false;
    setCalendarEvents((prev) => prev.map((item) => item.id === id ? normalized : item));
    return true;
  }

  function removeCalendarEvent(id) {
    setCalendarEvents((prev) => prev.filter((event) => event.id !== id));
  }

  const calendarSave = useDebouncedSave(calendarEvents, "calendar:events", calendarReady);
  const allCalendarEvents = [...officialEvents, ...(calendarEvents || [])];
  const daysSinceBackup = lastBackupAt ? Math.floor((Date.now() - new Date(lastBackupAt).getTime()) / 86400000) : null;
  const backupOverdue = lastBackupAt !== undefined && (lastBackupAt === null || daysSinceBackup >= 7);

  async function handleExport() {
    setExporting(true);
    try {
      const records = {};
      for (const c of classes) {
        records[c.id] = {
          attendance: await loadKey(`attendance:${c.id}`, {}),
          quiz: await loadKey(`quiz:${c.id}`, { columns: [], scores: {} }),
          exam: await loadKey(`exam:${c.id}`, { columns: [], scores: {} }),
          fee: c.hasFee ? await loadKey(`fee:${c.id}`, { charges: [] }) : null,
        };
      }
      const bundle = {
        schemaVersion: 2,
        exportedAt: new Date().toISOString(),
        classIndex: classes,
        studentIndex,
        calendarEvents: calendarEvents || [],
        records,
      };
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `教學紀錄備份_${todayStr()}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      const nowIso = new Date().toISOString();
      const backupMarked = await saveKey("lastBackupAt", nowIso);
      if (backupMarked) {
        setLastBackupAt(nowIso);
        setToast("備份檔案已下載。");
      } else {
        setToast("備份已下載，但備份時間未同步，請稍後再試。");
      }
    } catch (e) {
      setToast("匯出失敗，請再試一次。");
    }
    setExporting(false);
  }

  async function importBundleText(text) {
    try {
      const bundle = JSON.parse(text);
      if (!bundle || !Array.isArray(bundle.classIndex) || !bundle.records) {
        setToast("備份內容格式不正確。");
        return;
      }
      if (bundle.schemaVersion && bundle.schemaVersion > 2) {
        setToast("備份版本較新，請先更新系統再匯入。");
        return false;
      }
      const importedClasses = dedupeById(bundle.classIndex);
      const mergedClasses = dedupeById(mergeClassLists(classes, importedClasses));
      const importedStudentIndex = validateStudentIndex(bundle.studentIndex) ? bundle.studentIndex : mergeStudentIndex({}, importedClasses);
      const mergedStudentIndex = mergeStudentIndex({ ...(isRecord(studentIndex) ? studentIndex : {}), ...importedStudentIndex }, mergedClasses);
      const importedEvents = Array.isArray(bundle.calendarEvents)
        ? bundle.calendarEvents.map(normalizeEvent).filter(Boolean).filter((event) => !event.readOnly)
        : null;
      let mergedEvents = null;
      if (importedEvents) {
        const eventMap = new Map((calendarEvents || []).map((event) => [event.id, event]));
        importedEvents.forEach((event) => eventMap.set(event.id, event));
        mergedEvents = Array.from(eventMap.values());
      }
      const writes = [
        saveKey("classIndex", mergedClasses),
        saveKey("studentIndex", mergedStudentIndex),
      ];
      for (const c of importedClasses) {
        const rec = bundle.records[c.id];
        if (!rec) continue;
        for (const [name, value] of Object.entries({ attendance: rec.attendance, quiz: rec.quiz, exam: rec.exam, fee: rec.fee })) {
          if (value === undefined || value === null) continue;
          const key = `${name}:${c.id}`;
          writes.push(saveKey(key, value));
        }
      }
      if (mergedEvents) {
        writes.push(saveKey("calendar:events", mergedEvents));
      }
      const results = await Promise.all(writes);
      if (results.some((ok) => !ok)) {
        setToast("部分備份資料寫入失敗，請確認網路後再試一次。");
        return false;
      }
      if (mergedEvents) setCalendarEvents(mergedEvents);
      setStudentIndex(mergedStudentIndex);
      setClasses(mergedClasses);
      setToast(`已從備份還原 ${importedClasses.length} 個班級${importedEvents ? `與 ${importedEvents.length} 個行事曆事件` : ""}。`);
      return true;
    } catch (e) {
      setToast("備份內容無法讀取，請確認檔案完整。");
      return false;
    }
  }
  async function handleImportFile(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      await importBundleText(text);
    } catch (e) {
      setToast("讀取失敗，可改用下方「貼上備份內容」。");
    }
  }
  function openClass(id, tab, date) {
    setReturnView(view);
    setSelectedId(id);
    setSelectedTab(tab || "attendance");
    if (date) setJumpDate(date);
    setView("detail");
  }
  function navigateClass(id, date) {
    setSelectedId(id);
    if (date) setJumpDate(date);
  }

  const knownSchools = Array.from(
    new Set(classes.flatMap((c) => (c.students || []).map((s) => s.school).filter(Boolean)))
  ).sort();

  const selectedClass = classes.find((c) => c.id === selectedId) || null;

  if (!ready) {
    return (
      <Shell>
        {classLoadFailed ? (
          <div className="load-error-screen">
            <div className="load-error-title">班級資料讀取失敗</div>
            <p>請確認網路後重試，資料沒有遺失。</p>
            <button type="button" className="load-error-btn" onClick={retryFailedLoads}>重新讀取</button>
          </div>
        ) : (
          <div className="loading">載入中…</div>
        )}
      </Shell>
    );
  }

  return (
    <Shell>
      <TopNav
        view={view}
        setView={setView}
        saveStatus={classIdxSave}
        backupOverdue={backupOverdue}
        onToggleBackup={() => setBackupOpen((v) => !v)}
      />
      {failedLoadCount > 0 && (
        <div className="load-error-banner" role="alert">
          <span>部分紀錄讀取失敗，這些紀錄暫停存檔以免覆蓋原資料，請先不要修改。</span>
          <button type="button" className="load-error-btn" onClick={retryFailedLoads}>重新讀取</button>
        </div>
      )}
      <Toast message={toast} onClose={() => setToast(null)} />
      {backupOpen && (
        <div className="view-pad" style={{ paddingBottom: 0 }}>
          <div className="form-card">
            <div className="form-title">資料備份</div>
            <div className="section-hint" style={{ marginBottom: 10 }}>建議定期匯出備份（含行事曆事件）。匯入時會覆蓋相同 ID 的班級，其他班級不受影響。</div>
            <div className="row-actions">
              <button className="btn-primary btn-sm" disabled={exporting} onClick={handleExport}>{exporting ? "匯出中…" : "匯出全部資料"}</button>
              <button className="btn-ghost btn-sm" onClick={() => fileInputRef.current && fileInputRef.current.click()}>選擇備份檔案</button>
              <input ref={fileInputRef} type="file" accept="application/json" style={{ display: "none" }} onChange={handleImportFile} />
            </div>
            <PasteImport onImport={importBundleText} />
          </div>
        </div>
      )}
      {backupOverdue && !backupOpen && (
        <div className="view-pad" style={{ paddingBottom: 0 }}>
          <div className="backup-warning">
            <span>
              {lastBackupAt === null ? "還沒有備份過資料。" : `已經 ${daysSinceBackup} 天沒有備份資料了。`}
              建議定期匯出，避免資料遺失。
            </span>
            <button className="btn-primary btn-sm" onClick={() => setBackupOpen(true)}>立即備份</button>
          </div>
        </div>
      )}
      {view === "today" && (
        <TodayView
          classes={classes.filter((c) => !c.archived)}
          onOpenClass={openClass}
          calendarEvents={allCalendarEvents}
          onAddCalendarEvent={addCalendarEvent}
          onDeleteCalendarEvent={removeCalendarEvent}
          onEditCalendarEvent={updateCalendarEvent}
          calendarReady={calendarReady}
          officialCalendarStatus={officialCalendarStatus}
          calendarSaveState={calendarSave}
          knownSchools={knownSchools}
        />
      )}
      {view === "classes" && (
        <ClassesView
          classes={classes}
          showArchived={showArchived}
          setShowArchived={setShowArchived}
          onOpenClass={(id) => openClass(id, "attendance")}
          onAddClass={addClass}
          onArchive={(id, archived) => updateClass(id, (c) => ({ ...c, archived }))}
          onDelete={deleteClass}
        />
      )}
      {view === "students" && <StudentOverview />}
      {view === "videos" && <LessonVideosView classes={classes.filter((c) => !c.archived)} studentIndex={studentIndex} />}
      {view === "detail" && selectedClass && (
        <ClassDetail
          cls={selectedClass}
          allClasses={classes.filter((c) => !c.archived)}
          onNavigateClass={navigateClass}
          tab={selectedTab}
          setTab={setSelectedTab}
          jumpDate={jumpDate}
          setJumpDate={setJumpDate}
          knownSchools={knownSchools}
          onBack={() => setView(returnView)}
          onUpdateClass={(updater) => updateClass(selectedClass.id, updater)}
          onArchive={(archived) => updateClass(selectedClass.id, (c) => ({ ...c, archived }))}
          onPurgeStudent={(studentId) => purgeStudentRecords(selectedClass.id, studentId, selectedClass.hasFee)}
          studentIndex={studentIndex}
        />
      )}
      <style>{CSS}</style>
    </Shell>
  );
}

function Shell({ children }) {
  return <div className="shell">{children}</div>;
}

function LessonVideosView({ classes, studentIndex }) {
  const [from, setFrom] = useState(() => twoCalendarMonthsAgo());
  const [to, setTo] = useState(() => todayStr());
  const [selectedClass, setSelectedClass] = useState("all");
  const [datasets, setDatasets] = useState({});
  const [status, setStatus] = useState("loading");
  const [rowStatus, setRowStatus] = useState({}); // row key -> { state: "saving" | "saved" | "error", message }
  /* Saving one link writes the whole class's attendance, so every save has to start from the
     newest SAVED copy. Saves of one class therefore run one after another, each building on
     what the one before it saved. (Starting from the page's state let a second save erase the
     first one while it was still in flight.) */
  const savedData = useRef({});
  const queues = useRef(new Map());
  const clearTimers = useRef(new Map());
  const classKey = classes.map((cls) => cls.id).join("|");

  useEffect(() => () => { clearTimers.current.forEach(clearTimeout); }, []);

  useEffect(() => {
    let cancelled = false;
    setStatus("loading");
    Promise.all(classes.map(async (cls) => [cls.id, await loadKey(`attendance:${cls.id}`, {})]))
      .then((pairs) => {
        if (cancelled) return;
        const loaded = Object.fromEntries(pairs);
        savedData.current = loaded;
        setDatasets(loaded);
        setStatus("ready");
      })
      .catch(() => { if (!cancelled) setStatus("error"); });
    return () => { cancelled = true; };
    // reload only when the list of classes really changes, not on every re-render of the parent
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [classKey]);

  const rows = useMemo(() => classes.flatMap((cls) => {
    if (selectedClass !== "all" && cls.id !== selectedClass) return [];
    const data = datasets[cls.id] || {};
    return Object.entries(data).filter(([date, day]) => date >= from && date <= to && day?.records && Object.values(day.records).some((value) => normalizeAttendanceStatus(value).some((item) => item === "請假" || item === "曠課"))).map(([date, day]) => {
      const absent = Object.entries(day.records || {}).filter(([, value]) => normalizeAttendanceStatus(value).some((item) => item === "請假" || item === "曠課"));
      return { cls, date, day, absent, key: `${cls.id}|${date}` };
    });
  }).sort((a, b) => b.date.localeCompare(a.date) || a.cls.name.localeCompare(b.cls.name, "zh-Hant")), [classes, datasets, selectedClass, from, to]);

  function showRowStatus(key, next) {
    clearTimeout(clearTimers.current.get(key));
    setRowStatus((current) => {
      if (next) return { ...current, [key]: next };
      const { [key]: removed, ...rest } = current;
      return rest;
    });
    if (next?.state === "saved") clearTimers.current.set(key, setTimeout(() => showRowStatus(key, null), 4000));
  }

  async function saveVideo(row, rawValue) {
    const check = normalizeVideoLink(rawValue);
    if (!check.ok) { showRowStatus(row.key, { state: "error", message: `${check.message}（尚未儲存）` }); return; }
    const classId = row.cls.id;
    const key = `attendance:${classId}`;
    showRowStatus(row.key, { state: "saving" });
    const task = async () => {
      const base = savedData.current[classId] || {};
      const day = { note: "", content: "", records: {}, ...(base[row.date] || {}) };
      const next = { ...base, [row.date]: { ...day, videoUrl: check.url } };
      const ok = await saveKey(key, next);
      if (!ok) { memoryCache.set(key, base); throw new Error("save failed"); }
      savedData.current = { ...savedData.current, [classId]: next };
      setDatasets((current) => ({ ...current, [classId]: next }));
    };
    const run = (queues.current.get(classId) || Promise.resolve()).catch(() => {}).then(task);
    queues.current.set(classId, run);
    try {
      await run;
      showRowStatus(row.key, { state: "saved" });
    } catch {
      showRowStatus(row.key, { state: "error", message: "儲存失敗，請確認網路後再試。" });
    }
  }

  return <div className="view-pad lesson-videos-view">
    <div className="section-head"><div><h2 className="page-title">上課影片</h2><div className="section-hint">請假、曠課紀錄；影片連結即該日的錄影連結。</div></div><span className="tag tag-muted">{rows.length} 筆</span></div>
    <div className="lesson-videos-toolbar"><label>開始日期<DateField value={from} onChange={setFrom} clearable placeholder="不限開始日" aria-label="開始日期" /></label><label>結束日期<DateField value={to} onChange={setTo} clearable placeholder="不限結束日" aria-label="結束日期" /></label><label>班級<select value={selectedClass} onChange={(e) => setSelectedClass(e.target.value)}><option value="all">全部班級</option>{classes.map((cls) => <option key={cls.id} value={cls.id}>{cls.name}</option>)}</select></label></div>
    {status === "loading" && <div className="empty-note">讀取中…</div>}
    {status === "error" && <div className="load-error-banner">讀取失敗，請重新整理。</div>}
    {status === "ready" && !rows.length && <div className="empty-note">此期間沒有缺課紀錄。</div>}
    {status === "ready" && rows.length > 0 && <div className="lesson-video-list">{rows.map((row) => <LessonVideoRow key={row.key} row={row} studentIndex={studentIndex} status={rowStatus[row.key]} onSave={saveVideo} />)}</div>}
  </div>;
}

function LessonVideoRow({ row, studentIndex, status, onSave }) {
  const savedUrl = row.day.videoUrl || "";
  const [value, setValue] = useState(savedUrl);
  useEffect(() => { setValue(savedUrl); }, [savedUrl]);
  const state = status?.state;
  const dirty = value.trim() !== savedUrl;
  const note = state === "saving" ? "儲存中…" : state === "saved" ? "✓ 已儲存" : state === "error" ? status.message : dirty ? "尚未儲存" : "";
  const safeSaved = /^https?:\/\//i.test(savedUrl) ? savedUrl : "";
  return <article className="lesson-video-card"><div className="lesson-video-card-head"><div><strong>{formatDisplay(row.date)}</strong><span>{row.cls.name}</span></div><span className={savedUrl ? "tag tag-good" : "tag tag-warn"}>{savedUrl ? "已填影片" : "尚未填寫"}</span></div><div className="lesson-video-students"><span>缺課學生：</span>{row.absent.map(([studentId, raw]) => { const student = row.cls.students.find((item) => item.id === studentId); const display = student ? studentDisplay(student, studentIndex, row.cls) : { name: studentId }; return <span className="lesson-video-student" key={studentId}>{display.name}（{normalizeAttendanceStatus(raw).filter((item) => item === "請假" || item === "曠課").join("、")}）</span>; })}</div><div className="lesson-video-form"><input type="url" value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onSave(row, value); } }} placeholder="貼上影片連結" /><button className="btn-primary btn-sm" disabled={state === "saving"} onClick={() => onSave(row, value)}>{state === "saving" ? "儲存中…" : state === "error" ? "重試" : "儲存連結"}</button>{safeSaved && <a href={safeSaved} target="_blank" rel="noreferrer">開啟影片</a>}<span className={`video-save-note${state ? ` video-save-${state}` : ""}`} role="status" aria-live="polite">{note}</span></div></article>;
}

/* ------------------------------------------------------------------ */
/* Top nav                                                              */
/* ------------------------------------------------------------------ */

function TopNav({ view, setView, saveStatus, backupOverdue, onToggleBackup }) {
  return (
    <header className="topnav">
      <div className="brand">
        <img className="brand-mark" src={`${import.meta.env.BASE_URL}app-icon.png`} alt="" aria-hidden="true" />
        <div>
          <div className="brand-text">教學紀錄</div>
        </div>
      </div>
      <nav className="nav-pills" aria-label="主要導覽">
        <button className={"pill nav-pill" + (view === "today" ? " pill-active" : "")} onClick={() => setView("today")}><CalendarDays size={15} />行事曆</button>
        <button className={"pill nav-pill" + (view === "classes" || view === "detail" ? " pill-active" : "")} onClick={() => setView("classes")}><Users size={15} />所有班級</button>
        <button className={"pill nav-pill" + (view === "students" ? " pill-active" : "")} onClick={() => setView("students")}><GraduationCap size={15} />學生總覽</button>
        <button className={"pill nav-pill" + (view === "videos" ? " pill-active" : "")} onClick={() => setView("videos")}><Video size={15} />上課影片</button>
      </nav>
      <div className="topnav-actions">
        <SaveIndicator status={saveStatus.status} onRetry={saveStatus.retry} />
        <button className={"pill utility-pill" + (backupOverdue ? " pill-warning" : "")} onClick={onToggleBackup} title="資料備份">備份{backupOverdue ? " · 待處理" : ""}</button>
        <button className="pill utility-pill logout-pill" onClick={() => signOut(auth)} title="登出">登出</button>
      </div>
    </header>
  );
}

/* ------------------------------------------------------------------ */
/* Today (date/calendar) view                                          */
/* ------------------------------------------------------------------ */

function MonthCalendar({ selected, onSelect, classes, hasSession, calendarEvents, onAddEvent, knownSchools, calendarSaveState }) {
  const selDate = fromDateStr(selected);
  const [viewMode, setViewMode] = useState("month");
  const [viewYear, setViewYear] = useState(selDate.getFullYear());
  const [viewMonth, setViewMonth] = useState(selDate.getMonth());
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    if (viewMode === "week") return;
    if (selDate.getFullYear() !== viewYear || selDate.getMonth() !== viewMonth) {
      setViewYear(selDate.getFullYear());
      setViewMonth(selDate.getMonth());
    }
  }, [selected, viewMode]);

  const startWeekday = new Date(viewYear, viewMonth, 1).getDay();
  const gridStart = new Date(viewYear, viewMonth, 1 - startWeekday);
  const monthCells = Array.from({ length: 42 }, (_, i) => {
    const d = new Date(gridStart);
    d.setDate(gridStart.getDate() + i);
    return d;
  });
  const weekStart = new Date(selDate);
  weekStart.setDate(selDate.getDate() - selDate.getDay());
  const weekCells = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekStart);
    d.setDate(weekStart.getDate() + i);
    return d;
  });

  function changeMonth(delta) {
    let m = viewMonth + delta;
    let y = viewYear;
    if (m < 0) { m = 11; y -= 1; }
    if (m > 11) { m = 0; y += 1; }
    setViewMonth(m);
    setViewYear(y);
  }
  function changeWeek(delta) {
    onSelect(addDays(selected, delta * 7));
  }
  function selectToday() {
    const value = todayStr();
    onSelect(value);
    const d = fromDateStr(value);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
  }
  function dayData(ds) {
    return {
      dayClasses: classes.filter((c) => hasSession(c, ds)),
      dayEvents: eventsOnDate(calendarEvents, ds),
    };
  }
  function renderMonthCell(d, i) {
    const ds = toDateStr(d);
    const inMonth = d.getMonth() === viewMonth;
    const { dayClasses, dayEvents } = dayData(ds);
    const hasHoliday = dayEvents.some((event) => event.type === "nationalHoliday");
    const isToday = ds === todayStr();
    const isSelected = ds === selected;
    return (
      <button key={i} className={"calendar-cell" + (inMonth ? "" : " calendar-cell-out") + (hasHoliday ? " calendar-cell-holiday" : "") + (isSelected ? " calendar-cell-selected" : "") + (isToday ? " calendar-cell-today" : "")} onClick={() => onSelect(ds)} title={dayEvents.length ? dayEvents.map((event) => event.title).join("、") : formatDisplay(ds)} aria-label={formatDisplay(ds) + (dayEvents.length ? "：" + dayEvents.map((event) => event.title).join("、") : "")}>
        <span className="calendar-cell-topline"><span className="calendar-cell-num">{d.getDate()}</span>{isToday && <span className="today-badge">今天</span>}</span>
        {dayClasses.length > 0 && <span className="calendar-cell-dots">{dayClasses.slice(0, 4).map((c) => <span key={c.id} className="dot" style={{ background: colorForClass(c.id) }} />)}</span>}
        {dayEvents.length > 0 && <span className="calendar-cell-event-labels">
          {dayEvents.slice(0, 2).map((event) => {
            const dates = eventDates(event);
            const continuous = isContinuousEvent(event);
            const isStart = dates[0] === ds;
            const isEnd = dates[dates.length - 1] === ds;
            const meta = eventTypeMeta(event.type);
            return <span key={event.id} className={"calendar-event-label" + (continuous ? " calendar-event-label-range" : " calendar-event-label-scattered") + (isStart ? " calendar-event-label-start" : "") + (isEnd ? " calendar-event-label-end" : "")} style={{ color: meta.color, borderColor: meta.color, backgroundColor: event.type === "nationalHoliday" ? "#FFE8E3" : "var(--paper)" }}>{event.title}</span>;
          })}
          {dayEvents.length > 2 && <span className="calendar-event-more">+{dayEvents.length - 2}</span>}
        </span>}
      </button>
    );
  }
  function renderWeekCell(d) {
    const ds = toDateStr(d);
    const { dayClasses, dayEvents } = dayData(ds);
    const isToday = ds === todayStr();
    const isSelected = ds === selected;
    return (
      <button key={ds} className={"week-column" + (isSelected ? " week-column-selected" : "") + (isToday ? " week-column-today" : "")} onClick={() => onSelect(ds)}>
        <div className="week-column-head"><span>{weekdayLabel(d.getDay())}</span><strong>{fmtDateShort(ds, { weekday: false })}</strong>{isToday && <em>今天</em>}</div>
        <div className="week-column-body">
          {dayEvents.length === 0 && dayClasses.length === 0 && <span className="week-empty">無排程</span>}
          {dayEvents.map((event) => { const meta = eventTypeMeta(event.type); return <span key={event.id} className="week-event" style={{ borderLeftColor: meta.color, background: event.type === "nationalHoliday" ? "#FFF0EB" : "#F5F2FF" }}><b>{event.title}</b><small>{event.schools?.length ? event.schools.join("、") : meta.label}</small></span>; })}
          {dayClasses.map((c) => <span key={c.id} className="week-class" style={{ borderLeftColor: colorForClass(c.id) }}><b>{c.name}</b><small>{getSessionInfo(c, ds).time || "課堂"} · {activeStudentCount(c)} 人</small></span>)}
        </div>
      </button>
    );
  }

  const title = viewMode === "month"
    ? viewYear + " 年 " + (viewMonth + 1) + " 月"
    : weekCells[0].getFullYear() + " 年 " + (weekCells[0].getMonth() + 1) + " 月 " + weekCells[0].getDate() + " 日起的一週";

  return (
    <div className={"calendar calendar-shell calendar-view-" + viewMode}>
      <div className="calendar-header">
        <div className="calendar-title-group">
          <IconBtn title={viewMode === "month" ? "上個月" : "上一週"} onClick={() => viewMode === "month" ? changeMonth(-1) : changeWeek(-1)}><ChevronLeft size={18} /></IconBtn>
          <div className="calendar-title">{title}</div>
          <IconBtn title={viewMode === "month" ? "下個月" : "下一週"} onClick={() => viewMode === "month" ? changeMonth(1) : changeWeek(1)}><ChevronRight size={18} /></IconBtn>
        </div>
        <div className="calendar-header-actions">
          <button type="button" className="btn-ghost btn-sm calendar-today-button" onClick={selectToday}>回到今天</button>
          <div className="calendar-view-switch" role="group" aria-label="行事曆檢視方式">
            <button type="button" className={viewMode === "month" ? "active" : ""} onClick={() => setViewMode("month")}>月曆</button>
            <button type="button" className={viewMode === "week" ? "active" : ""} onClick={() => setViewMode("week")}>週曆</button>
          </div>
          <SaveIndicator status={calendarSaveState.status} onRetry={calendarSaveState.retry} />
          <button type="button" className="btn-primary btn-sm" onClick={() => setAdding((value) => !value)}>{adding ? "取消新增" : "新增事件"}</button>
        </div>
      </div>
      {adding && <CalendarEventForm date={selected} knownSchools={knownSchools} onCancel={() => setAdding(false)} onCreate={(event) => { onAddEvent(event); setAdding(false); }} />}
      {viewMode === "month" ? <>
        <div className="calendar-weekdays">{WEEKDAY_FULL.map((w) => <div key={w} className="calendar-wd">{w}</div>)}</div>
        <div className="calendar-grid">{monthCells.map(renderMonthCell)}</div>
      </> : <div className="week-grid">{weekCells.map(renderWeekCell)}</div>}
    </div>
  );
}

function CalendarEventsPanel({ date, events, onDelete, onEdit, knownSchools }) {
  const [editingId, setEditingId] = useState(null);
  const dayEvents = eventsOnDate(events, date);

  return (
    <div className="calendar-events-panel">
      <div className="calendar-events-heading">
        <div className="section-label calendar-events-title">{formatDisplay(date)} 的行事</div>
        {dayEvents.length > 0 && <span className="calendar-events-count">{dayEvents.length} 項</span>}
      </div>
      {dayEvents.length === 0 ? (
        <div className="empty-note">尚無節日或事件</div>
      ) : (
        <div className="calendar-event-list">
          {dayEvents.map((event) => {
            const meta = eventTypeMeta(event.type);
            const dates = eventDates(event);
            const schools = event.schools?.length ? event.schools : (event.school ? [event.school] : []);
            if (editingId === event.id) {
              return <CalendarEventForm key={event.id} date={date} initialEvent={event} knownSchools={knownSchools} onCancel={() => setEditingId(null)} onCreate={(updated) => { onEdit(event.id, updated); setEditingId(null); }} />;
            }
            return (
              <div className={`calendar-event-row${event.note ? " has-note" : ""}`} key={event.id} title={dates.length > 1 ? `共 ${dates.length} 天` : event.title}>
                <span className="event-dot event-dot-large" style={{ background: meta.color }} />
                <div className="calendar-event-body">
                  <span className="calendar-event-name">{event.title}</span>
                  {schools.length > 0 && <span className="calendar-event-schools">{schools.join("、")}</span>}
                  {event.note && <span className="calendar-event-note">{event.note}</span>}
                </div>
                {dates.length > 1 && <span className="calendar-event-duration">{dates.length}日</span>}
                {!event.readOnly && <button type="button" className="btn-ghost btn-xs" onClick={() => setEditingId(event.id)}>編輯</button>}
                {!event.readOnly && <ConfirmDelete label="刪除這個事件？" onConfirm={() => onDelete(event.id)} />}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function CalendarEventForm({ date, initialEvent, knownSchools, onCancel, onCreate }) {
  const initialDates = eventDates(initialEvent || { date });
  const [dateInput, setDateInput] = useState(initialDates[0] || date);
  const [rangeEndDate, setRangeEndDate] = useState(initialDates[initialDates.length - 1] || date);
  const [selectedDates, setSelectedDates] = useState(initialDates.length ? initialDates : [date]);
  const [title, setTitle] = useState(initialEvent?.title || "");
  const [type, setType] = useState(initialEvent?.type || "schoolExam");
  const [schools, setSchools] = useState(initialEvent?.schools?.length ? initialEvent.schools : (initialEvent?.school ? [initialEvent.school] : []));
  const [note, setNote] = useState(initialEvent?.note || "");

  function addDates(dates) {
    setSelectedDates((current) => [...new Set([...current, ...dates].filter(Boolean))].sort());
  }

  function addSingleDate() {
    addDates([dateInput]);
  }

  function addDateRange() {
    if (!dateInput || !rangeEndDate || rangeEndDate < dateInput) return;
    addDates(eventDates({ date: dateInput, endDate: rangeEndDate }));
  }

  function removeDate(value) {
    if (selectedDates.length === 1) return;
    setSelectedDates((current) => current.filter((item) => item !== value));
  }

  function submit() {
    const cleanTitle = title.trim();
    if (!cleanTitle || selectedDates.length === 0) return;
    onCreate({ date: selectedDates[0], endDate: selectedDates[selectedDates.length - 1], dates: selectedDates, title: cleanTitle, type, schools, note, source: "手動建立" });
  }

  return (
    <div className="form-card calendar-event-form">
      <div className="form-grid">
        <label className="field"><span>事件名稱</span><input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="例：第一次段考" autoFocus /></label>
        <label className="field"><span>類型</span><select value={type} onChange={(e) => setType(e.target.value)}>{["schoolExam", "fieldTrip", "majorExam", "other"].map((value) => <option value={value} key={value}>{eventTypeMeta(value).label}</option>)}</select></label>
        <div className="field calendar-date-picker-field"><span>加入日期</span><div className="calendar-date-picker-row"><DateField value={dateInput} onChange={setDateInput} aria-label="加入日期" /><button type="button" className="btn-ghost btn-sm" onClick={addSingleDate}>加入單日</button></div></div>
        <div className="field calendar-date-picker-field"><span>加入連續區間</span><div className="calendar-date-picker-row"><DateField min={dateInput} value={rangeEndDate} onChange={setRangeEndDate} placeholder="選擇結束日期" aria-label="連續區間的結束日期" /><button type="button" className="btn-ghost btn-sm" disabled={!dateInput || !rangeEndDate || rangeEndDate < dateInput} onClick={addDateRange}>加入區間</button></div></div>
        <div className="field calendar-schools-field"><span>適用學校（可複選）</span><details className="school-multi-picker"><summary>{schools.length ? `已選 ${schools.length} 所學校` : "全部學校"}</summary><div className="school-multi-options">{(knownSchools || []).length === 0 ? <span className="section-hint">目前沒有可選學校</span> : (knownSchools || []).map((name) => <label key={name}><input type="checkbox" checked={schools.includes(name)} onChange={() => setSchools((current) => current.includes(name) ? current.filter((item) => item !== name) : [...current, name])} />{name}</label>)}</div></details></div>
        <label className="field calendar-event-note-field"><span>備註（選填）</span><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="例：以學校公告為準" /></label>
      </div>
      <div className="calendar-selected-dates"><span className="calendar-selected-dates-label">已選 {selectedDates.length} 日</span>{selectedDates.map((value) => <span className="calendar-date-chip" key={value}>{fmtDateShort(value)}<button type="button" aria-label={`移除 ${fmtDateShort(value)}`} onClick={() => removeDate(value)} disabled={selectedDates.length === 1}><X size={11} /></button></span>)}</div>
      <div className="form-actions">
        <button type="button" className="btn-ghost" onClick={onCancel}>取消</button>
        <button type="button" className="btn-primary" disabled={!title.trim() || selectedDates.length === 0} onClick={submit}>儲存事件</button>
      </div>
    </div>
  );
}

function TodayView({ classes, onOpenClass, calendarEvents, onAddCalendarEvent, onDeleteCalendarEvent, onEditCalendarEvent, calendarReady, officialCalendarStatus, calendarSaveState, knownSchools }) {
  const [selected, setSelected] = useState(todayStr());
  const [attendanceMap, setAttendanceMap] = useState({});
  const classIdsKey = classes.map((c) => c.id).join(",");
  const { retryToken } = useLoadErrors();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const entries = await Promise.all(classes.map(async (c) => {
        if (memoryCache.has("attendance:" + c.id)) return [c.id, memoryCache.get("attendance:" + c.id)];
        try { return [c.id, await loadKey("attendance:" + c.id, {})]; }
        catch { return [c.id, {}]; }
      }));
      if (!cancelled) setAttendanceMap(Object.fromEntries(entries));
    })();
    return () => { cancelled = true; };
  }, [classIdsKey, retryToken]);

  function hasSession(cls, dateStr) { return isSessionDay(cls, dateStr, attendanceMap[cls.id]); }
  const matches = classes.filter((c) => hasSession(c, selected)).map((c) => ({ c, time: getSessionInfo(c, selected).time })).sort((a, b) => parseTimeMinutes(a.time) - parseTimeMinutes(b.time));
  const selectedDayEvents = eventsOnDate(calendarEvents, selected);
  const studentTotal = classes.reduce((sum, cls) => sum + activeStudentCount(cls), 0);
  const courseCount = matches.length;
  const eventCount = selectedDayEvents.length;

  return (
    <div className="view-pad today-page">
      <section className="today-head" aria-label="當日摘要">
        <h1>{formatDisplay(selected)}</h1>
        <div className="today-summary"><span>課程<b>{courseCount}</b>班</span><span>學生<b>{studentTotal}</b>人</span>{eventCount > 0 && <span>事件<b>{eventCount}</b>項</span>}</div>
      </section>
      <MonthCalendar selected={selected} onSelect={setSelected} classes={classes} hasSession={hasSession} calendarEvents={calendarEvents} onAddEvent={onAddCalendarEvent} knownSchools={knownSchools} calendarSaveState={calendarSaveState} />
      {selectedDayEvents.length > 0 && <CalendarEventsPanel date={selected} events={calendarEvents} onDelete={onDeleteCalendarEvent} onEdit={onEditCalendarEvent} knownSchools={knownSchools} />}
      <div className="section-heading-row"><div className="section-label">上課班級</div><span className="section-count">{courseCount} 班</span></div>
      {matches.length === 0 && <div className="empty-note empty-note-card">當日沒有課程。</div>}
      <div className="card-list">{matches.map(({ c, time }) => (
        <button key={c.id} className="class-card class-card-vivid" onClick={() => onOpenClass(c.id, "attendance", selected)}>
          <div className="class-card-ribbon" style={{ background: colorForClass(c.id) }} />
          <div className="class-card-body"><div className="class-card-title">{c.name}</div><div className="class-card-sub">{c.subject}{c.grade ? " · " + c.grade : ""} · {activeStudentCount(c)} 人</div></div>
          {time && <div className="class-card-time"><Clock size={13} /> {time}</div>}<ChevronRight size={18} color="#8792A2" />
        </button>
      ))}</div>
      {classes.length === 0 && <div className="empty-state">尚無班級，請至「所有班級」新增。</div>}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Classes list / management view                                      */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* Classes list / management view                                      */
/* ------------------------------------------------------------------ */

function ClassesView({ classes, showArchived, setShowArchived, onOpenClass, onAddClass, onArchive, onDelete }) {
  const [creating, setCreating] = useState(false);

  const list = classes
    .filter((c) => !!c.archived === showArchived)
    .map((c) => ({ c, next: nextSessionInfo(c, todayStr()) }))
    .sort((a, b) => {
      if (a.next.daysUntil !== b.next.daysUntil) return a.next.daysUntil - b.next.daysUntil;
      return parseTimeMinutes(a.next.startTime) - parseTimeMinutes(b.next.startTime);
    })
    .map((x) => x.c);

  return (
    <div className="view-pad">
      <div className="row-between">
        <div className="nav-pills nav-pills-sub">
          <button className={"pill pill-sm" + (!showArchived ? " pill-active" : "")} onClick={() => setShowArchived(false)}>進行中</button>
          <button className={"pill pill-sm" + (showArchived ? " pill-active" : "")} onClick={() => setShowArchived(true)}>已封存</button>
        </div>
        <div className="row-actions">
          {!showArchived && (
            <button className="btn-primary btn-sm" onClick={() => setCreating(true)}><Plus size={16} /> 新增班級</button>
          )}
        </div>
      </div>

      {creating && (
        <NewClassForm onCancel={() => setCreating(false)} onCreate={(cls) => { onAddClass(cls); setCreating(false); }} />
      )}

      <div className="card-list" style={{ marginTop: 12 }}>
        {list.map((c) => (
          <div key={c.id} className="class-card class-card-static">
            <div className="class-card-dot" style={{ background: colorForClass(c.id) }} />
            <button className="class-card-body class-card-clickable" onClick={() => onOpenClass(c.id)}>
              <div className="class-card-title">{c.name}</div>
              <div className="class-card-sub">{c.subject}{c.grade ? ` · ${c.grade}` : ""} · {activeStudentCount(c)} 人 · {scheduleSummary(c)}</div>
            </button>
            <div className="row-actions">
              <IconBtn title={showArchived ? "還原" : "封存"} onClick={() => onArchive(c.id, !showArchived)}>
                {showArchived ? <ArchiveRestore size={16} /> : <Archive size={16} />}
              </IconBtn>
              {showArchived && (
                <ConfirmDelete title="永久刪除" label={`確定永久刪除「${c.name}」？`} onConfirm={() => onDelete(c.id)} />
              )}
            </div>
          </div>
        ))}
        {list.length === 0 && <div className="empty-note">{showArchived ? "沒有已封存的班級。" : "沒有進行中的班級。"}</div>}
      </div>
    </div>
  );
}

/* Fallback for importing a backup when the OS file picker doesn't
   behave inside a mobile in-app browser: paste the raw JSON text
   instead of picking a file. */
function PasteImport({ onImport }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!text.trim() || busy) return;
    setBusy(true);
    const ok = await onImport(text);
    setBusy(false);
    if (ok) { setText(""); setOpen(false); }
  }

  if (!open) {
    return <button className="btn-ghost btn-xs" style={{ marginTop: 8 }} onClick={() => setOpen(true)}>改用貼上備份內容</button>;
  }
  return (
    <div style={{ marginTop: 10 }}>
      <div className="section-hint" style={{ marginBottom: 6 }}>貼上備份檔（.json）的全部內容：</div>
      <textarea className="journal-textarea" style={{ width: "100%", minHeight: 100 }} value={text} onChange={(e) => setText(e.target.value)} placeholder="貼上備份 JSON 內容…" />
      <div className="form-actions">
        <button className="btn-ghost" onClick={() => { setOpen(false); setText(""); }}>取消</button>
        <button className="btn-primary" disabled={busy} onClick={submit}>{busy ? "匯入中…" : "匯入這段內容"}</button>
      </div>
    </div>
  );
}

function NewClassForm({ onCancel, onCreate }) {
  const [name, setName] = useState("");
  const [subject, setSubject] = useState("");
  const [grade, setGrade] = useState("");
  const [hasFee, setHasFee] = useState(false);
  const [subjectsText, setSubjectsText] = useState("");

  function submit() {
    if (!name.trim()) return;
    const subjects = subjectsText.split(/[,，、]/).map((s) => s.trim()).filter(Boolean);
    onCreate({
      id: genId(), name: name.trim(), subject: subject.trim(), grade: grade.trim(), hasFee, subjects,
      archived: false, students: [], scheduleRules: [], overrides: [],
    });
  }

  return (
    <div className="form-card">
      <div className="form-title">新增班級</div>
      <div className="form-grid">
        <label className="field"><span>班級名稱</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder="例：高一物化" /></label>
        <label className="field"><span>科目</span><input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="例：物理化學" /></label>
        <label className="field"><span>年級</span><input value={grade} onChange={(e) => setGrade(e.target.value)} placeholder="例：高一" /></label>
        <label className="field"><span>分科目（選填，以逗號分隔）</span><input value={subjectsText} onChange={(e) => setSubjectsText(e.target.value)} placeholder="例：物理,化學" /></label>
        <label className="field field-checkbox">
          <input type="checkbox" checked={hasFee} onChange={(e) => setHasFee(e.target.checked)} />
          <span>記錄收費</span>
        </label>
      </div>
      <div className="form-actions">
        <button className="btn-ghost" onClick={onCancel}>取消</button>
        <button className="btn-primary" onClick={submit}>建立班級</button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Class detail                                                        */
/* ------------------------------------------------------------------ */

function ClassDetail({ cls, allClasses, onNavigateClass, tab, setTab, jumpDate, setJumpDate, knownSchools, studentIndex, onBack, onUpdateClass, onArchive, onPurgeStudent }) {
  const tabs = [
    { id: "attendance", label: "出缺勤", icon: ClipboardList },
    { id: "quiz", label: "平時考", icon: CircleDot },
    { id: "exam", label: "段考", icon: GraduationCap },
    ...(cls.hasFee ? [{ id: "fee", label: "收費", icon: Wallet }] : []),
    { id: "roster", label: "學生與課表", icon: Settings2 },
  ];

  const prevAdj = getAdjacentClass(cls, allClasses, -1, jumpDate);
  const nextAdj = getAdjacentClass(cls, allClasses, 1, jumpDate);

  function goAdjacent(adj) {
    if (!adj) return;
    onNavigateClass(adj.cls.id, adj.date);
  }

  return (
    <div className={"view-pad" + (tab === "attendance" ? " view-pad-attendance" : "")}>
      <div className="detail-header">
        <IconBtn onClick={onBack} title="返回"><ArrowLeft size={18} /></IconBtn>
        <IconBtn onClick={() => goAdjacent(prevAdj)} disabled={!prevAdj} title={prevAdj ? `上一個上課班級：${prevAdj.cls.name}` : "沒有其他班級"}><ChevronLeft size={18} /></IconBtn>
        <div className="detail-title-wrap">
          <div className="detail-title">{cls.name}</div>
          <div className="detail-sub">{cls.subject}{cls.grade ? ` · ${cls.grade}` : ""}</div>
          <div className="detail-schedule">
            {scheduleLines(cls).map((line, i) => (
              <div className="detail-schedule-line" key={i}>
                <span className="detail-schedule-day">{line.day}</span>
                {line.time && <span className="detail-schedule-time">{line.time}</span>}
              </div>
            ))}
          </div>
        </div>
        <IconBtn onClick={() => goAdjacent(nextAdj)} disabled={!nextAdj} title={nextAdj ? `下一個上課班級：${nextAdj.cls.name}` : "沒有其他班級"}><ChevronRight size={18} /></IconBtn>
        <IconBtn title={cls.archived ? "取消封存" : "封存班級"} onClick={() => onArchive(!cls.archived)}>
          {cls.archived ? <ArchiveRestore size={16} /> : <Archive size={16} />}
        </IconBtn>
      </div>

      <div className="tabbar">
        {tabs.map((t) => (
          <button key={t.id} className={"tab" + (tab === t.id ? " tab-active" : "")} onClick={() => setTab(t.id)}>
            <t.icon size={15} />{t.label}
          </button>
        ))}
      </div>

      <div style={{ display: tab === "attendance" ? "block" : "none" }}>
        <AttendanceTab key={cls.id + ":attendance"} cls={cls} date={jumpDate} setDate={setJumpDate} onUpdateClass={onUpdateClass} studentIndex={studentIndex} />
      </div>
      <div style={{ display: tab === "quiz" ? "block" : "none" }}>
        <AssessmentTab key={cls.id + ":quiz"} cls={cls} storageKeyName={`quiz:${cls.id}`} unitLabel="平時考" withSegment withRank={false} />
      </div>
      <div style={{ display: tab === "exam" ? "block" : "none" }}>
        <AssessmentTab key={cls.id + ":exam"} cls={cls} storageKeyName={`exam:${cls.id}`} unitLabel="段考" withSegment={false} withRank />
      </div>
      {cls.hasFee && (
        <div style={{ display: tab === "fee" ? "block" : "none" }}>
          <FeeTab key={cls.id + ":fee"} cls={cls} />
        </div>
      )}
      <div style={{ display: tab === "roster" ? "block" : "none" }}>
        <RosterTab key={cls.id + ":roster"} cls={cls} knownSchools={knownSchools} studentIndex={studentIndex} onUpdateClass={onUpdateClass} onPurgeStudent={onPurgeStudent} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Attendance tab                                                       */
/* ------------------------------------------------------------------ */

function AttendanceStatusChips({ value, compact = false }) {
  const statuses = normalizeAttendanceStatus(value);
  if (!statuses.length) return <span className="status-empty">—</span>;
  return (
    <span className={"status-chip-list" + (compact ? " status-chip-list-compact" : "")}>
      {statuses.map((status) => {
        const style = STATUS_STYLE[status];
        return <span key={status} className="status-chip" style={{ background: style?.bg || "#EEEEEC", color: style?.fg || "#71757A", borderColor: style?.bd || "#D9D9D5" }}>{style?.short || status}</span>;
      })}
    </span>
  );
}

function AttendanceStatusEditor({ studentName, value, onChange, onSave, onClear, onCancel, anomalyReason = "" }) {
  const statuses = normalizeAttendanceStatus(value);
  return (
    <div className="attendance-editor-panel" role="dialog" aria-label={`${studentName}出缺勤紀錄編輯`}>
      <div className="attendance-editor-heading">
        <div><strong>{studentName}</strong><span>修改出缺勤</span></div>
        <button type="button" className="icon-btn" onClick={onCancel} title="關閉編輯" aria-label="關閉編輯"><X size={15} /></button>
      </div>
      {anomalyReason && <div className="attendance-editor-warning"><strong>這筆資料被判定為異常：{anomalyReason}</strong><span>沒有「停班」狀態。停班設定正確時請清除此筆紀錄；判定有誤才改選狀態。</span></div>}
      <div className="attendance-editor-options">
        {ATTENDANCE_STATUSES.map((status) => {
          const isModifier = ATTENDANCE_MODIFIER_STATUSES.includes(status);
          const active = statuses.includes(status);
          const disabled = isModifier && !statuses.includes("出席");
          const style = STATUS_STYLE[status];
          return (
            <button
              type="button"
              key={status}
              className={"attendance-editor-status" + (active ? " is-active" : "")}
              style={active ? { background: style.bg, color: style.fg, borderColor: style.bd } : {}}
              disabled={disabled}
              onClick={() => onChange(toggleAttendanceStatus(statuses, status))}
              title={disabled ? "只有出席時可以選遲到或早退" : `${active ? "取消" : "選擇"}${status}`}
            >
              {isModifier ? "＋" : ""}{status}
            </button>
          );
        })}
      </div>
      <div className="attendance-editor-hint">狀態擇一；遲到、早退僅限出席時加註。</div>
      <div className="form-actions attendance-editor-actions">
        <button type="button" className={anomalyReason ? "btn-danger btn-sm" : "btn-ghost btn-xs"} onClick={onClear}>{anomalyReason ? "清除這筆異常紀錄" : "清除紀錄"}</button>
        <span />
        <button type="button" className="btn-ghost btn-xs" onClick={onCancel}>取消</button>
        <button type="button" className="btn-primary btn-sm" onClick={() => onSave(serializeAttendanceStatus(statuses))}>儲存</button>
      </div>
    </div>
  );
}

function AttendanceTab({ cls, date, setDate, onUpdateClass, studentIndex }) {
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [addTime, setAddTime] = useState("");
  const [viewMode, setViewMode] = useState("single");
  const [editingCell, setEditingCell] = useState(null);
  const [journalDraft, setJournalDraft] = useState({ content: "", note: "", videoUrl: "" });
  const [videoLinkError, setVideoLinkError] = useState("");
  const [videoSaveWatch, setVideoSaveWatch] = useState(false); // show the save result next to the link box after it was changed
  const storageKeyName = `attendance:${cls.id}`;
  const [data, setData, ready] = useCachedStore(storageKeyName, {});

  const saveState = useDebouncedSave(data, storageKeyName, ready);

  const dayData = { note: "", content: "", records: {}, ...(data[date] || {}) };
  const journalTimer = useRef(null);
  const pendingJournalRef = useRef(null);

  function commitJournalValues(targetDate, fields) {
    if (!targetDate || !fields || !Object.keys(fields).length) return;
    setData((prev) => {
      const currentDay = { note: "", content: "", records: {}, ...(prev[targetDate] || {}) };
      const nextDay = { ...currentDay, ...fields };
      const next = { ...prev };
      if (!nextDay.note && !nextDay.content && !nextDay.videoUrl && Object.keys(nextDay.records || {}).length === 0) {
        delete next[targetDate];
      } else {
        next[targetDate] = nextDay;
      }
      return next;
    });
  }

  function flushPendingJournal() {
    if (journalTimer.current) {
      clearTimeout(journalTimer.current);
      journalTimer.current = null;
    }
    const pending = pendingJournalRef.current;
    pendingJournalRef.current = null;
    if (pending) commitJournalValues(pending.date, pending.fields);
  }

  useEffect(() => {
    setJournalDraft({ content: dayData.content || "", note: dayData.note || "", videoUrl: dayData.videoUrl || "" });
    setVideoLinkError("");
    setVideoSaveWatch(false);
    return () => { flushPendingJournal(); };
    // 只在切換日期或初次載入時同步，避免每次輸入都被資料狀態覆蓋。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, ready]);
  const session = getSessionInfo(cls, date);
  const isSession = isSessionDay(cls, date, data);
  const boundary = earliestScheduledDate(cls, Object.keys(data).filter((k) => hasSessionRecord(data, k)));
  const atStart = !!(boundary && date <= boundary);

  function setDay(updater) {
    setData((prev) => {
      const base = { note: "", content: "", records: {}, ...(prev[date] || {}) };
      if (!base.records) base.records = {};
      return { ...prev, [date]: updater(base) };
    });
  }
  function saveRecord(dateStr, studentId, value) {
    setData((prev) => {
      const currentDay = { note: "", content: "", records: {}, ...(prev[dateStr] || {}) };
      const records = { ...(currentDay.records || {}) };
      if (value === "" || (Array.isArray(value) && value.length === 0)) delete records[studentId];
      else records[studentId] = value;
      const nextDay = { ...currentDay, records };
      const next = { ...prev };
      if (!nextDay.note && !nextDay.content && !nextDay.videoUrl && Object.keys(records).length === 0) delete next[dateStr];
      else next[dateStr] = nextDay;
      return next;
    });
  }
  function setStatusFor(studentId, value) {
    const wholeDayStatus = value === "延課" || value === "假期";
    if (wholeDayStatus) {
      setDay((d) => ({
        ...d,
        records: Object.fromEntries(
          cls.students.filter((s) => isStudentOnAttendanceList(s, date, data)).map((s) => [s.id, value])
        ),
      }));
      onUpdateClass((c) => {
        const overrides = (c.overrides || []).filter((o) => o.date !== date);
        overrides.push({ date, action: "cancel", note: value, time: "" });
        return { ...c, overrides };
      });
      return;
    }
    const nextStatuses = value ? toggleAttendanceStatus(dayData.records[studentId], value) : [];
    saveRecord(date, studentId, serializeAttendanceStatus(nextStatuses));
    // if this date was auto-cancelled by a whole-day status, clear that
    // override now that someone has a normal, real attendance status.
    onUpdateClass((c) => {
      const existing = (c.overrides || []).find((o) => o.date === date);
      if (existing && existing.action === "cancel" && (existing.note === "延課" || existing.note === "假期")) {
        return { ...c, overrides: c.overrides.filter((o) => o.date !== date) };
      }
      return c;
    });
  }
  function markStopped(studentId) {
    onUpdateClass((c) => ({ ...c, students: c.students.map((s) => (s.id === studentId ? { ...s, endDate: date, resumeDate: "" } : s)) }));
  }
  useEffect(() => {
    if (!videoSaveWatch || saveState.status !== "saved") return undefined;
    const timer = setTimeout(() => setVideoSaveWatch(false), 4000);
    return () => clearTimeout(timer);
  }, [videoSaveWatch, saveState.status]);
  function handleJournalTextChange(field, nextValue) {
    setJournalDraft((draft) => ({ ...draft, [field]: nextValue }));
    const prevPending = pendingJournalRef.current;
    const fields = prevPending && prevPending.date === date ? { ...prevPending.fields, [field]: nextValue } : { [field]: nextValue };
    pendingJournalRef.current = { date, fields };
    if (journalTimer.current) clearTimeout(journalTimer.current);
    journalTimer.current = setTimeout(() => { flushPendingJournal(); }, 350);
  }
  function saveJournalField(field) {
    let value = journalDraft[field] || "";
    if (field === "videoUrl") {
      const check = normalizeVideoLink(value);
      if (!check.ok) { setVideoLinkError(check.message); return; } // keep the last saved link, say why
      setVideoLinkError("");
      value = check.url;
      if (value !== journalDraft.videoUrl) setJournalDraft((draft) => ({ ...draft, videoUrl: value }));
      if (value !== (dayData.videoUrl || "")) setVideoSaveWatch(true);
      commitJournalValues(date, { videoUrl: value });
      return;
    }
    if (pendingJournalRef.current?.date === date) {
      const rest = { ...pendingJournalRef.current.fields };
      delete rest[field];
      pendingJournalRef.current = Object.keys(rest).length ? { date, fields: rest } : null;
      if (!pendingJournalRef.current && journalTimer.current) {
        clearTimeout(journalTimer.current);
        journalTimer.current = null;
      }
    }
    commitJournalValues(date, { [field]: value });
  }
  function confirmCancel() {
    onUpdateClass((c) => {
      const overrides = (c.overrides || []).filter((o) => o.date !== date);
      overrides.push({ date, action: "cancel", note: cancelReason, time: "" });
      return { ...c, overrides };
    });
    setDay((d) => ({
      ...d,
      note: cancelReason,
      records: Object.fromEntries(
        cls.students.filter((s) => isStudentOnAttendanceList(s, date, data)).map((s) => [s.id, "延課"])
      ),
    }));
    setCancelOpen(false);
    setCancelReason("");
  }
  function confirmAdd() {
    onUpdateClass((c) => {
      const overrides = (c.overrides || []).filter((o) => o.date !== date);
      overrides.push({ date, action: "add", note: "", time: addTime });
      return { ...c, overrides };
    });
    setAddOpen(false);
    setAddTime("");
  }
  function goToNearestClassDay(direction) {
    setDate(findAdjacentClassDay(cls, date, direction, data));
  }
  function closeEditor() {
    setEditingCell(null);
  }
  function saveEditing(value) {
    if (!editingCell) return;
    saveRecord(editingCell.date, editingCell.studentId, value);
    closeEditor();
  }
  const editingStudent = editingCell ? cls.students.find((student) => student.id === editingCell.studentId) : null;
  const editingDisplayStudent = editingStudent ? studentDisplay(editingStudent, studentIndex, cls) : null;
  const editingValue = editingCell ? (editingCell.draftValue ?? data[editingCell.date]?.records?.[editingCell.studentId] ?? "") : "";

  return (
    <div>
      <div className="row-between">
        <div className="nav-pills nav-pills-sub">
          <button className={"pill pill-sm" + (viewMode === "single" ? " pill-active" : "")} onClick={() => setViewMode("single")}>單日紀錄</button>
          <button className={"pill pill-sm" + (viewMode === "overview" ? " pill-active" : "")} onClick={() => setViewMode("overview")}>總覽</button>
        </div>
        <SaveIndicator status={saveState.status} onRetry={saveState.retry} />
      </div>

      {viewMode === "overview" ? (
        <AttendanceOverview cls={cls} data={data} studentIndex={studentIndex} onJump={(d) => { setDate(d); setViewMode("single"); setEditingCell(null); }} onUpdateRecord={saveRecord} />
      ) : (
        <>
          {editingCell && editingStudent && (
            <div className="attendance-editor-drawer">
              <AttendanceStatusEditor
                studentName={`${editingDisplayStudent.name} · ${fmtDateShort(editingCell.date)}`}
                value={editingValue}
                anomalyReason={editingCell.anomalyReason || ""}
                onChange={(value) => setEditingCell((current) => current ? { ...current, draftValue: value } : current)}
                onSave={(value) => saveEditing(value)}
                onClear={() => saveEditing("")}
                onCancel={closeEditor}
              />
            </div>
          )}
          <div className="date-nav" style={{ marginTop: 12 }}>
            <IconBtn onClick={() => goToNearestClassDay(-1)} title={atStart ? "已經是第一堂課" : "上一個上課日"} disabled={atStart}><ChevronLeft size={18} /></IconBtn>
            <div className="date-nav-label">
              <CalendarDays size={15} />
              {formatDisplay(date)}
              {session.time && <span className="date-nav-time"><Clock size={12} /> {session.time}</span>}
            </div>
            <IconBtn onClick={() => goToNearestClassDay(1)} title="下一個上課日"><ChevronRight size={18} /></IconBtn>
            <DateField className="date-nav-picker" showWeekday={false} value={date} onChange={setDate} aria-label="選擇日期" />
            {date !== todayStr() && <button className="btn-ghost btn-xs" onClick={() => setDate(todayStr())}>回到今天</button>}
          </div>

          <div className="row-between" style={{ marginTop: 10 }}>
            {isSession ? <span className="tag tag-good">{session.scheduled ? "排定上課日" : "有紀錄的上課日"}</span> : <span className="tag tag-muted">非排定上課日</span>}
            <div className="row-actions">
              {!cancelOpen && !addOpen && (
                session.scheduled ? (
                  <button className="btn-ghost btn-xs" onClick={() => setCancelOpen(true)}>取消本次上課</button>
                ) : (
                  <button className="btn-ghost btn-xs" onClick={() => setAddOpen(true)}>＋新增本次上課（補課）</button>
                )
              )}
            </div>
          </div>

          {cancelOpen && (
            <div className="inline-form">
              <input className="student-input" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="取消原因（例：颱風、學校活動）" autoFocus />
              <button className="btn-ghost btn-xs" onClick={() => { setCancelOpen(false); setCancelReason(""); }}>返回</button>
              <button className="btn-primary btn-sm" onClick={confirmCancel}>確定取消上課</button>
            </div>
          )}
          {addOpen && (
            <div className="inline-form">
              <TimeField className="student-input" value={addTime} onChange={setAddTime} placeholder="時間（選填，例：18:30）" aria-label="加課時間（24 小時制）" />
              <button className="btn-ghost btn-xs" onClick={() => { setAddOpen(false); setAddTime(""); }}>返回</button>
              <button className="btn-primary btn-sm" onClick={confirmAdd}>確定新增本次上課</button>
            </div>
          )}

          <label className="field" style={{ marginTop: 10 }}>
            <span>教學日誌（自動儲存）</span>
            <textarea className="journal-textarea" value={journalDraft.content} onChange={(e) => handleJournalTextChange("content", e.target.value)} onBlur={() => saveJournalField("content")} placeholder="例：CH2 2-1～2-2、講義 p12-15…" rows={2} />
          </label>
          <label className="field" style={{ marginTop: 8 }}>
            <span>當日備註</span>
            <input value={journalDraft.note} onChange={(e) => handleJournalTextChange("note", e.target.value)} onBlur={() => saveJournalField("note")} placeholder="例：颱風停課、教室異動…" />
          </label>
          <label className="field" style={{ marginTop: 8 }}>
            <span>當日錄影連結（選填）{videoSaveWatch && <> <SaveIndicator status={saveState.status} onRetry={saveState.retry} /></>}</span>
            <input type="url" value={journalDraft.videoUrl} onChange={(e) => setJournalDraft((draft) => ({ ...draft, videoUrl: e.target.value }))} onBlur={() => saveJournalField("videoUrl")} placeholder="貼上錄影連結" />
          </label>
          {videoLinkError && <div className="field-error" role="alert">{videoLinkError}（尚未儲存）</div>}
          {dayData.videoUrl && /^https?:\/\//i.test(dayData.videoUrl) && <div className="journal-video-link"><a href={dayData.videoUrl} target="_blank" rel="noreferrer">開啟當日錄影</a></div>}

          {cls.students.length === 0 ? (
            <div className="empty-note">尚無學生，請至「學生與課表」新增。</div>
          ) : (
            <div className="roll-list">
              {cls.students
                .filter((s) => isStudentOnAttendanceList(s, date, data) || Boolean(dayData.records[s.id]))
                .map((s) => {
                const displayStudent = studentDisplay(s, studentIndex, cls);
                const val = dayData.records[s.id] || "";
                const isTrial = membershipAtDate(s, date, data) === "trial";
                return (
                  <div key={s.id} className="roll-row">
                    <div className="roll-name">
                      <div>{displayStudent.name}{isTrial && <span className="trial-tag">試</span>}</div>
                      {formatStudentSchoolGroup(displayStudent) && <div className="roll-school">{formatStudentSchoolGroup(displayStudent)}</div>}
                    </div>
                    <div className="status-group">
                      {STATUS_LIST.map((st) => {
                        const active = attendanceHasStatus(val, st);
                        const isModifier = ATTENDANCE_MODIFIER_STATUSES.includes(st);
                        const disabled = isModifier && !attendanceHasStatus(val, "出席");
                        const style = STATUS_STYLE[st];
                        return (
                          <button
                            key={st}
                            className={"status-btn" + (active ? " status-btn-active" : "") + (disabled ? " status-btn-disabled" : "")}
                            style={active ? { background: style.bg, color: style.fg, borderColor: style.bd } : {}}
                            disabled={disabled}
                            onClick={() => setStatusFor(s.id, st)}
                            title={disabled ? "只有出席時可以選遲到或早退" : `${active ? "取消" : "選擇"}${st}`}
                          >
                            {isModifier ? "＋" : ""}{st}
                          </button>
                        );
                      })}
                    </div>
                    <ConfirmAction label={`將 ${displayStudent.name} 標記為停班？停班後不再出現在點名表。`} confirmText="確定停班" onConfirm={() => markStopped(s.id)}><Archive size={14} /> 停班</ConfirmAction>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* Overview: a date x student grid (like the original spreadsheet) so
   absence/lateness patterns are visible at a glance, plus per-student
   attendance-rate stats. */
function AttendanceMetric({ label, value, detail, tone }) {
  return (
    <div className={"attendance-metric" + (tone ? ` attendance-metric-${tone}` : "")}>
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{detail}</small>
    </div>
  );
}

function AttendanceOverview({ cls, data, studentIndex, onJump, onUpdateRecord }) {
  const [editingCell, setEditingCell] = useState(null);
  const displayStudents = cls.students.map((student) => studentDisplay(student, studentIndex, cls));
  const dates = Object.keys(data).filter((d) => Object.keys(data[d].records || {}).length > 0).sort();
  const dateRows = dates.map((date) => {
    const records = data[date].records || {};
    const summary = summarizeAttendanceRecords(records);
    const override = (cls.overrides || []).find((item) => item.date === date);
    const wholeDayStatus = wholeDayAttendanceStatus(records, {
      cancelled: override?.action === "cancel",
      cancelNote: override?.note || "",
    });
    const anomalies = findAttendanceAnomalies({ records, students: displayStudents, date, wholeDayStatus });
    return { date, records, summary, anomalies, wholeDayStatus };
  });
  const anomalyRows = dateRows.filter((row) => row.anomalies.length > 0);
  const visibleRows = dateRows;
  const knownStudentIds = new Set(cls.students.map((student) => student.id));
  const isStudentInClassOnDate = (student, date) => isStudentOnAttendanceList(student, date, data);
  const allEntries = dateRows.flatMap(({ date, records }) => Object.entries(records)
    .filter(([studentId]) => knownStudentIds.has(studentId) && isStudentInClassOnDate(cls.students.find((student) => student.id === studentId), date))
    .map(([studentId, value]) => [`${date}:${studentId}`, value]));
  const overall = summarizeAttendanceRecords(Object.fromEntries(allEntries));
  const studentStats = cls.students.map((student) => {
    const entries = dateRows
      .filter(({ date }) => isStudentInClassOnDate(student, date))
      .map(({ date, records }) => [date, records[student.id]])
      .filter(([, value]) => value !== undefined && value !== "");
    const summary = summarizeAttendanceRecords(Object.fromEntries(entries));
    const attendanceRate = summary.countedSessions ? Math.round((summary.出席 / summary.countedSessions) * 1000) / 10 : null;
    return { student: studentDisplay(student, studentIndex, cls), ...summary, attendanceRate };
  });
  const totalCountedSessions = studentStats.reduce((total, stat) => total + stat.countedSessions, 0);
  const attendanceRate = totalCountedSessions ? Math.round((overall.出席 / totalCountedSessions) * 1000) / 10 : null;
  const maxStudentEvents = Math.max(1, ...studentStats.map((stat) => Math.max(stat.遲到, stat.早退, stat.請假, stat.曠課, 0)));

  function openCell(date, studentId) {
    const row = dateRows.find((item) => item.date === date);
    const anomaly = row?.anomalies.find((item) => item.studentId === studentId);
    setEditingCell({ date, studentId, anomalyReason: anomaly?.reason || "" });
  }
  function closeEditor() {
    setEditingCell(null);
  }
  function updateCell(value) {
    if (!editingCell) return;
    onUpdateRecord(editingCell.date, editingCell.studentId, value);
    closeEditor();
  }

  if (cls.students.length === 0) {
    return <div className="empty-note" style={{ marginTop: 12 }}>尚無學生，請至「學生與課表」新增。</div>;
  }

  const editingStudent = editingCell ? cls.students.find((student) => student.id === editingCell.studentId) : null;
  const editingDisplayStudent = editingStudent ? studentDisplay(editingStudent, studentIndex, cls) : null;
  const editingValue = editingCell ? (editingCell.draftValue ?? data[editingCell.date]?.records?.[editingCell.studentId] ?? "") : "";
  const editingAnomalyReason = editingCell?.anomalyReason || anomalyRows.find((row) => row.date === editingCell?.date)?.anomalies.find((anomaly) => anomaly.studentId === editingCell?.studentId)?.reason || "";
  return (
    <div className="attendance-overview">
      <div className="attendance-overview-heading">
        <div className="attendance-overview-title">出缺勤總覽</div>
      </div>
      <div className="attendance-metric-grid">
        <AttendanceMetric label="紀錄日期" value={`${dates.length} 天`} detail="有紀錄的日期" tone="primary" />
        <AttendanceMetric label="出席率" value={attendanceRate === null ? "—" : `${attendanceRate}%`} detail="出席／有效課次" tone="positive" />
        <AttendanceMetric label="遲到" value={`${overall.遲到} 次`} detail="含於出席" tone={overall.遲到 ? "warning" : "positive"} />
        <AttendanceMetric label="早退" value={`${overall.早退} 次`} detail="含於出席" tone={overall.早退 ? "warning" : "positive"} />
        <AttendanceMetric label="請假／曠課" value={`${overall.請假} / ${overall.曠課}`} detail="人次" tone={overall.曠課 ? "danger" : ""} />
        <AttendanceMetric label="待檢視異常日" value={`${anomalyRows.length} 天`} detail="見下方異常日" tone={anomalyRows.length ? "warning" : "positive"} />
      </div>

      <div className="attendance-section-card">
        <div className="attendance-section-heading"><div className="score-section-title">各學生出缺勤</div><span className="section-hint">比例＝出席÷有效課次</span></div>
        <div className="attendance-student-grid">
          {studentStats.map((stat) => (
            <div className="attendance-student-card" key={stat.student.id}>
              <div className="attendance-student-card-head"><strong>{stat.student.name}</strong><span>{stat.countedSessions} 有效課次</span></div>
              <div className="attendance-student-rate">出席率 <b>{stat.attendanceRate === null ? "—" : `${stat.attendanceRate}%`}</b></div>
              <div className="attendance-mini-bars">
                {["遲到", "早退", "請假", "曠課"].map((key) => ({ key, color: STATUS_STYLE[key].fg })).map(({ key, color }) => (
                  <div className="attendance-mini-bar-row" key={key}><span>{key}</span><div><i style={{ width: `${(stat[key] / maxStudentEvents) * 100}%`, background: color }} /></div><b>{stat[key]}</b></div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      {anomalyRows.length > 0 && (
        <div className="attendance-section-card attendance-timeline-card">
          <div className="attendance-section-heading">
            <div><div className="score-section-title">異常日</div><span className="section-hint">停課後、入班前、全班延課日仍有個人紀錄，或狀態未知、不在名單內</span></div>
            <span className="tag tag-bad">{anomalyRows.length} 天需檢查</span>
          </div>
          <div className="attendance-timeline-list">
            {anomalyRows.slice().reverse().map(({ date, summary, anomalies, wholeDayStatus }) => (
              <div className={"attendance-timeline-row" + (anomalies.length ? " has-anomaly" : "")} key={date}>
                <button type="button" className="attendance-timeline-date-button" onClick={() => onJump(date)} title={`開啟 ${fmtDateShort(date)} 單日紀錄`}>
                  <span className="attendance-timeline-date">{fmtDateShort(date, { weekday: false })}<small>{weekdayLabel(weekdayOf(date))}</small></span>
                </button>
                <div className="attendance-timeline-main">
                  <strong>{summary.recorded} 筆紀錄</strong>
                  {anomalies.length ? (
                    <div className="attendance-anomaly-list">
                      {anomalies.map((anomaly) => (
                        <button type="button" className="attendance-anomaly-item" key={`${anomaly.studentId}:${anomaly.reason}`} onClick={() => openCell(date, anomaly.studentId)} title={`直接修改 ${anomaly.studentName} ${fmtDateShort(date)} 的紀錄`}>
                          <b>{anomaly.studentName}</b><AttendanceStatusChips value={anomaly.value} compact /><span>{anomaly.reason}</span><em>修改 ›</em>
                        </button>
                      ))}
                    </div>
                  ) : <span>{wholeDayStatus ? `全班${wholeDayStatus}` : "狀態正常"}</span>}
                </div>
                <span className="attendance-timeline-arrow">›</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {editingCell && editingStudent && (
        <div className="attendance-editor-drawer">
          <AttendanceStatusEditor
            studentName={`${editingDisplayStudent.name} · ${fmtDateShort(editingCell.date)}`}
            value={editingValue}
            anomalyReason={editingAnomalyReason}
            onChange={(value) => setEditingCell((current) => current ? { ...current, draftValue: value } : current)}
            onSave={() => updateCell(editingValue)}
            onClear={() => updateCell("")}
            onCancel={closeEditor}
          />
        </div>
      )}

      {visibleRows.length > 0 && (
        <div className="attendance-section-card attendance-matrix-card">
          <div className="attendance-section-heading"><div><div className="score-section-title">出缺勤表</div><span className="section-hint">點選格子可修改或清除</span></div><span className="section-hint">{visibleRows.length} 天</span></div>
          {Object.values(data.scores || {}).some((colScores) => Object.values(colScores || {}).some((cell) => !isNonNegativeNumber(cell?.score))) && (
            <div className="field-error" role="alert" style={{ marginTop: 10 }}>部分分數格式不正確（請輸入 0 以上的數字），修正後會自動儲存。</div>
          )}

          <div className="matrix-scroll">
            <table className="matrix attendance-matrix">
              <thead><tr><th className="matrix-corner">日期</th>{displayStudents.map((student) => <th key={student.id} className="matrix-col-head"><div className="matrix-col-name">{student.name}</div><div className="matrix-col-school">{formatStudentSchoolGroup(student) || "未填學校"}</div></th>)}</tr></thead>
              <tbody>
                {visibleRows.map(({ date, records }) => (
                  <tr key={date}>
                    <td className="matrix-row-head matrix-row-head-clickable" onClick={() => onJump(date)}>{fmtDateShort(date)}</td>
                    {displayStudents.map((student) => {
                      const value = records[student.id];
                      const statuses = normalizeAttendanceStatus(value);
                      return <td key={student.id} className="matrix-cell attendance-editable-cell"><button type="button" className="attendance-cell-button" onClick={() => openCell(date, student.id)} title={`修改 ${student.name} ${fmtDateShort(date)} 的紀錄`}><AttendanceStatusChips value={statuses} compact /></button></td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Assessment tab (shared by 平時考 / 段考)                             */
/* ------------------------------------------------------------------ */

function ScoreMetric({ label, value, detail, tone }) {
  return (
    <div className={"score-metric" + (tone ? ` score-metric-${tone}` : "")}>
      <span className="score-metric-label">{label}</span>
      <strong className="score-metric-value">{value}</strong>
      {detail && <span className="score-metric-detail">{detail}</span>}
    </div>
  );
}

function ScoreOverview({ unitLabel, subjectLabel = "", classAvg, classMedian, classMax, classMin, passRate, completionRate, scoreDistribution }) {
  const hasScores = scoreDistribution.some((band) => band.count > 0);
  return (
    <div className="score-dashboard">
      <div className="score-dashboard-heading">
        <div className="score-dashboard-title">{subjectLabel ? `${subjectLabel} ` : ""}{unitLabel}成績</div>
        <span className="score-dashboard-note">滿分 100 · 人數依各次評量日期計算</span>
      </div>
      <div className="score-metric-grid">
        <ScoreMetric label="平均" value={fmtNum(classAvg)} detail="全班平均" tone="primary" />
        <ScoreMetric label="中位數" value={fmtNum(classMedian)} detail="一半高於此分數" />
        <ScoreMetric label="最高／最低" value={`${fmtNum(classMax)} / ${fmtNum(classMin)}`} detail="目前已填分數" />
        <ScoreMetric label="及格率" value={passRate === null ? "—" : `${passRate}%`} detail="分數 ≥ 60" tone={passRate !== null && passRate >= 60 ? "positive" : "warning"} />
        <ScoreMetric label="填寫率" value={completionRate === null ? "—" : `${completionRate}%`} detail="已填／應填" />
      </div>
      <div className="score-distribution">
        <div className="score-section-title">分數分布</div>
        {!hasScores ? <div className="empty-note">尚無分數。</div> : (
          <div className="score-distribution-list">
            {scoreDistribution.map((band) => (
              <div className="score-distribution-row" key={band.key}>
                <span className="score-distribution-label">{band.label}</span>
                <div className="score-distribution-track"><span className="score-distribution-fill" style={{ width: `${band.percent}%`, background: band.color }} /></div>
                <span className="score-distribution-count">{band.count} 人 <small>{band.percent}%</small></span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function ScoreLeaderboard({ leaderboard }) {
  if (leaderboard.length === 0) return null;
  return (
    <div className="score-leaderboard">
      <div className="score-section-title">個別表現</div>
      <div className="score-leaderboard-list">
        {leaderboard.map(({ student, avg, count, delta, latest, pr }, index) => {
          const band = scoreBand(avg);
          const deltaText = delta === null ? "—" : `${delta > 0 ? "+" : ""}${fmtNum(delta)}`;
          return (
            <div className="score-leaderboard-row" key={student.id}>
              <span className="score-leaderboard-rank">{index + 1}</span>
              <div className="score-leaderboard-main">
                <div className="score-leaderboard-name">{student.name}<span className="score-leaderboard-count">{count} 次</span></div>
                <div className="score-leaderboard-track"><span className="score-leaderboard-fill" style={{ width: `${scorePercent(avg)}%`, background: band?.color || "var(--brass)" }} /></div>
              </div>
              <strong className="score-leaderboard-score">{fmtNum(avg)}</strong>
              <span className={"score-leaderboard-delta" + (delta > 0 ? " is-up" : delta < 0 ? " is-down" : "")}>{deltaText}</span>
              <span className="score-leaderboard-pr">PR {pr === null ? "—" : pr}</span>
              <span className="score-leaderboard-latest">最近 {fmtNum(latest)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function AssessmentTab({ cls, storageKeyName, unitLabel, withSegment, withRank }) {
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDate, setNewDate] = useState(todayStr());
  const [newSubject, setNewSubject] = useState("");
  const [newSegment, setNewSegment] = useState("");
  const [subjectTab, setSubjectTab] = useState(null); // which subject's table is shown
  const [segmentFilter, setSegmentFilter] = useState("all");
  const [groupFilter, setGroupFilter] = useState("all");
  const [focusStudentId, setFocusStudentId] = useState("");
  const [editingColumnId, setEditingColumnId] = useState(null);
  const [editingColumnName, setEditingColumnName] = useState("");
  const [editingColumnSegment, setEditingColumnSegment] = useState("");
  const [editingColumnSubject, setEditingColumnSubject] = useState("");

  const hasSubjects = (cls.subjects || []).length > 0;
  const groupOptions = STUDENT_GROUPS;

  const [data, setData, ready] = useCachedStore(storageKeyName, { columns: [], scores: {} });

  const saveState = useDebouncedSave(data, storageKeyName, ready);

  function addColumn() {
    if (!newName.trim()) return;
    const col = { id: genId(), createdAt: Date.now(), name: newName.trim(), date: withSegment ? newDate : "", subject: newSubject, segment: withSegment ? newSegment.trim() : "" };
    setData((prev) => ({ ...prev, columns: [...prev.columns, col] }));
    setNewName(""); setNewSegment(""); setAdding(false);
    setSubjectTab(col.subject || ""); setSegmentFilter("all"); // show the exam that was just added
  }
  function removeColumn(colId) {
    setData((prev) => {
      const scores = { ...prev.scores };
      delete scores[colId];
      return { columns: prev.columns.filter((c) => c.id !== colId), scores };
    });
    if (editingColumnId === colId) {
      setEditingColumnId(null);
      setEditingColumnName("");
      setEditingColumnSegment("");
      setEditingColumnSubject("");
    }
  }
  function startEditingColumn(col) {
    setEditingColumnId(col.id);
    setEditingColumnName(col.name || "");
    setEditingColumnSegment(col.segment || "");
    setEditingColumnSubject(col.subject || "");
  }
  function cancelEditingColumn() {
    setEditingColumnId(null);
    setEditingColumnName("");
    setEditingColumnSegment("");
    setEditingColumnSubject("");
  }
  function saveColumnName(colId) {
    const nextName = editingColumnName.trim();
    if (!nextName) return;
    setData((prev) => ({
      ...prev,
      columns: prev.columns.map((col) => (col.id === colId ? updateAssessmentColumn(col, { name: nextName, segment: withSegment ? editingColumnSegment : undefined, subject: hasSubjects ? editingColumnSubject : undefined }) : col)),
    }));
    cancelEditingColumn();
  }
  function handleColumnNameKeyDown(event, colId) {
    if (event.key === "Enter") {
      event.preventDefault();
      saveColumnName(colId);
    } else if (event.key === "Escape") {
      event.preventDefault();
      cancelEditingColumn();
    }
  }
  function setCell(colId, studentId, field, value) {
    setData((prev) => {
      const colScores = { ...(prev.scores[colId] || {}) };
      const cell = { ...(colScores[studentId] || {}) };
      cell[field] = value;
      colScores[studentId] = cell;
      return { ...prev, scores: { ...prev.scores, [colId]: colScores } };
    });
  }

  if (cls.students.length === 0) {
    return <div className="empty-note" style={{ marginTop: 12 }}>尚無學生，請至「學生與課表」新增。</div>;
  }

  // Different subjects are never mixed: with subjects set, one subject's exams are shown at a time,
  // and every average, distribution and trend below belongs to that subject only.
  const subjectTabs = assessmentSubjectTabs(data.columns, cls.subjects);
  const showSubjectTabs = hasSubjects || subjectTabs.some(Boolean);
  const activeSubject = showSubjectTabs ? activeSubjectTab(subjectTabs, data.columns, subjectTab) : "";
  const tabColumns = showSubjectTabs ? columnsOfSubject(data.columns, activeSubject) : data.columns;
  const segments = withSegment ? Array.from(new Set(tabColumns.map((c) => c.segment).filter(Boolean))) : [];

  const filteredColumns = tabColumns
    .filter((c) => !withSegment || segmentFilter === "all" || c.segment === segmentFilter)
    .sort(compareAssessmentColumns);

  // 已停班的學生：只有在這個班曾經留下成績資料時才繼續顯示（保留歷史紀錄），
  // 否則不出現在名單裡（例如停班之後才新增的考試）。
  const hasAnyScoreEverywhere = (s) =>
    data.columns.some((col) => {
      const v = (data.scores[col.id] || {})[s.id]?.score;
      return v !== undefined && v !== "";
    });
  const rosterStudents = cls.students
    .filter((s) => getMembership(s) !== "stopped" || hasAnyScoreEverywhere(s))
    .filter((s) => groupFilter === "all" || (studentDisplay(s, null, cls).group || "") === groupFilter);

  // 每次評量的應計班級人數要以評量當時判定，不能使用目前表格名單：
  // 有日期的看該日期；段考沒有日期，看它建立的那一天。
  // joinDate／endDate 讓後來入班或已停班學生不會被錯算進歷史評量分母。
  const assessmentColumns = filteredColumns.map((col) => {
    const cohort = enrolledForColumn(cls.students, col);
    return {
      col,
      headcountKnown: cohort.known,
      enrolledStudents: cohort.students.filter((s) => groupFilter === "all" || (studentDisplay(s, null, cls).group || "") === groupFilter),
    };
  });
  const pooled = [];
  assessmentColumns.forEach(({ col, enrolledStudents }) => {
    enrolledStudents.forEach((s) => {
      const v = (data.scores[col.id] || {})[s.id]?.score;
      if (v !== undefined && v !== "" && !Number.isNaN(Number(v))) pooled.push(Number(v));
    });
  });
  const classAvg = mean(pooled);
  const classStd = stddev(pooled);
  const classMedian = median(pooled);
  const classMax = pooled.length ? Math.max(...pooled) : null;
  const classMin = pooled.length ? Math.min(...pooled) : null;
  const passCount = pooled.filter((value) => value >= 60).length;
  const possibleScores = assessmentCapacity(assessmentColumns.map(({ enrolledStudents }) => ({ enrolledCount: enrolledStudents.length })));
  const completionRate = possibleScores ? Math.round((pooled.length / possibleScores) * 1000) / 10 : null;
  const passRate = pooled.length ? Math.round((passCount / pooled.length) * 1000) / 10 : null;
  const scoreDistribution = buildScoreDistribution(pooled);

    const columnStats = assessmentColumns.map(({ col, enrolledStudents, headcountKnown }) => {
    const values = enrolledStudents
      .map((s) => (data.scores[col.id] || {})[s.id]?.score)
      .map(numericScore)
      .filter((value) => value !== null);
    return { col, values, avg: mean(values), median: median(values), highest: values.length ? Math.max(...values) : null, lowest: values.length ? Math.min(...values) : null, count: values.length, enrolledCount: enrolledStudents.length, headcountKnown };
  });
  const studentStatsBase = rosterStudents.map((s) => {
    const vals = assessmentColumns
      .filter(({ enrolledStudents }) => enrolledStudents.some((enrolledStudent) => enrolledStudent.id === s.id))
      .map(({ col }) => (data.scores[col.id] || {})[s.id]?.score)
      .filter((v) => v !== undefined && v !== "" && !Number.isNaN(Number(v)))
      .map(Number);

    const improvement =
      vals.length >= 2 && vals[0] !== 0 ? Math.round(((vals[vals.length - 1] - vals[0]) / Math.abs(vals[0])) * 1000) / 10 : null;
    const delta = scoreDelta(vals).delta;
    return { student: s, avg: mean(vals), std: stddev(vals), count: vals.length, improvement, delta, latest: vals.at(-1) ?? null, highest: vals.length ? Math.max(...vals) : null, lowest: vals.length ? Math.min(...vals) : null };
  });
  const sortedAvgs = studentStatsBase.filter((s) => s.count > 0).map((s) => s.avg).sort((a, b) => a - b);
  const studentStats = studentStatsBase.map((s) => {
    if (s.count === 0 || sortedAvgs.length < 2) return { ...s, pr: null };
    const below = sortedAvgs.filter((a) => a < s.avg).length;
    return { ...s, pr: Math.round((below / (sortedAvgs.length - 1)) * 100) };
  });
  const leaderboard = studentStats.filter((s) => s.count > 0).sort((a, b) => b.avg - a.avg || a.student.name.localeCompare(b.student.name, "zh-Hant"));

  const chartData = assessmentColumns.map(({ col, enrolledStudents }) => {
    const colVals = enrolledStudents
      .map((s) => (data.scores[col.id] || {})[s.id]?.score)
      .filter((v) => v !== undefined && v !== "" && !Number.isNaN(Number(v)))
      .map(Number);
    const row = { name: col.name, 班平均: mean(colVals) };
    if (focusStudentId) {
      const focusStudent = enrolledStudents.find((student) => student.id === focusStudentId);
      const v = focusStudent ? (data.scores[col.id] || {})[focusStudentId]?.score : undefined;
      row[rosterStudents.find((s) => s.id === focusStudentId)?.name || "個人"] =
        v !== undefined && v !== "" && !Number.isNaN(Number(v)) ? Number(v) : null;
    }
    return row;
  });

  return (
    <div>
      {showSubjectTabs && (
        <div className="subject-tabs" role="tablist" aria-label="科目">
          {subjectTabs.map((tab) => (
            <button key={tab || "none"} type="button" role="tab" aria-selected={tab === activeSubject} className={`pill${tab === activeSubject ? " pill-active" : ""}`} onClick={() => { setSubjectTab(tab); setSegmentFilter("all"); }}>
              {tab || "未分科"}<span className="subject-tab-count">{columnsOfSubject(data.columns, tab).length}</span>
            </button>
          ))}
        </div>
      )}
      <div className="row-between" style={{ marginTop: 10, flexWrap: "wrap", gap: 8 }}>
        <div className="row-actions" style={{ flexWrap: "wrap" }}>
          {withSegment && (
            <select className="filter-select" value={segmentFilter} onChange={(e) => setSegmentFilter(e.target.value)}>
              <option value="all">全部範圍</option>
              {segments.map((seg) => <option key={seg} value={seg}>{seg}</option>)}
            </select>
          )}
          <select className="filter-select" value={groupFilter} onChange={(e) => setGroupFilter(e.target.value)} aria-label="分組篩選">
            <option value="all">全部分組</option>
            {groupOptions.map((option) => <option key={option || "none"} value={option}>{option || "未分組／不適用"}</option>)}
          </select>
        </div>
        <div className="row-actions">
          <SaveIndicator status={saveState.status} onRetry={saveState.retry} />
          <button className="btn-primary btn-sm" onClick={() => { setNewSubject(hasSubjects && cls.subjects.includes(activeSubject) ? activeSubject : ""); setAdding(true); }}><Plus size={16} /> 新增{unitLabel}</button>
        </div>
      </div>

      {adding && (
        <div className="form-card" style={{ marginTop: 10 }}>
          <div className="form-grid">
            <label className="field"><span>{unitLabel}名稱</span><input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="例：CH1 1-3 / 一上一段" /></label>
            {withSegment && <label className="field"><span>日期</span><DateField value={newDate} onChange={setNewDate} clearable aria-label="日期" /></label>}
            {hasSubjects && (
              <label className="field">
                <span>科目</span>
                <select value={newSubject} onChange={(e) => setNewSubject(e.target.value)}>
                  <option value="">（未指定）</option>
                  {cls.subjects.map((sub) => <option key={sub} value={sub}>{sub}</option>)}
                </select>
              </label>
            )}
            {withSegment && (
              <label className="field">
                <span>範圍分段（選填）</span>
                <input list="segment-options" value={newSegment} onChange={(e) => setNewSegment(e.target.value)} placeholder="例：一次段考範圍" />
                <datalist id="segment-options">{segments.map((seg) => <option key={seg} value={seg} />)}</datalist>
              </label>
            )}
          </div>
          <div className="form-actions">
            <button className="btn-ghost" onClick={() => setAdding(false)}>取消</button>
            <button className="btn-primary" onClick={addColumn}>新增</button>
          </div>
        </div>
      )}

      {filteredColumns.length === 0 ? (
        <div className="empty-note">{showSubjectTabs ? `${activeSubject || "未分科"}尚未新增${unitLabel}。` : `尚未新增任何${unitLabel}。`}</div>
      ) : (
        <>
          <ScoreOverview
            unitLabel={unitLabel}
            subjectLabel={activeSubject}
            classAvg={classAvg}
            classMedian={classMedian}
            classMax={classMax}
            classMin={classMin}
            passRate={passRate}
            completionRate={completionRate}
            scoreDistribution={scoreDistribution}
          />

          <div className="assessment-column-section">
            <div className="score-section-title">各次{unitLabel}比較</div>
            <div className="assessment-column-strip">
              {columnStats.map(({ col, avg, median: columnMedian, highest, lowest, count, enrolledCount, headcountKnown }) => {
                const band = scoreBand(avg);
                return (
                  <div className="assessment-column-card" key={col.id}>
                    <div className="assessment-column-card-top">
                      <div className="assessment-column-name">{col.name}</div>
                      <span className="assessment-column-count" title={headcountKnown ? "以考試日期或建立當天，已入班且尚未停班的人數" : "這次考試沒有可判斷的時間，列出名單上全部的人"}>已填 {count} / {headcountKnown ? "當時" : "名單"} {enrolledCount} 人</span>
                    </div>
                    {withSegment && col.date && <div className="assessment-column-date">{fmtDateShort(col.date, { weekday: false })}</div>}
                    {withSegment && <div className="assessment-column-segment">{col.segment ? `範圍：${col.segment}` : "未填範圍"}</div>}
                    <div className="assessment-column-score-row">
                      <strong>{fmtNum(avg)}</strong>
                      <span>平均</span>
                    </div>
                    <div className="assessment-column-bar"><span style={{ width: `${scorePercent(avg)}%`, background: band?.color || "var(--brass)" }} /></div>
                    <div className="assessment-column-range">中位 {fmtNum(columnMedian)} · {fmtNum(lowest)}–{fmtNum(highest)}</div>
                  </div>
                );
              })}
            </div>
          </div>

          <ScoreLeaderboard leaderboard={leaderboard} />

          <div className="stats-panel">
            <div className="stats-row-head">
              <span>全班平均</span><span>{fmtNum(classAvg)}</span>
              <span>標準差</span><span>{fmtNum(classStd)}</span>
            </div>
            <div className="stats-table stats-table-scroll">
              <div className="stats-table-row-8 stats-table-head"><span>學生</span><span>平均</span><span>最新</span><span>變化</span><span>班均差</span><span>最高</span><span>最低</span><span>PR</span></div>
              {studentStats.map(({ student, avg, std, count, pr, delta, latest, highest, lowest }) => {
                const relativeToClass = avg !== null && classAvg !== null ? avg - classAvg : null;
                return (
                                      <div className="stats-table-row-8" key={student.id}>
                    <span title={std === null ? "尚無足夠資料計算標準差" : `標準差 ${fmtNum(std)}`}>
                      {student.name}{student.group && <small className="student-group-tag">{student.group}</small>}
                    </span>

                    <span>{count ? fmtNum(avg) : "—"}</span>
                    <span>{fmtNum(latest)}</span>
                    <span className={delta > 0 ? "stat-positive" : delta < 0 ? "stat-negative" : ""}>{delta === null ? "—" : `${delta > 0 ? "+" : ""}${fmtNum(delta)}`}</span>
                    <span className={relativeToClass > 0 ? "stat-positive" : relativeToClass < 0 ? "stat-negative" : ""}>{relativeToClass === null ? "—" : `${relativeToClass > 0 ? "+" : ""}${fmtNum(relativeToClass)}`}</span>
                    <span>{fmtNum(highest)}</span>
                    <span>{fmtNum(lowest)}</span>
                    <span>{pr !== null ? pr : "—"}</span>
                  </div>
                );
              })}
            </div>
            <div className="section-hint" style={{ marginTop: 6 }}>變化＝最後一次減第一次；班均差＝個人平均減全班平均。</div>
          </div>

          <div className="chart-card">
            <div className="row-between" style={{ marginBottom: 6 }}>
              <span className="section-hint">成績趨勢</span>
              <select className="filter-select" value={focusStudentId} onChange={(e) => setFocusStudentId(e.target.value)}>
                <option value="">只看全班平均</option>
                {rosterStudents.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <ResponsiveContainer width="100%" height={220}>
              <LineChart data={chartData} margin={{ top: 5, right: 12, left: -18, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={CHART_THEME.grid} />
                <XAxis dataKey="name" tick={{ fontSize: 11, fill: CHART_THEME.tick }} tickLine={false} axisLine={{ stroke: CHART_THEME.axis }} />
                <YAxis tick={{ fontSize: 11, fill: CHART_THEME.tick }} tickLine={false} axisLine={{ stroke: CHART_THEME.axis }} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Line type="monotone" dataKey="班平均" stroke={CHART_THEME.average} strokeDasharray="5 4" strokeWidth={1.5} connectNulls dot={false} />
                {focusStudentId && (
                  <Line type="monotone" dataKey={rosterStudents.find((s) => s.id === focusStudentId)?.name || "個人"} stroke={CHART_THEME.line} strokeWidth={2.5} connectNulls dot={{ r: 4, fill: CHART_THEME.line, stroke: "#FFFFFF", strokeWidth: 1.5 }} />
                )}
              </LineChart>
            </ResponsiveContainer>
          </div>

          {Object.values(data.scores || {}).some((colScores) => Object.values(colScores || {}).some((cell) => !isNonNegativeNumber(cell?.score))) && (
            <div className="field-error" role="alert" style={{ marginTop: 10 }}>部分分數格式不正確（請輸入 0 以上的數字），修正後會自動儲存。</div>
          )}

          <div className="matrix-scroll">
            <table className="matrix">
              <thead>
                <tr>
                  <th className="matrix-corner">學生</th>
                  {filteredColumns.map((col) => (
                    <th key={col.id} className="matrix-col-head">
                      {editingColumnId === col.id ? (
                        <div className="assessment-name-editor">
                          <input className="assessment-name-input" value={editingColumnName} onChange={(event) => setEditingColumnName(event.target.value)} onKeyDown={(event) => handleColumnNameKeyDown(event, col.id)} aria-label={`修改${unitLabel}名稱`} autoFocus />
                          {withSegment && <input className="assessment-range-input" value={editingColumnSegment} onChange={(event) => setEditingColumnSegment(event.target.value)} onKeyDown={(event) => handleColumnNameKeyDown(event, col.id)} placeholder="範圍（選填）" aria-label={`修改${unitLabel}範圍`} />}
                          {hasSubjects && (
                            <select className="assessment-range-input" value={editingColumnSubject} onChange={(event) => setEditingColumnSubject(event.target.value)} aria-label={`修改${unitLabel}科目`}>
                              <option value="">（未指定科目）</option>
                              {cls.subjects.map((sub) => <option key={sub} value={sub}>{sub}</option>)}
                            </select>
                          )}
                          <div className="assessment-name-editor-actions">
                            <button className="btn-primary btn-xs" onClick={() => saveColumnName(col.id)} disabled={!editingColumnName.trim()}>儲存</button>
                            <button className="btn-ghost btn-xs" onClick={cancelEditingColumn}>取消</button>
                          </div>
                        </div>
                      ) : (
                        <div className="matrix-col-head-top">
                          <div className="matrix-col-name">{col.name}</div>
                          <div className="matrix-col-head-actions">
                            <IconBtn title={`修改${unitLabel}「${col.name}」的名稱${withSegment ? "、範圍" : ""}${hasSubjects ? "與科目" : ""}`} onClick={() => startEditingColumn(col)}><Pencil size={14} /></IconBtn>
                            <ConfirmDelete title={`刪除${unitLabel}「${col.name}」`} label="刪除這項？" onConfirm={() => removeColumn(col.id)} />
                          </div>
                        </div>
                      )}
                      {withSegment && col.date && <div className="matrix-col-date">{fmtDateShort(col.date, { weekday: false })}</div>}
                      {withSegment && <div className="matrix-col-range">{col.segment ? `範圍：${col.segment}` : "未填範圍"}</div>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rosterStudents.map((s) => (
                  <tr key={s.id}>
                    <td className="matrix-row-head">{s.name}{s.group && <small className="student-group-tag">{s.group}</small>}</td>
                    {filteredColumns.map((col) => {
                      const cell = (data.scores[col.id] || {})[s.id] || {};
                      const scoreInvalid = !isNonNegativeNumber(cell.score);
                      const band = scoreInvalid ? null : scoreBand(cell.score);
                      return (
                        <td key={col.id} className="matrix-cell">
                          <div className="matrix-cell-inputs">
                            <input className={"matrix-input" + (scoreInvalid ? " is-invalid" : band ? ` matrix-input-band-${band.key}` : "")} inputMode="decimal" value={cell.score ?? ""} onChange={(e) => setCell(col.id, s.id, "score", e.target.value)} placeholder="分數" aria-label={`${s.name} ${col.name}分數`} aria-invalid={scoreInvalid || undefined} title={scoreInvalid ? "請輸入 0 以上的數字" : undefined} />
                            {withRank && <input className="matrix-input matrix-input-sub" value={cell.rank ?? ""} onChange={(e) => setCell(col.id, s.id, "rank", e.target.value)} placeholder="班排/校排" aria-label={`${s.name} ${col.name}班排或校排`} />}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Fee tab                                                              */
/* ------------------------------------------------------------------ */

function num(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }
function isOverdue(c) { return !c.paid && c.periodEnd && c.periodEnd < todayStr(); }

function FeeTab({ cls }) {
  const [adding, setAdding] = useState(false);
  const [statusFilter, setStatusFilter] = useState("all"); // all | unpaid | paid
  const [studentFilter, setStudentFilter] = useState(null); // studentId | null
  const storageKeyName = `fee:${cls.id}`;
  const [data, setData, ready] = useCachedStore(storageKeyName, { charges: [] });

  const saveState = useDebouncedSave(data, storageKeyName, ready);

  function addCharge(charge) {
    setData((prev) => ({ charges: [...prev.charges, { id: genId(), paid: false, paidDate: "", ...charge }] }));
    setAdding(false);
  }
  function markPaid(id) {
    setData((prev) => ({ charges: prev.charges.map((c) => (c.id === id ? { ...c, paid: true, paidDate: todayStr() } : c)) }));
  }
  function undoPaid(id) {
    setData((prev) => ({ charges: prev.charges.map((c) => (c.id === id ? { ...c, paid: false, paidDate: "" } : c)) }));
  }
  function removeCharge(id) {
    setData((prev) => ({ charges: prev.charges.filter((c) => c.id !== id) }));
  }

  if (cls.students.length === 0) {
    return <div className="empty-note" style={{ marginTop: 12 }}>尚無學生，請至「學生與課表」新增。</div>;
  }

  // Build per-student status so it's possible to see at a glance who has
  // paid, who hasn't, and who's overdue — instead of scanning a flat
  // chronological list.
  const perStudent = cls.students.map((s) => {
    const charges = data.charges.filter((c) => c.studentId === s.id);
    const unpaid = charges.filter((c) => !c.paid);
    const overdue = unpaid.filter(isOverdue);
    const unpaidTotal = unpaid.reduce((sum, c) => sum + num(c.tuition) + num(c.materials) - num(c.discount), 0);
    const overdueTotal = overdue.reduce((sum, c) => sum + num(c.tuition) + num(c.materials) - num(c.discount), 0);
    const paidTotal = charges.filter((c) => c.paid).reduce((sum, c) => sum + num(c.tuition) + num(c.materials) - num(c.discount), 0);
    const state = overdue.length > 0 ? "overdue" : unpaid.length > 0 ? "unpaid" : charges.length > 0 ? "paid" : "none";
    return { student: s, charges, unpaidCount: unpaid.length, unpaidTotal, overdueCount: overdue.length, overdueTotal, paidTotal, state };
  }).filter((row) => row.state !== "none" || getMembership(row.student) !== "stopped");

  const order = { overdue: 0, unpaid: 1, none: 2, paid: 3 };
  const overview = perStudent.slice().sort((a, b) => order[a.state] - order[b.state] || a.student.name.localeCompare(b.student.name, "zh-Hant"));

  const overdueCountTotal = perStudent.filter((r) => r.state === "overdue").length;
  const overdueAmountTotal = perStudent.reduce((sum, r) => sum + r.overdueTotal, 0);
  const unpaidNotOverdueCountTotal = perStudent.filter((r) => r.state === "unpaid").length;
  const unpaidNotOverdueAmountTotal = perStudent.reduce((sum, r) => sum + (r.unpaidTotal - r.overdueTotal), 0);
  const paidAmountTotal = perStudent.reduce((sum, r) => sum + r.paidTotal, 0);

  function toggleStudentFilter(id) {
    setStudentFilter((prev) => (prev === id ? null : id));
  }

  let filtered = data.charges;
  if (statusFilter === "unpaid") filtered = filtered.filter((c) => !c.paid && !isOverdue(c));
  if (statusFilter === "overdue") filtered = filtered.filter(isOverdue);
  if (statusFilter === "paid") filtered = filtered.filter((c) => c.paid);
  if (studentFilter) filtered = filtered.filter((c) => c.studentId === studentFilter);
  const sorted = filtered.slice().sort((a, b) => (b.periodStart || "").localeCompare(a.periodStart || ""));

  return (
    <div>
      <div className="row-between" style={{ marginTop: 10 }}>
        <span />
        <div className="row-actions">
          <SaveIndicator status={saveState.status} onRetry={saveState.retry} />
          <button className="btn-primary btn-sm" onClick={() => setAdding(true)}><Plus size={16} /> 新增收費</button>
        </div>
      </div>

      {adding && <NewChargeForm students={cls.students.filter((s) => getMembership(s) !== "stopped")} onCancel={() => setAdding(false)} onCreate={addCharge} />}

      <div className="fee-overview" style={{ marginTop: 14 }}>
        <div className="fee-overview-stats">
          <span className="fee-stat fee-stat-overdue">逾期 {overdueCountTotal} 人・${overdueAmountTotal}</span>
          <span className="fee-stat fee-stat-bad">未收（未逾期）{unpaidNotOverdueCountTotal} 人・${unpaidNotOverdueAmountTotal}</span>
          <span className="fee-stat fee-stat-good">已收金額 ${paidAmountTotal}</span>
        </div>
        <div className="fee-chip-grid">
          {overview.map(({ student, unpaidTotal, overdueTotal, state }) => (
            <button
              key={student.id}
              type="button"
              className={"fee-chip fee-chip-" + state + (studentFilter === student.id ? " fee-chip-active" : "")}
              onClick={() => toggleStudentFilter(student.id)}
              title={state === "overdue" ? `逾期 $${overdueTotal}` : state === "unpaid" ? `未收 $${unpaidTotal}` : state === "paid" ? "已收清" : "尚無收費紀錄"}
            >
              <span className="fee-chip-name">{student.name}</span>
              <span className="fee-chip-status">
                {state === "overdue" ? `逾期 $${overdueTotal}` : state === "unpaid" ? `未收 $${unpaidTotal}` : state === "paid" ? "已收清" : "無紀錄"}
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="row-between" style={{ marginTop: 14 }}>
        <div className="segmented">
          <button className={"segmented-btn" + (statusFilter === "all" ? " active" : "")} onClick={() => setStatusFilter("all")}>全部</button>
          <button className={"segmented-btn" + (statusFilter === "overdue" ? " active" : "")} onClick={() => setStatusFilter("overdue")}>逾期</button>
          <button className={"segmented-btn" + (statusFilter === "unpaid" ? " active" : "")} onClick={() => setStatusFilter("unpaid")}>未收</button>
          <button className={"segmented-btn" + (statusFilter === "paid" ? " active" : "")} onClick={() => setStatusFilter("paid")}>已收</button>
        </div>
        {studentFilter && (
          <button className="btn-ghost btn-xs" onClick={() => setStudentFilter(null)}>
            清除「{cls.students.find((s) => s.id === studentFilter)?.name}」篩選
          </button>
        )}
      </div>

      <div className="card-list" style={{ marginTop: 12 }}>
        {sorted.map((c) => {
          const student = cls.students.find((s) => s.id === c.studentId);
          const total = num(c.tuition) + num(c.materials) - num(c.discount);
          const overdue = isOverdue(c);
          return (
            <div key={c.id} className="fee-card">
              <div className="fee-card-top">
                <div>
                  <div className="fee-card-name">{student ? student.name : "（已移除的學生）"}</div>
                  <div className="fee-card-period">{c.periodStart ? fmtDate(c.periodStart, { weekday: false }) : "?"} ～ {c.periodEnd ? fmtDate(c.periodEnd, { weekday: false }) : "?"}</div>
                </div>
                <span className={"tag " + (c.paid ? "tag-good" : overdue ? "tag-overdue" : "tag-bad")}>
                  {c.paid ? `已收 ${c.paidDate ? fmtDate(c.paidDate, { weekday: false }) : ""}` : overdue ? "逾期" : "未收"}
                </span>
              </div>
              <div className="fee-card-breakdown">
                <span>金額 {num(c.tuition)}</span>
                <span>+ 教材 {num(c.materials)}</span>
                <span>− 折扣 {num(c.discount)}</span>
                <span className="fee-card-total">＝ 總金額 {total}</span>
              </div>
              <div className="row-actions" style={{ marginTop: 8 }}>
                {c.paid ? (
                  <button className="btn-ghost btn-xs" onClick={() => undoPaid(c.id)}>取消收費</button>
                ) : (
                  <button className="btn-primary btn-sm" onClick={() => markPaid(c.id)}><BadgeCheck size={14} /> 收費</button>
                )}
                <ConfirmDelete label="刪除這筆收費？" onConfirm={() => removeCharge(c.id)} />
              </div>
            </div>
          );
        })}
        {sorted.length === 0 && <div className="empty-note">{data.charges.length === 0 ? "尚無收費紀錄。" : "沒有符合條件的紀錄。"}</div>}
      </div>
    </div>
  );
}

function NewChargeForm({ students, onCancel, onCreate }) {
  const [studentId, setStudentId] = useState(students[0]?.id || "");
  const [periodStart, setPeriodStart] = useState(todayStr());
  const [periodEnd, setPeriodEnd] = useState(todayStr());
  const [tuition, setTuition] = useState("");
  const [materials, setMaterials] = useState("");
  const [discount, setDiscount] = useState("");
  const [givenDate, setGivenDate] = useState("");
  const total = num(tuition) + num(materials) - num(discount);
  const validationError = !studentId
    ? "目前沒有可建立收費的在學學生。"
    : periodStart && periodEnd && periodEnd < periodStart
      ? "收費區間結束日不能早於起始日。"
      : !isNonNegativeNumber(tuition) || !isNonNegativeNumber(materials) || !isNonNegativeNumber(discount)
        ? "金額、教材費與折扣必須為 0 以上的數字。"
        : "";

  return (
    <div className="form-card" style={{ marginTop: 10 }}>
      <div className="form-grid">
        <label className="field"><span>學生</span>
          <select value={studentId} onChange={(e) => setStudentId(e.target.value)}>
            {students.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <label className="field"><span>發收費袋日期（選填）</span><DateField value={givenDate} onChange={setGivenDate} clearable aria-label="發收費袋日期" /></label>
        <label className="field"><span>收費區間起</span><DateField value={periodStart} onChange={setPeriodStart} clearable aria-label="收費區間起" /></label>
        <label className="field"><span>收費區間迄</span><DateField value={periodEnd} onChange={setPeriodEnd} clearable aria-label="收費區間迄" /></label>
        <label className="field"><span>金額</span><input inputMode="numeric" value={tuition} onChange={(e) => setTuition(e.target.value)} placeholder="0" /></label>
        <label className="field"><span>教材費</span><input inputMode="numeric" value={materials} onChange={(e) => setMaterials(e.target.value)} placeholder="0" /></label>
        <label className="field"><span>折扣</span><input inputMode="numeric" value={discount} onChange={(e) => setDiscount(e.target.value)} placeholder="0" /></label>
        <div className="field"><span>總金額</span><div className="computed-total">{total}</div></div>
      </div>
      {validationError && <div className="field-error" role="alert" style={{ marginTop: 8 }}>{validationError}</div>}
      <div className="form-actions">
        <button className="btn-ghost" onClick={onCancel}>取消</button>
        <button className="btn-primary" disabled={Boolean(validationError)} onClick={() => { if (!validationError) onCreate({ studentId, periodStart, periodEnd, tuition, materials, discount, givenDate }); }}>新增</button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Roster & schedule tab                                               */
/* ------------------------------------------------------------------ */

function RosterTab({ cls, knownSchools, studentIndex, onUpdateClass, onPurgeStudent }) {
  return (
    <div>
      <ClassInfoEditor cls={cls} onUpdateClass={onUpdateClass} />
      <OrphanRecovery cls={cls} onUpdateClass={onUpdateClass} onPurgeStudent={onPurgeStudent} />
      <StudentEditor cls={cls} knownSchools={knownSchools} studentIndex={studentIndex} onUpdateClass={onUpdateClass} onPurgeStudent={onPurgeStudent} />
      <SubjectEditor cls={cls} onUpdateClass={onUpdateClass} />
      <ScheduleEditor cls={cls} onUpdateClass={onUpdateClass} />
      <OverrideList cls={cls} onUpdateClass={onUpdateClass} />
    </div>
  );
}

/* Finds studentIds that still appear inside stored attendance / quiz /
   exam / fee data but have no matching entry in cls.students anymore
   (this happens to any student that was permanently deleted, e.g.
   before the "停止上課" option existed instead of hard delete). Lets
   the person reattach a name to that exact id so every historical row
   across every tab reconnects immediately — nothing needs to be
   re-entered. */
function OrphanRecovery({ cls, onUpdateClass, onPurgeStudent }) {
  const [loading, setLoading] = useState(true);
  const [orphans, setOrphans] = useState([]);
  const [names, setNames] = useState({});
  const [purgingId, setPurgingId] = useState(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      let attendance, quiz, exam, fee;
      try {
        [attendance, quiz, exam, fee] = await Promise.all([
          loadKey(`attendance:${cls.id}`, {}),
          loadKey(`quiz:${cls.id}`, { columns: [], scores: {} }),
          loadKey(`exam:${cls.id}`, { columns: [], scores: {} }),
          loadKey(`fee:${cls.id}`, { charges: [] }),
        ]);
      } catch {
        if (!cancelled) { setOrphans([]); setLoading(false); }
        return;
      }
      const knownIds = new Set(cls.students.map((s) => s.id));
      const info = {}; // id -> { attDates: [], quizCount, examCount, feeCount }
      function touch(id) {
        if (!info[id]) info[id] = { attDates: [], quizCount: 0, examCount: 0, feeCount: 0 };
        return info[id];
      }
      Object.entries(attendance).forEach(([date, day]) => {
        Object.keys(day.records || {}).forEach((id) => { touch(id).attDates.push(date); });
      });
      Object.values(quiz.scores || {}).forEach((colScores) => {
        Object.keys(colScores).forEach((id) => { touch(id).quizCount += 1; });
      });
      Object.values(exam.scores || {}).forEach((colScores) => {
        Object.keys(colScores).forEach((id) => { touch(id).examCount += 1; });
      });
      (fee.charges || []).forEach((c) => { touch(c.studentId).feeCount += 1; });

      const list = Object.keys(info)
        .filter((id) => !knownIds.has(id))
        .map((id) => {
          const d = info[id].attDates.sort();
          return {
            id,
            attCount: d.length,
            attFirst: d[0] || null,
            attLast: d[d.length - 1] || null,
            quizCount: info[id].quizCount,
            examCount: info[id].examCount,
            feeCount: info[id].feeCount,
          };
        });
      if (!cancelled) { setOrphans(list); setLoading(false); }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cls.id, cls.students.length]);

  async function purge(o) {
    if (purgingId) return;
    setPurgingId(o.id);
    const ok = await onPurgeStudent(o.id);
    setPurgingId(null);
    if (ok) setOrphans((prev) => prev.filter((x) => x.id !== o.id));
  }

  function restore(o) {
    const name = (names[o.id] || "").trim();
    if (!name) return;
    onUpdateClass((c) => ({
      ...c,
      students: [...c.students, { id: o.id, name, school: "", membership: "stopped", endDate: o.attLast || "" }],
    }));
    setOrphans((prev) => prev.filter((x) => x.id !== o.id));
  }

  if (loading || orphans.length === 0) return null;

  return (
    <div className="panel panel-warning">
      <div className="panel-title"><Users size={15} /> 找到 {orphans.length} 位「消失的學生」紀錄</div>
      <div className="section-hint" style={{ marginBottom: 10 }}>
        以下 ID 的學生已被刪除，但紀錄仍在。填入姓名並按「還原」即可接回（狀態為已停止上課）。
      </div>
      {orphans.map((o) => (
        <div key={o.id} className="orphan-row">
          <div className="orphan-info">
            {o.attCount > 0 && <span>出缺勤 {o.attCount} 筆（{o.attFirst} ～ {o.attLast}）</span>}
            {o.quizCount > 0 && <span>平時考 {o.quizCount} 筆</span>}
            {o.examCount > 0 && <span>段考 {o.examCount} 筆</span>}
            {o.feeCount > 0 && <span>收費 {o.feeCount} 筆</span>}
          </div>
          <div className="row-actions">
            <input className="student-input" placeholder="姓名" value={names[o.id] || ""} onChange={(e) => setNames((prev) => ({ ...prev, [o.id]: e.target.value }))} />
            <button className="btn-primary btn-sm" onClick={() => restore(o)}>還原</button>
            <ConfirmDelete
              buttonLabel={purgingId === o.id ? "清除中…" : "永久清除全部紀錄"}
              title="永久清除這位學生在本班的所有歷史資料"
              label={`將永久刪除這位學生的全部資料：出缺勤 ${o.attCount} 筆、平時考 ${o.quizCount} 筆、段考 ${o.examCount} 筆、收費 ${o.feeCount} 筆。此操作無法復原，確定繼續？`}
              onConfirm={() => purge(o)}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

function ClassInfoEditor({ cls, onUpdateClass }) {
  const [name, setName] = useState(cls.name);
  const [subject, setSubject] = useState(cls.subject);
  const [grade, setGrade] = useState(cls.grade);
  const draftRef = useRef({ name: cls.name, subject: cls.subject, grade: cls.grade, dirty: false });
  const timerRef = useRef(null);

  useEffect(() => {
    setName(cls.name);
    setSubject(cls.subject);
    setGrade(cls.grade);
    draftRef.current = { name: cls.name, subject: cls.subject, grade: cls.grade, dirty: false };
  }, [cls.id]);

  function flushSave() {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!draftRef.current.dirty) return;
    draftRef.current.dirty = false;
    const { name: nextName, subject: nextSubject, grade: nextGrade } = draftRef.current;
    onUpdateClass((c) => ({ ...c, name: nextName.trim() || c.name, subject: nextSubject.trim(), grade: nextGrade.trim() }));
  }

  useEffect(() => () => flushSave(), []);

  function updateField(field, value) {
    if (field === "name") setName(value);
    else if (field === "subject") setSubject(value);
    else if (field === "grade") setGrade(value);
    draftRef.current = { ...draftRef.current, [field]: value, dirty: true };
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(flushSave, 350);
  }

  return (
    <div className="panel">
      <div className="panel-title"><Pencil size={15} /> 班級資訊</div>
      <div className="section-hint" style={{ marginBottom: 8 }}>班級名稱可直接修改（如升學年），歷史紀錄不受影響。</div>
      <div className="form-grid">
        <label className="field"><span>班級名稱</span><input value={name} onChange={(e) => updateField("name", e.target.value)} onBlur={flushSave} /></label>
        <label className="field"><span>科目</span><input value={subject} onChange={(e) => updateField("subject", e.target.value)} onBlur={flushSave} /></label>
        <label className="field"><span>年級</span><input value={grade} onChange={(e) => updateField("grade", e.target.value)} onBlur={flushSave} /></label>
      </div>
    </div>
  );
}

/* School picker: real dropdown of every school seen across all classes,
   plus an explicit "add a new school" flow (works reliably on iPad Safari,
   unlike a bare <input list=...> datalist). */
function SchoolField({ value, onChange, knownSchools }) {
  const [addingNew, setAddingNew] = useState(false);
  const [draft, setDraft] = useState("");

  if (addingNew) {
    return (
      <div className="school-add-row">
        <input className="student-input" autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="輸入新學校名稱" />
        <IconBtn title="確定新增" onClick={() => { if (draft.trim()) onChange(draft.trim()); setAddingNew(false); setDraft(""); }}><Check size={15} /></IconBtn>
        <IconBtn title="取消" onClick={() => { setAddingNew(false); setDraft(""); }}><X size={15} /></IconBtn>
      </div>
    );
  }
  return (
    <select
      className="student-input"
      value={value || ""}
      onChange={(e) => { if (e.target.value === "__new__") setAddingNew(true); else onChange(e.target.value); }}
    >
      <option value="">（未選擇學校）</option>
      {value && !knownSchools.includes(value) && <option value={value}>{value}</option>}
      {knownSchools.map((sc) => <option key={sc} value={sc}>{sc}</option>)}
      <option value="__new__">新增學校…</option>
    </select>
  );
}

function StudentEditor({ cls, knownSchools, studentIndex, onUpdateClass, onPurgeStudent }) {
  const [name, setName] = useState("");
  const [school, setSchool] = useState("");
  const [group, setGroup] = useState("");
  const [isNewStudent, setIsNewStudent] = useState(true);
  const [purgingId, setPurgingId] = useState(null);
  const [attendance] = useCachedStore(`attendance:${cls.id}`, {});

  const today = todayStr();
  const enrolled = cls.students.filter((s) => membershipAtDate(s, today, attendance) !== "stopped");
  const stopped = cls.students.filter((s) => membershipAtDate(s, today, attendance) === "stopped");

  function add() {
    if (!name.trim()) return;
    onUpdateClass((c) => ({
      ...c,
      students: [...c.students, { id: genId(), name: name.trim(), school: school.trim(), group, joinDate: today, forceActive: !isNewStudent }],
    }));
    setName(""); setSchool(""); setGroup("");
  }
  function stop(id) {
    onUpdateClass((c) => ({ ...c, students: c.students.map((s) => (s.id === id ? { ...s, endDate: today, resumeDate: "" } : s)) }));
  }
  function reactivate(id) {
    onUpdateClass((c) => ({ ...c, students: c.students.map((s) => (s.id === id ? { ...s, resumeDate: today, membership: "active", active: true } : s)) }));
  }
  function cancelStop(id) {
    onUpdateClass((c) => ({ ...c, students: c.students.map((s) => (s.id === id ? { ...s, endDate: "", resumeDate: "", membership: "active", active: true } : s)) }));
  }
  function toggleForce(id, current) {
    onUpdateClass((c) => ({
      ...c,
      students: c.students.map((s) => (s.id === id ? toggleTrial(s, current) : s)),
    }));
  }
  async function removePermanently(id) {
    if (purgingId) return;
    setPurgingId(id);
    const ok = await onPurgeStudent(id);
    setPurgingId(null);
    if (ok) {
      onUpdateClass((c) => ({ ...c, students: c.students.filter((s) => s.id !== id) }));
    }
  }
  function edit(id, field, value) {
    onUpdateClass((c) => ({ ...c, students: c.students.map((s) => (s.id === id ? { ...s, [field]: value } : s)) }));
  }

  return (
    <div className="panel">
      <div className="panel-title"><Users size={15} /> 學生名單</div>
      {enrolled.map((s) => {
        const membership = membershipAtDate(s, today, attendance);
        const displayStudent = studentDisplay(s, studentIndex, cls);
        return (
          <div key={s.id} className="student-row roster-row">
            <input className="student-input" value={s.name} onChange={(e) => edit(s.id, "name", e.target.value)} placeholder="姓名" />
            <SchoolField value={displayStudent.school} knownSchools={knownSchools} onChange={(v) => edit(s.id, "school", v)} />
            <select className="student-input student-group-select" value={displayStudent.group || ""} onChange={(e) => edit(s.id, "group", e.target.value)} aria-label={`${displayStudent.name}分組`}>
              {STUDENT_GROUPS.map((option) => <option key={option || "none"} value={option}>{option || "未分組／不適用"}</option>)}
            </select>
            <div className="roster-actions">
              {s.endDate && <button className="btn-ghost btn-xs" title="清除停班日期（誤按停班時使用）" onClick={() => cancelStop(s.id)}>撤銷停班紀錄</button>}
              <button className="btn-ghost btn-xs" title="試聽滿兩堂自動轉為班內生；可手動提前轉正或延長試聽" onClick={() => toggleForce(s.id, membership)}>
                {membership === "trial" ? <><span className="trial-tag">試</span>轉為班內生</> : "設為試聽生"}
              </button>
              <ConfirmAction label={`將 ${displayStudent.name} 標記為停班？不再出現在點名表，歷史紀錄保留。`} confirmText="確定停班" onConfirm={() => stop(s.id)}>
                <Archive size={13} /> 停班
              </ConfirmAction>
            </div>
          </div>
        );
      })}
      <div className="student-row roster-row">
        <input className="student-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="新學生姓名" />
        <SchoolField value={school} knownSchools={knownSchools} onChange={setSchool} />
        <select className="student-input student-group-select" value={group} onChange={(e) => setGroup(e.target.value)} aria-label="新學生分組">
          {STUDENT_GROUPS.map((option) => <option key={option || "none"} value={option}>{option || "未分組／不適用"}</option>)}
        </select>
        <div className="roster-actions">
          <label className="trial-check">
            <input type="checkbox" checked={isNewStudent} onChange={(e) => setIsNewStudent(e.target.checked)} />
            <span>新生（先試聽兩堂）</span>
          </label>
          <IconBtn title="新增" onClick={add}><Plus size={15} /></IconBtn>
        </div>
      </div>

      {stopped.length > 0 && (
        <>
          <div className="section-hint" style={{ marginTop: 14, marginBottom: 6 }}>
            已停班（不在點名表，歷史紀錄保留）。誤按請「撤銷停班」；離班後回來請「今天復課」，不要重複新增同名學生。
          </div>
          {stopped.map((s) => {
            const displayStudent = studentDisplay(s, studentIndex, cls);
            return (
              <div key={s.id} className="student-row student-row-inactive roster-row">
                <input className="student-input student-inactive-name-input" value={s.name || displayStudent.name} onChange={(e) => edit(s.id, "name", e.target.value)} placeholder="姓名" />
                <SchoolField value={displayStudent.school} knownSchools={knownSchools} onChange={(v) => edit(s.id, "school", v)} />
                <select className="student-input student-group-select" value={displayStudent.group || ""} onChange={(e) => edit(s.id, "group", e.target.value)} aria-label={`${displayStudent.name}分組`}>
                  {STUDENT_GROUPS.map((option) => <option key={option || "none"} value={option}>{option || "未分組／不適用"}</option>)}
                </select>
                <div className="roster-actions">
                  <span className="student-inactive-date">{s.endDate ? `停班於 ${fmtDate(s.endDate, { weekday: false })}` : ""}</span>
                  <button className="btn-primary btn-xs" title="清除停班日期（誤按時使用）" onClick={() => cancelStop(s.id)}>撤銷停班</button>
                  <button className="btn-ghost btn-xs" title="從今天起復課" onClick={() => reactivate(s.id)}>今天復課</button>
                  <ConfirmDelete buttonLabel={purgingId === s.id ? "刪除中…" : undefined} label={`永久刪除${displayStudent.name}在本班的所有資料？`} onConfirm={() => removePermanently(s.id)} />
                </div>
              </div>
            );
          })}
        </>
      )}
    </div>
  );
}

function SubjectEditor({ cls, onUpdateClass }) {
  const [name, setName] = useState("");
  const subjects = cls.subjects || [];

  function add() {
    if (!name.trim() || subjects.includes(name.trim())) return;
    onUpdateClass((c) => ({ ...c, subjects: [...(c.subjects || []), name.trim()] }));
    setName("");
  }
  function remove(sub) {
    onUpdateClass((c) => ({ ...c, subjects: (c.subjects || []).filter((s) => s !== sub) }));
  }

  return (
    <div className="panel">
      <div className="panel-title"><CircleDot size={15} /> 分科設定</div>
      <div className="section-hint" style={{ marginBottom: 8 }}>同班有多個科目時在此新增，平時考／段考會依科目分開統計。</div>
      <div className="chip-row" style={{ marginBottom: 8 }}>
        {subjects.map((sub) => (
          <span key={sub} className="chip chip-removable">{sub}<button onClick={() => remove(sub)} aria-label={`移除 ${sub}`} title={`移除 ${sub}`}><X size={12} /></button></span>
        ))}
        {subjects.length === 0 && <span className="empty-note">未分科</span>}
      </div>
      <div className="student-row">
        <input className="student-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="新增科目，例：物理" />
        <IconBtn title="新增" onClick={add}><Plus size={15} /></IconBtn>
      </div>
    </div>
  );
}

function ScheduleEditor({ cls, onUpdateClass }) {
  const [adding, setAdding] = useState(false);
  const [dayOfWeek, setDayOfWeek] = useState(2);
  const [interval, setIntervalVal] = useState(1);
  const [anchorDate, setAnchorDate] = useState(todayStr());
  const [effectiveFrom, setEffectiveFrom] = useState(todayStr());
  const [effectiveTo, setEffectiveTo] = useState("");
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [endingRuleId, setEndingRuleId] = useState(null);
  const [endingDate, setEndingDate] = useState(todayStr());

  function addRule() {
    const rule = { id: genId(), dayOfWeek: Number(dayOfWeek), interval: Number(interval), anchorDate: Number(interval) === 2 ? anchorDate : "", effectiveFrom, effectiveTo: effectiveTo || null, startTime, endTime };
    onUpdateClass((c) => ({ ...c, scheduleRules: [...(c.scheduleRules || []), rule] }));
    setAdding(false);
  }
  function confirmEndRule() {
    onUpdateClass((c) => ({ ...c, scheduleRules: c.scheduleRules.map((r) => (r.id === endingRuleId ? { ...r, effectiveTo: endingDate } : r)) }));
    setEndingRuleId(null);
  }
  function removeRule(id) {
    onUpdateClass((c) => ({ ...c, scheduleRules: c.scheduleRules.filter((r) => r.id !== id) }));
  }

  return (
    <div className="panel">
      <div className="panel-title"><CalendarDays size={15} /> 課表規則</div>
      <div className="rule-list">
        {(cls.scheduleRules || []).map((r) => {
          const active = !r.effectiveTo || r.effectiveTo >= todayStr();
          return (
            <div key={r.id} className={"rule-chip" + (active ? "" : " rule-chip-past")}>
              <span>
                {ruleWeekLabel(r.interval, r.dayOfWeek)}{formatTimeRange(r.startTime, r.endTime) ? ` ${formatTimeRange(r.startTime, r.endTime)}` : ""}
                {"　"}生效：{fmtDateRange(r.effectiveFrom, r.effectiveTo)}
              </span>
              {endingRuleId === r.id ? (
                <span className="confirm-inline">
                  <DateField className="date-nav-picker" showWeekday={false} value={endingDate} onChange={setEndingDate} aria-label="結束日期" />
                  <button className="btn-ghost btn-xs" onClick={() => setEndingRuleId(null)}>取消</button>
                  <button className="btn-primary btn-sm" onClick={confirmEndRule}>確定</button>
                </span>
              ) : (
                <div className="row-actions">
                  {active && <button className="btn-ghost btn-xs" onClick={() => { setEndingRuleId(r.id); setEndingDate(todayStr()); }}>結束此規則</button>}
                  <ConfirmDelete label="刪除這條規則？" onConfirm={() => removeRule(r.id)} />
                </div>
              )}
            </div>
          );
        })}
        {(cls.scheduleRules || []).length === 0 && <div className="empty-note">尚無課表規則。</div>}
      </div>

      {adding ? (
        <div className="form-card" style={{ marginTop: 10 }}>
          <div className="form-grid">
            <label className="field"><span>星期</span>
              <select value={dayOfWeek} onChange={(e) => setDayOfWeek(e.target.value)}>
                {WEEKDAY_FULL.map((w, i) => <option key={i} value={i}>週{w}</option>)}
              </select>
            </label>
            <label className="field"><span>頻率</span>
              <select value={interval} onChange={(e) => setIntervalVal(e.target.value)}>
                <option value={1}>每週</option><option value={2}>隔週</option>
              </select>
            </label>
            <label className="field"><span>上課開始時間（選填）</span><TimeField value={startTime} onChange={setStartTime} aria-label="上課開始時間（24 小時制）" /></label>
            <label className="field"><span>上課結束時間（選填）</span><TimeField value={endTime} onChange={setEndTime} aria-label="上課結束時間（24 小時制）" /></label>
            {Number(interval) === 2 && (
              <label className="field"><span>基準上課日（用來判斷單雙週）</span><DateField value={anchorDate} onChange={setAnchorDate} clearable aria-label="基準上課日" /></label>
            )}
            <label className="field"><span>生效起始日</span><DateField value={effectiveFrom} onChange={setEffectiveFrom} clearable aria-label="生效起始日" /></label>
            <label className="field"><span>生效結束日（留空＝持續）</span><DateField value={effectiveTo} onChange={setEffectiveTo} clearable placeholder="持續（不設結束日）" aria-label="生效結束日" /></label>
          </div>
          <div className="form-actions">
            <button className="btn-ghost" onClick={() => setAdding(false)}>取消</button>
            <button className="btn-primary" onClick={addRule}>新增規則</button>
          </div>
        </div>
      ) : (
        <button className="btn-primary btn-sm" style={{ marginTop: 10 }} onClick={() => setAdding(true)}><Plus size={16} /> 新增排課規則</button>
      )}
      <div className="hint-block">調整課表：新規則的生效起始日設為未來日期，並為舊規則填生效結束日，過去的紀錄才不會被改動。</div>
    </div>
  );
}

function OverrideList({ cls, onUpdateClass }) {
  const overrides = (cls.overrides || []).slice().sort((a, b) => b.date.localeCompare(a.date));
  function remove(date) {
    onUpdateClass((c) => ({ ...c, overrides: c.overrides.filter((o) => o.date !== date) }));
  }
  if (overrides.length === 0) return null;
  return (
    <div className="panel">
      <div className="panel-title"><Pencil size={15} /> 單次調整紀錄</div>
      <div className="rule-list">
        {overrides.map((o) => (
          <div key={o.date} className="rule-chip">
            <span>{fmtDate(o.date)} · {o.action === "add" ? "新增上課" : "取消上課"}{o.time ? ` · ${o.time}` : ""}{o.note ? ` · ${o.note}` : ""}</span>
            <ConfirmDelete label="移除此調整？" onConfirm={() => remove(o.date)} />
          </div>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Styles                                                                */
/* ------------------------------------------------------------------ */

const CSS = `
${FONT_IMPORT_CSS}
${THEME_VARS_CSS}
* { box-sizing: border-box; }
.shell { min-height: 100vh; width: 100%; overflow-x: hidden; background: var(--paper); color: var(--ink); font-family: 'Noto Sans TC', sans-serif; padding-bottom: 40px; }
.loading { padding: 40px; text-align: center; color: var(--ink-soft); }
.load-error-screen { max-width: 440px; margin: 60px auto; padding: 24px; background: #FFFFFF; border: 1px solid #E4DFD3; border-radius: 14px; text-align: center; line-height: 1.7; }
.load-error-title { font-size: 18px; font-weight: 700; margin-bottom: 6px; }
.load-error-banner { display: flex; gap: 12px; align-items: center; justify-content: space-between; flex-wrap: wrap; margin: 12px 16px 0; padding: 10px 14px; border-radius: 10px; background: #FBEDEA; border: 1px solid #E8B8B0; color: #8C332E; font-size: 14px; line-height: 1.6; }

.topnav { position: sticky; top: 0; z-index: 10; display: flex; align-items: center; gap: 12px; padding: 14px 16px; background: var(--paper); border-bottom: 1px solid var(--line); flex-wrap: wrap; }
.brand { display: flex; align-items: center; gap: 8px; margin-right: 4px; }
.brand-mark { width: 28px; height: 28px; border-radius: 6px; background: var(--brass); color: white; display: flex; align-items: center; justify-content: center; font-family: 'Noto Serif TC', serif; font-weight: 700; font-size: 14px; transform: rotate(-4deg); }
.brand-text { font-family: 'Noto Serif TC', serif; font-weight: 700; font-size: 16px; }

.nav-pills { display: flex; gap: 6px; }
.nav-pills-center { margin: 0 auto; }
.nav-pills-sub { margin-bottom: 2px; }
.pill-warning { background: #FBEAE9; color: #8C332E; border-color: #F0C6C3; }

.topnav-actions { display: flex; align-items: center; gap: 10px; }
  .save-indicator { font-size: 11px; color: var(--ink-soft); font-family: 'IBM Plex Mono', monospace; white-space: nowrap; }
  .save-indicator-error { border: none; background: none; color: #B23A34; cursor: pointer; font-family: inherit; padding: 0; text-decoration: underline; }

.toast { position: sticky; top: 58px; z-index: 9; margin: 0 16px 0; max-width: 1148px; margin-left: auto; margin-right: auto; background: var(--ink); color: white; border-radius: 10px; padding: 10px 14px; font-size: 13px; display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 10px; }
.toast button { background: none; border: none; color: white; opacity: 0.7; cursor: pointer; display: flex; }

.backup-warning { display: flex; align-items: center; justify-content: space-between; gap: 10px; background: #FBEAE9; border: 1px solid #F0C6C3; color: #8C332E; border-radius: 10px; padding: 10px 14px; font-size: 13px; margin-bottom: 12px; flex-wrap: wrap; }

.view-pad { padding: 16px; max-width: 1180px; margin: 0 auto; }
.view-pad-attendance { max-width: 1180px; }

.section-label { font-family: 'Noto Serif TC', serif; font-weight: 700; font-size: 15px; margin: 18px 0 10px; }
.section-hint { font-size: 12px; color: var(--ink-soft); }

.calendar { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 12px; }
.calendar-header { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.calendar-title-group { display: flex; align-items: center; gap: 5px; min-width: 0; }
.calendar-title { font-family: 'Noto Serif TC', serif; font-weight: 700; font-size: 15px; white-space: nowrap; }
.calendar-header-actions { display: flex; align-items: center; justify-content: flex-end; gap: 7px; min-width: 0; }
.calendar-weekdays { display: grid; grid-template-columns: repeat(7,1fr); text-align: center; font-size: 11px; color: var(--ink-soft); margin-bottom: 4px; }
.calendar-grid { display: grid; grid-template-columns: repeat(7,1fr); gap: 3px; }
.calendar-cell { min-height: 74px; border: 1px solid transparent; background: none; border-radius: 10px; display: flex; flex-direction: column; align-items: stretch; justify-content: flex-start; gap: 3px; padding: 6px 3px 4px; cursor: pointer; font-family: inherit; overflow: hidden; }
.calendar-cell-num { font-family: 'IBM Plex Mono', monospace; font-size: 12px; text-align: center; }
.calendar-cell-out { opacity: 0.38; }
.calendar-cell-dots { display: flex; align-self: center; gap: 2px; height: 5px; }
.calendar-cell-event-labels { display: flex; flex-direction: column; align-items: stretch; gap: 2px; width: 100%; min-height: 0; overflow: hidden; }
.calendar-event-label { display: block; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; border-left: 3px solid; border-radius: 6px; padding: 2px 3px; font-size: 11px; line-height: 1.2; text-align: left; }
.calendar-event-label-range { background: #F0EAF5 !important; }
.calendar-event-label-scattered { border-style: dashed; }
.calendar-event-label-start { border-top-left-radius: 6px; border-bottom-left-radius: 6px; }
.calendar-event-label-end { border-top-right-radius: 6px; border-bottom-right-radius: 6px; }
.calendar-event-more { color: var(--ink-soft); font-size: 11px; text-align: left; padding-left: 4px; }
.calendar-cell-holiday { background: #FFF1EE; color: #8C332E; }
.calendar-cell-selected { border-color: var(--ink); background: #F1F1EE; }
.calendar-cell-selected.calendar-cell-holiday { background: #FFE1DC; }
.calendar-cell-today { box-shadow: 0 0 0 2px var(--brass-soft); border-color: var(--brass); }
.dot, .event-dot { width: 5px; height: 5px; border-radius: 50%; display: inline-block; flex-shrink: 0; }
.event-dot-large { width: 9px; height: 9px; margin-top: 4px; }
.calendar-events-panel { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 10px 14px; margin-top: 14px; }
.calendar-events-heading { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.calendar-events-title { margin: 0; }
.calendar-events-count, .calendar-event-duration { color: var(--ink-soft); font-size: 11px; font-family: 'IBM Plex Mono', monospace; white-space: nowrap; }
.calendar-event-list { display: flex; flex-direction: column; gap: 2px; margin-top: 8px; }
.calendar-event-row { display: flex; align-items: center; gap: 9px; padding: 6px 0; border-top: 1px solid var(--line); }
.calendar-event-body { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 2px; }
.calendar-event-name { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 13px; font-weight: 700; }
.calendar-event-schools { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: var(--ink-soft); font-size: 11px; }
.calendar-event-note { color: var(--ink-soft); font-size: 12px; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; }
/* a row with a note has two or three lines: align everything to the first line instead of the middle */
.calendar-event-row.has-note { align-items: flex-start; }
.calendar-event-row.has-note .event-dot-large { margin-top: 5px; }
.calendar-event-row.has-note .calendar-event-duration { margin-top: 4px; }
.calendar-event-form { margin-top: 10px; }
  .calendar-event-note-field { grid-column: 1 / -1; }
  .calendar-schools-field { min-width: 0; grid-column: 1 / -1; }
  .school-multi-picker { position: relative; }
  .school-multi-picker summary { list-style: none; border: 1px solid var(--line); border-radius: 8px; padding: 7px 10px; background: var(--card); color: var(--ink); font-size: 13px; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .school-multi-picker summary::-webkit-details-marker { display: none; }
  .school-multi-picker[open] summary { border-color: var(--brass); }
  .school-multi-options { position: absolute; z-index: 3; left: 0; right: 0; display: flex; flex-direction: column; gap: 3px; max-height: 190px; overflow: auto; margin-top: 4px; padding: 7px 9px; background: var(--card); border: 1px solid var(--line); border-radius: 8px; box-shadow: 0 8px 20px rgba(33,38,43,0.12); }
  .school-multi-options label { display: flex; align-items: center; gap: 7px; width: 100%; min-height: 27px; padding: 2px; font-size: 12px; white-space: nowrap; }
  .school-multi-options input { accent-color: var(--brass); }
  .calendar-date-picker-row { display: flex; align-items: center; gap: 6px; }
  .calendar-date-picker-row input { min-width: 0; flex: 1; }
  .calendar-selected-dates { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; margin-top: 10px; }
  .calendar-selected-dates-label { color: var(--ink-soft); font-size: 11px; }
  .calendar-date-chip { display: inline-flex; align-items: center; gap: 4px; border: 1px solid var(--line); border-radius: 999px; padding: 4px 7px; background: #F8F5EE; color: var(--ink-soft); font-size: 11px; font-family: 'IBM Plex Mono', monospace; }
  .calendar-date-chip button { display: inline-flex; align-items: center; border: 0; padding: 0; background: none; color: var(--ink-soft); }
  .calendar-date-chip button:disabled { opacity: var(--disabled-opacity); cursor: not-allowed; }

.card-list { display: flex; flex-direction: column; gap: 8px; }

.class-card { display: flex; align-items: center; gap: 10px; background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 12px 14px; cursor: pointer; text-align: left; font-family: inherit; width: 100%; }
.class-card-static { cursor: default; }
.class-card-clickable { cursor: pointer; border: none; background: none; padding: 0; flex: 1; text-align: left; font-family: inherit; min-width: 0; }
.class-card-dot { width: 9px; height: 9px; border-radius: 50%; flex-shrink: 0; }
.class-card-body { flex: 1; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.class-card-title { font-weight: 700; font-size: 15px; }
.class-card-sub { font-size: 12px; color: var(--ink-soft); }
.class-card-time { display: flex; align-items: center; gap: 3px; font-size: 11px; color: var(--brass); font-family: 'IBM Plex Mono', monospace; white-space: nowrap; }

.chip-row { display: flex; flex-wrap: wrap; gap: 6px; }
.chip { border: 1px solid var(--line); background: var(--card); border-radius: 999px; padding: 6px 12px; font-size: 12px; cursor: pointer; font-family: inherit; color: var(--ink); }
.chip-removable { display: inline-flex; align-items: center; gap: 6px; cursor: default; }
.chip-removable button { border: none; background: none; color: var(--ink-soft); cursor: pointer; display: flex; }

.empty-note { color: var(--ink-soft); font-size: 13px; padding: 10px 2px; }
.empty-state { text-align: center; color: var(--ink-soft); padding: 40px 20px; font-size: 14px; }

.row-between { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.row-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }

.icon-btn { border: 1px solid var(--line); background: var(--card); border-radius: 8px; width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; cursor: pointer; color: var(--ink-soft); flex-shrink: 0; }
.icon-btn-danger { color: #B23A34; }

.confirm-inline { display: inline-flex; align-items: center; gap: 6px; background: #FBEAE9; border: 1px solid #F0C6C3; border-radius: 10px; padding: 4px 6px; flex-wrap: wrap; }
.confirm-inline-neutral { background: var(--brass-soft); border-color: #E3D2A9; }
.confirm-inline-label-neutral { color: #8C6D2E; }
.trial-tag { display: inline-block; margin-left: 4px; font-size: 11px; font-weight: 700; color: #7A5EA8; background: #F1EAF6; border: 1px solid #DCC8ED; border-radius: 6px; padding: 0 4px; vertical-align: middle; }
.confirm-inline-label { font-size: 12px; color: #B23A34; padding-left: 4px; }

.inline-form { display: flex; align-items: center; gap: 8px; margin-top: 8px; flex-wrap: wrap; background: var(--brass-soft); border: 1px solid #E3D2A9; border-radius: 10px; padding: 8px 10px; }

.form-card { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 14px; margin-top: 10px; }
.form-title { font-weight: 700; margin-bottom: 10px; }
.form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--ink-soft); min-width: 0; }
.field input, .field select { border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; font-size: 14px; color: var(--ink); font-family: inherit; background: white; width: 100%; min-width: 0; }
.field-checkbox { flex-direction: row; align-items: center; gap: 8px; grid-column: 1 / -1; }
.form-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px; }
.computed-total { font-family: 'IBM Plex Mono', monospace; font-weight: 700; padding: 8px 10px; font-size: 14px; }

.detail-header { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; }
.detail-title-wrap { flex: 1; min-width: 0; }
.detail-title { font-family: 'Noto Serif TC', serif; font-weight: 700; font-size: 18px; }
.detail-sub { font-size: 12px; color: var(--ink-soft); margin-top: 2px; }
.detail-schedule { margin-top: 3px; display: flex; flex-direction: column; gap: 1px; }
.detail-schedule-line { display: flex; flex-wrap: wrap; gap: 2px 8px; font-size: 12px; color: var(--ink-soft); }
.detail-schedule-day { min-width: 60px; }
.detail-schedule-time { font-family: 'IBM Plex Mono', monospace; }

.tabbar { display: flex; gap: 4px; overflow-x: auto; border-bottom: 1px solid var(--line); margin-bottom: 12px; }
.tab { display: flex; align-items: center; gap: 5px; white-space: nowrap; background: none; border: none; padding: 8px 10px; font-size: 13px; color: var(--ink-soft); cursor: pointer; border-bottom: 2px solid transparent; font-family: inherit; }
.tab-active { color: var(--ink); border-bottom-color: var(--brass); font-weight: 700; }

.date-nav { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.date-nav-label { display: flex; align-items: center; gap: 6px; font-weight: 700; font-family: 'IBM Plex Mono', monospace; font-size: 14px; }
.date-nav-time { display: flex; align-items: center; gap: 3px; color: var(--brass); font-size: 12px; }
.date-nav-picker { border: 1px solid var(--line); border-radius: 8px; padding: 5px 8px; font-size: 12px; font-family: inherit; color: var(--ink-soft); }

.tag { font-size: 11px; padding: 4px 9px; border-radius: 999px; font-weight: 500; }
.tag-good { background: #EAF3EC; color: #3F7D5C; }
.tag-muted { background: #EEEEEC; color: #71757A; }
.tag-bad { background: #F7E5E3; color: #B23A34; }
.tag-overdue { background: #B23A34; color: white; }

.fee-overview-stats { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; }
.fee-stat { font-size: 13px; font-weight: 600; padding: 5px 11px; border-radius: 999px; }
.fee-stat-overdue { background: #B23A34; color: white; }
.fee-stat-bad { background: #F7E5E3; color: #B23A34; }
.fee-stat-good { background: #EAF3EC; color: #3F7D5C; }
.fee-chip-grid { display: flex; flex-wrap: wrap; gap: 8px; }
.fee-chip { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; border-radius: 10px; padding: 7px 12px; border: 1px solid transparent; cursor: pointer; font-family: inherit; text-align: left; transition: transform 0.1s ease; }
.fee-chip:active { transform: scale(0.97); }
.fee-chip-name { font-size: 13px; font-weight: 700; color: var(--ink); }
.fee-chip-status { font-size: 11px; font-weight: 600; }
.fee-chip-overdue { background: #B23A34; }
.fee-chip-overdue .fee-chip-name { color: white; }
.fee-chip-overdue .fee-chip-status { color: white; }
.fee-chip-unpaid { background: #F7E5E3; }
.fee-chip-unpaid .fee-chip-status { color: #B23A34; }
.fee-chip-paid { background: #EAF3EC; }
.fee-chip-paid .fee-chip-status { color: #3F7D5C; }
.fee-chip-none { background: #EEEEEC; }
.fee-chip-none .fee-chip-status { color: #71757A; }
.fee-chip-active { border-color: var(--brass); box-shadow: 0 0 0 2px var(--brass-soft); }

.segmented { display: inline-flex; background: #EEEEEC; border-radius: 10px; padding: 3px; gap: 2px; }
.segmented-btn { border: none; background: transparent; font-family: inherit; font-size: 13px; font-weight: 600; color: var(--ink-soft); padding: 5px 12px; border-radius: 8px; cursor: pointer; }
.segmented-btn.active { background: var(--card); color: var(--ink); box-shadow: 0 1px 2px rgba(0,0,0,0.08); }

.roll-list { display: flex; flex-direction: column; gap: 8px; margin-top: 12px; }
.roll-row { display: flex; align-items: center; gap: 10px; background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; flex-wrap: wrap; }
.roll-name { min-width: 74px; font-size: 13px; font-weight: 500; }
.roll-school { font-size: 11px; color: var(--ink-soft); font-weight: 400; }
.status-group { display: flex; flex-wrap: wrap; gap: 5px; flex: 1; }
.status-btn-disabled { opacity: var(--disabled-opacity); cursor: not-allowed; }
.status-btn { border: 1px solid var(--line); background: white; color: var(--ink-soft); border-radius: 6px; padding: 5px 9px; font-size: 12px; cursor: pointer; font-family: inherit; }
.status-btn-active { font-weight: 700; }

.filter-select { border: 1px solid var(--line); border-radius: 8px; padding: 6px 9px; font-size: 12px; font-family: inherit; background: white; color: var(--ink); }

.stats-panel { margin-top: 14px; background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 12px; }
.stats-row-head { display: flex; gap: 14px; font-size: 13px; font-weight: 700; margin-bottom: 10px; flex-wrap: wrap; }
.stats-row-head span:nth-child(2), .stats-row-head span:nth-child(4) { color: var(--brass); font-family: 'IBM Plex Mono', monospace; }
.stats-table { display: flex; flex-direction: column; gap: 2px; }
.stats-table-row { display: grid; grid-template-columns: 1fr 70px 70px; font-size: 13px; padding: 4px 2px; }
.stats-table-head { color: var(--ink-soft); font-weight: 700; border-bottom: 1px solid var(--line); padding-bottom: 6px; margin-bottom: 2px; }
.stats-table-row span:nth-child(2), .stats-table-row span:nth-child(3) { font-family: 'IBM Plex Mono', monospace; text-align: right; }
.stats-table-row-5 { display: grid; grid-template-columns: minmax(60px,1fr) 44px 44px 36px 52px; font-size: 12px; padding: 4px 2px; gap: 3px; }
.stats-table-row-5 span:not(:first-child) { font-family: 'IBM Plex Mono', monospace; text-align: right; overflow: hidden; text-overflow: ellipsis; }
.stats-table-row-8 { display: grid; grid-template-columns: minmax(74px,1.2fr) repeat(7, minmax(48px, 1fr)); min-width: 450px; font-size: 11px; padding: 4px 2px; gap: 3px; }
.stats-table-row-8 span:not(:first-child) { font-family: 'IBM Plex Mono', monospace; text-align: right; overflow: hidden; text-overflow: ellipsis; }
.stat-positive { color: #3F7D5C; font-weight: 700; }
.stat-negative { color: #B23A34; font-weight: 700; }
.stats-table-row-rate { display: grid; grid-template-columns: minmax(60px,1fr) 44px 44px 44px 44px; font-size: 12px; padding: 4px 2px; gap: 3px; }
.stats-table-row-rate span:not(:first-child) { font-family: 'IBM Plex Mono', monospace; text-align: right; overflow: hidden; text-overflow: ellipsis; }
.stats-table-scroll { overflow-x: auto; max-width: 100%; }
.journal-textarea { border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; font-size: 13px; font-family: inherit; resize: vertical; background: white; color: var(--ink); }
.status-chip { display: inline-flex; align-items: center; justify-content: center; min-width: 22px; height: 20px; padding: 0 4px; border: 1px solid transparent; border-radius: 6px; font-size: 11px; font-weight: 700; }
.status-chip-list { display: inline-flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 2px; }
.status-chip-list-compact { max-width: 76px; }
.status-empty { color: #B4B5B0; font-size: 12px; }
.attendance-overview { margin-top: 12px; }
.attendance-overview-heading, .attendance-section-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.attendance-overview-title { margin-top: 2px; font-size: 15px; font-weight: 700; }
.attendance-metric-grid { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 8px; margin-top: 11px; }
.attendance-metric { min-width: 0; padding: 9px 10px; border: 1px solid var(--line); border-radius: 10px; background: #F8F5EE; }
.attendance-metric-primary { background: var(--ink); border-color: var(--ink); color: white; }
.attendance-metric-positive { background: #EAF3EC; border-color: #BFDCC9; }
.attendance-metric-warning { background: #FBF3DE; border-color: #EFDBA0; }
.attendance-metric-danger { background: #FBEAE9; border-color: #F0C6C3; }
.attendance-metric > span, .attendance-metric > small { display: block; color: var(--ink-soft); font-size: 11px; }
.attendance-metric-primary > span, .attendance-metric-primary > small { color: rgba(255,255,255,0.72); }
.attendance-metric > strong { display: block; margin: 4px 0 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: 'IBM Plex Mono', monospace; font-size: 17px; }
.attendance-section-card { margin-top: 12px; padding: 12px; border: 1px solid var(--line); border-radius: 14px; background: var(--card); }
.attendance-student-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 8px; }
.attendance-student-card { min-width: 0; padding: 9px 10px; border: 1px solid var(--line); border-radius: 10px; background: #F8F5EE; }
.attendance-student-card-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: 12px; }
.attendance-student-card-head strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.attendance-student-card-head span, .attendance-student-rate { color: var(--ink-soft); font-size: 11px; }
.attendance-student-rate { margin-top: 7px; }
.attendance-student-rate b { float: right; color: var(--ink); font-family: 'IBM Plex Mono', monospace; font-size: 12px; }
.attendance-mini-bars { display: flex; flex-direction: column; gap: 4px; margin-top: 8px; }
.attendance-mini-bar-row { display: grid; grid-template-columns: 30px minmax(30px, 1fr) 20px; align-items: center; gap: 5px; color: var(--ink-soft); font-size: 11px; }
.attendance-mini-bar-row > div { height: 5px; overflow: hidden; border-radius: 999px; background: #E7E5DE; }
.attendance-mini-bar-row i { display: block; height: 100%; border-radius: inherit; }
.attendance-mini-bar-row b { color: var(--ink); text-align: right; font-family: 'IBM Plex Mono', monospace; font-size: 11px; }
.attendance-timeline-list { display: flex; flex-direction: column; gap: 5px; }
.attendance-timeline-row { display: grid; grid-template-columns: 100px minmax(0, 1fr) 18px; align-items: start; gap: 9px; width: 100%; padding: 7px 9px; border: 1px solid var(--line); border-radius: 8px; background: #F8F5EE; color: var(--ink); text-align: left; font-family: inherit; }
.attendance-timeline-row:hover { border-color: var(--brass); background: #FFFDF7; }
.attendance-timeline-row.has-anomaly { border-left: 3px solid var(--brass); }
.attendance-timeline-date-button { align-self: stretch; border: 0; padding: 3px 0; background: transparent; color: inherit; text-align: left; font-family: inherit; cursor: pointer; }
.attendance-timeline-date-button:hover .attendance-timeline-date { color: var(--brass); text-decoration: underline; }
.attendance-timeline-date { font-family: 'IBM Plex Mono', monospace; font-size: 11px; }
.attendance-timeline-date small { display: inline-block; margin-left: 4px; color: var(--ink-soft); font-family: 'Noto Sans TC', sans-serif; }
.attendance-timeline-main { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; min-width: 0; font-size: 11px; }
.attendance-timeline-main > span { overflow: hidden; color: var(--ink-soft); text-overflow: ellipsis; white-space: nowrap; }
.attendance-timeline-main > strong { white-space: nowrap; }
.attendance-anomaly-list { display: flex; flex-direction: column; gap: 4px; width: 100%; margin-top: 4px; }
.attendance-anomaly-item { display: grid; grid-template-columns: minmax(70px, auto) 78px minmax(120px, 1fr) auto; align-items: center; gap: 6px; width: 100%; border: 1px solid #E5D4A9; border-radius: 6px; padding: 5px 7px; background: #FFFDF7; color: var(--ink); text-align: left; font-family: inherit; font-size: 11px; cursor: pointer; }
.attendance-anomaly-item:hover, .attendance-anomaly-item:focus-visible { border-color: var(--brass); box-shadow: 0 2px 7px rgba(184,134,59,0.14); outline: none; }
.attendance-anomaly-item b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.attendance-anomaly-item > span { overflow: hidden; color: var(--ink-soft); text-overflow: ellipsis; white-space: nowrap; }
.attendance-anomaly-item em { color: var(--brass); font-style: normal; font-weight: 700; white-space: nowrap; }
.attendance-timeline-arrow { padding-top: 3px; color: var(--brass); font-size: 18px; text-align: right; }
.attendance-editable-cell { padding: 3px !important; }
.attendance-cell-button { display: flex; align-items: center; justify-content: center; min-height: 28px; width: 100%; min-width: 54px; border: 1px solid transparent; border-radius: 6px; background: transparent; color: inherit; cursor: pointer; font-family: inherit; }
.attendance-cell-button:hover, .attendance-cell-button:focus-visible { border-color: var(--brass); background: #FFFDF7; outline: none; }
.attendance-matrix .matrix-col-head { min-width: 150px; }
.attendance-editor-drawer { position: fixed; z-index: 20; left: 50%; bottom: 14px; width: min(820px, calc(100vw - 28px)); max-height: calc(100vh - 28px); overflow: auto; transform: translateX(-50%); }
.attendance-editor-panel { margin-top: 0; padding: 14px 16px; border: 1px solid var(--brass); border-radius: 14px; background: #FFFDF7; box-shadow: 0 8px 24px rgba(33,38,43,0.18); }
.attendance-editor-warning { display: flex; flex-direction: column; gap: 3px; margin-top: 10px; padding: 9px 10px; border: 1px solid #F0C6C3; border-radius: 8px; background: #FBEAE9; color: #8C332E; font-size: 11px; }
.attendance-editor-warning strong { font-size: 12px; }
.attendance-editor-warning span { color: #8C332E; line-height: 1.5; }
.attendance-editor-actions .btn-danger { min-width: 150px; }
.view-pad-attendance .matrix-scroll { max-height: min(64vh, 650px); }
.view-pad-attendance .attendance-matrix .matrix-col-head { min-width: 150px; }
.view-pad-attendance .attendance-matrix .matrix-row-head { min-width: 116px; }
.view-pad-attendance .attendance-matrix .attendance-cell-button { min-width: 96px; min-height: 38px; }
.view-pad-attendance .attendance-matrix .matrix-col-school { white-space: normal; line-height: 1.35; min-height: 15px; }
.student-inactive-name-input { min-width: 135px; }
.student-row-inactive .student-input { min-width: 135px; }
.student-group-select { flex: 0 1 132px; min-width: 118px; }
.student-group-tag { display: inline-block; margin-left: 5px; padding: 1px 5px; border-radius: 999px; background: #E9EFF6; color: #3F5E8C; font-size: 11px; font-weight: 700; vertical-align: middle; }
.attendance-editor-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
.attendance-editor-heading strong, .attendance-editor-heading span { display: block; }
.attendance-editor-heading span { margin-top: 2px; color: var(--ink-soft); font-size: 11px; }
.attendance-editor-options { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.attendance-editor-status { border: 1px solid var(--line); border-radius: 6px; padding: 6px 9px; background: white; color: var(--ink-soft); font-family: inherit; font-size: 12px; cursor: pointer; }
.attendance-editor-status:hover:not(:disabled) { border-color: var(--brass); }
.attendance-editor-status:disabled { opacity: var(--disabled-opacity); cursor: not-allowed; }
.attendance-editor-hint { margin-top: 8px; color: var(--ink-soft); font-size: 11px; }
.attendance-editor-actions { display: grid; grid-template-columns: auto 1fr auto auto; align-items: center; gap: 6px; margin-top: 10px; }
.matrix-row-head-clickable { cursor: pointer; }
.matrix-row-head-clickable:hover { text-decoration: underline; }

.chart-card { margin-top: 14px; background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 12px; }

.score-dashboard { margin-top: 14px; background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 14px; }
.score-dashboard-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.score-dashboard-title { margin-top: 2px; font-size: 15px; font-weight: 700; }
.score-dashboard-note { flex-shrink: 0; color: var(--ink-soft); font-size: 11px; }
.score-metric-grid { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 8px; margin-top: 11px; }
.score-metric { min-width: 0; padding: 9px 10px; border: 1px solid var(--line); border-radius: 10px; background: #F8F5EE; }
.score-metric-primary { background: var(--ink); border-color: var(--ink); color: white; }
.score-metric-positive { background: #EAF3EC; border-color: #BFDCC9; }
.score-metric-warning { background: #FBF3DE; border-color: #EFDBA0; }
.score-metric-label, .score-metric-detail { display: block; color: var(--ink-soft); font-size: 11px; }
.score-metric-primary .score-metric-label, .score-metric-primary .score-metric-detail { color: rgba(255,255,255,0.72); }
.score-metric-value { display: block; margin: 4px 0 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: 'IBM Plex Mono', monospace; font-size: 18px; }
.score-distribution, .score-leaderboard { margin-top: 14px; }
.score-section-title { margin-bottom: 8px; font-size: 12px; font-weight: 700; color: var(--ink-soft); }
.score-distribution-list { display: flex; flex-direction: column; gap: 6px; }
.score-distribution-row { display: grid; grid-template-columns: 62px minmax(80px, 1fr) 72px; align-items: center; gap: 8px; font-size: 11px; }
.score-distribution-label { color: var(--ink-soft); font-family: 'IBM Plex Mono', monospace; }
.score-distribution-track, .score-leaderboard-track { height: 9px; overflow: hidden; border-radius: 999px; background: #EEEEEC; }
.score-distribution-fill, .score-leaderboard-fill { display: block; height: 100%; min-width: 0; border-radius: inherit; transition: width 0.2s ease; }
.score-distribution-count { text-align: right; font-family: 'IBM Plex Mono', monospace; white-space: nowrap; }
.score-distribution-count small { color: var(--ink-soft); font-family: inherit; }
.assessment-column-section { margin-top: 14px; }
.assessment-column-strip { display: flex; gap: 8px; overflow-x: auto; padding: 1px 1px 4px; }
.assessment-column-card { flex: 0 0 180px; min-width: 0; padding: 10px; border: 1px solid var(--line); border-radius: 10px; background: #F8F5EE; }
.assessment-column-card-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 6px; }
.assessment-column-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; font-weight: 700; }
.assessment-column-count, .assessment-column-date, .assessment-column-range, .assessment-column-segment { color: var(--ink-soft); font-size: 11px; }
.assessment-column-date { margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: 'IBM Plex Mono', monospace; }
.assessment-column-segment { margin-top: 3px; min-height: 14px; overflow-wrap: anywhere; }
.assessment-column-score-row { display: flex; align-items: baseline; gap: 5px; margin-top: 9px; }
.assessment-column-score-row strong { font-family: 'IBM Plex Mono', monospace; font-size: 21px; }
.assessment-column-score-row span { color: var(--ink-soft); font-size: 11px; }
.assessment-column-bar { height: 7px; overflow: hidden; margin: 4px 0 6px; border-radius: 999px; background: #EEEEEC; }
.assessment-column-bar span { display: block; height: 100%; border-radius: inherit; }
.score-leaderboard-list { display: flex; flex-direction: column; gap: 5px; }
.score-leaderboard-row { display: grid; grid-template-columns: 22px minmax(120px, 1fr) 48px 42px 46px 74px; align-items: center; gap: 7px; padding: 7px 8px; border: 1px solid var(--line); border-radius: 8px; background: #F8F5EE; font-size: 11px; }
.score-leaderboard-rank { color: var(--ink-soft); text-align: center; font-family: 'IBM Plex Mono', monospace; }
.score-leaderboard-name { display: flex; align-items: center; gap: 5px; overflow: hidden; font-weight: 600; }
.score-leaderboard-name > span:first-child, .score-leaderboard-count { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.score-leaderboard-count { flex-shrink: 0; color: var(--ink-soft); font-size: 11px; font-weight: 400; }
.score-leaderboard-track { height: 7px; margin-top: 4px; }
.score-leaderboard-score, .score-leaderboard-delta, .score-leaderboard-pr, .score-leaderboard-latest { overflow: hidden; text-align: right; font-family: 'IBM Plex Mono', monospace; white-space: nowrap; }
.score-leaderboard-score { font-size: 14px; }
.score-leaderboard-delta.is-up { color: #3F7D5C; }
.score-leaderboard-delta.is-down { color: #B23A34; }
.score-leaderboard-pr, .score-leaderboard-latest { color: var(--ink-soft); font-size: 11px; }

.matrix-scroll { overflow: auto; max-height: min(56vh, 520px); margin-top: 14px; border: 1px solid var(--line); border-radius: 10px; }
.matrix { border-collapse: separate; border-spacing: 0; width: 100%; min-width: max-content; background: var(--card); }
.matrix th, .matrix td { border-bottom: 1px solid var(--line); border-right: 1px solid var(--line); padding: 6px 8px; }
.matrix thead th { position: sticky; top: 0; z-index: 3; background: var(--card); box-shadow: 0 2px 0 var(--line); }
.matrix-corner { position: sticky !important; top: 0; left: 0; background: var(--ink) !important; color: white; z-index: 5 !important; min-width: 88px; font-size: 12px; text-align: left; }
.matrix-row-head { position: sticky; left: 0; background: var(--card); z-index: 2; min-width: 88px; font-size: 13px; font-weight: 500; white-space: nowrap; box-shadow: 2px 0 0 var(--line); }
.matrix-col-head { min-width: 118px; position: relative; font-size: 12px; }
.matrix-col-school { margin-top: 3px; overflow: hidden; color: var(--ink-soft); text-overflow: ellipsis; white-space: nowrap; font-size: 11px; font-weight: 400; }
.matrix-col-head-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 5px; min-height: 28px; }
.matrix-col-head-top .confirm-inline { padding: 2px 3px; }
.matrix-col-head-top .icon-btn { width: 28px; height: 28px; border-radius: 8px; }
.matrix-col-head-actions { display: flex; align-items: flex-start; gap: 2px; flex-shrink: 0; }
.matrix-col-name { min-width: 0; padding-top: 3px; font-weight: 700; overflow-wrap: anywhere; }
.assessment-name-editor { width: 100%; display: grid; gap: 5px; }
.assessment-name-input, .assessment-range-input { box-sizing: border-box; width: 100%; min-width: 0; border: 1px solid var(--brass); border-radius: 6px; padding: 5px 6px; background: #FFFDF7; color: var(--ink); font-family: inherit; font-size: 12px; font-weight: 600; outline: 2px solid rgba(184,134,59,0.16); }
.assessment-range-input { font-size: 11px; font-weight: 500; outline-color: rgba(184,134,59,0.1); }
.assessment-name-editor-actions { display: flex; align-items: center; gap: 4px; margin-top: 0; }
.matrix-col-date { color: var(--ink-soft); font-family: 'IBM Plex Mono', monospace; font-size: 11px; margin-bottom: 3px; }
.matrix-col-range { color: var(--ink-soft); font-size: 11px; line-height: 1.35; overflow-wrap: anywhere; }
.matrix-cell { text-align: center; }
.matrix-input { width: 64px; border: 1px solid var(--line); border-radius: 6px; padding: 5px 6px; font-family: 'IBM Plex Mono', monospace; font-size: 13px; text-align: center; transition: background 0.15s ease, border-color 0.15s ease; }
.matrix-input::placeholder { color: #A2A5A1; }
.matrix-input-band-excellent { background: #EAF3EC; border-color: #BFDCC9; color: #3F7D5C; font-weight: 700; }
.matrix-input-band-good { background: #E9EFF6; border-color: #C3D3E7; color: #3F5E8C; font-weight: 700; }
.matrix-input-band-fair { background: #FBF3DE; border-color: #EFDBA0; color: #8C6D2E; font-weight: 700; }
.matrix-input-band-pass { background: #F3EEE3; border-color: #DCCCA8; color: #8C6D3F; font-weight: 700; }
.matrix-input-band-below { background: #FBEAE9; border-color: #F0C6C3; color: #B23A34; font-weight: 700; }
.matrix-input-sub { margin-top: 0; width: 76px; font-size: 11px; color: var(--ink-soft); }
/* the score box and the rank box of one cell: side by side with a gap when the column is wide enough,
   one above the other when it is not, and never touching, so the focus ring cannot cover the neighbour */
.matrix-cell-inputs { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 6px; }
.matrix-input:focus-visible { outline-offset: 1px; position: relative; z-index: 1; }
.matrix-input.is-invalid { border-color: var(--danger); background: var(--danger-soft); color: var(--danger); }
@media (pointer: coarse) { .matrix-input-sub { width: 104px; } }

@media (max-width: 720px) {
  .attendance-overview-heading, .attendance-section-heading { flex-direction: column; gap: 4px; }
  .attendance-metric-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .attendance-metric:first-child { grid-column: span 2; }
  .attendance-timeline-row { grid-template-columns: 84px minmax(0, 1fr) 14px; gap: 6px; }
  .attendance-timeline-main { display: block; }
  .attendance-timeline-main > span { display: block; margin-top: 2px; }
  .attendance-anomaly-item { grid-template-columns: minmax(70px, 1fr) auto; }
  .attendance-anomaly-item > span { grid-column: 1; }
  .attendance-anomaly-item em { grid-column: 2; grid-row: 1 / span 2; }
  .matrix-corner, .matrix-row-head { min-width: 82px; }
  .matrix-col-head, .view-pad-attendance .attendance-matrix .matrix-col-head { min-width: 105px; }
  .view-pad-attendance .attendance-matrix .matrix-row-head { min-width: 82px; }
  .view-pad-attendance .attendance-matrix .attendance-cell-button { min-width: 54px; min-height: 28px; }
  .view-pad-attendance .attendance-matrix .matrix-col-school { white-space: nowrap; }
  .student-row-inactive .student-input, .student-inactive-name-input { min-width: 0; width: 100%; }
  .student-group-select { min-width: 0; width: 100%; }
  .attendance-editor-drawer { bottom: 8px; width: calc(100vw - 16px); max-height: calc(100vh - 16px); }
  .attendance-editor-actions { grid-template-columns: auto 1fr auto auto; }
  .score-dashboard-heading { flex-direction: column; gap: 2px; }
  .score-metric-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .score-metric:first-child { grid-column: span 2; }
  .score-leaderboard-row { grid-template-columns: 20px minmax(100px, 1fr) 48px 42px; }
  .score-leaderboard-pr, .score-leaderboard-latest { display: none; }
}

.fee-card { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 12px 14px; }
.fee-card-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
.fee-card-name { font-weight: 700; font-size: 14px; }
.fee-card-period { font-size: 12px; color: var(--ink-soft); font-family: 'IBM Plex Mono', monospace; }
.fee-card-breakdown { display: flex; flex-wrap: wrap; gap: 8px; font-size: 12px; color: var(--ink-soft); margin-top: 8px; }
.fee-card-total { font-weight: 700; color: var(--ink); }

.panel { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 14px; margin-top: 14px; }
.panel-warning { background: #FBF3DE; border-color: #EFDBA0; }
.panel-title { display: flex; align-items: center; gap: 6px; font-weight: 700; margin-bottom: 10px; font-family: 'Noto Serif TC', serif; }
.orphan-row { background: white; border: 1px solid #EFDBA0; border-radius: 10px; padding: 10px 12px; margin-bottom: 8px; }
.orphan-info { display: flex; flex-wrap: wrap; gap: 10px; font-size: 12px; color: var(--ink-soft); margin-bottom: 8px; font-family: 'IBM Plex Mono', monospace; }

.student-row { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 8px; align-items: center; }
.student-row-inactive { background: #F1F1EE; border-radius: 8px; padding: 8px 10px; }
.student-inactive-name { font-size: 13px; color: var(--ink-soft); flex: 1 1 140px; }
.student-inactive-date { font-size: 11px; color: var(--ink-soft); font-family: 'IBM Plex Mono', monospace; }
.student-input { flex: 1 1 120px; min-width: 0; border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; font-size: 13px; font-family: inherit; background: white; color: var(--ink); }
.school-add-row { display: flex; align-items: center; gap: 6px; flex: 1 1 200px; }
.trial-check { display: flex; align-items: center; gap: 5px; font-size: 12px; color: var(--ink-soft); white-space: nowrap; flex-shrink: 0; }

.rule-list { display: flex; flex-direction: column; gap: 6px; }
.rule-chip { display: flex; align-items: center; justify-content: space-between; gap: 8px; background: var(--brass-soft); border: 1px solid #E3D2A9; border-radius: 10px; padding: 8px 12px; font-size: 13px; flex-wrap: wrap; }
.rule-chip-past { background: #F1F1EE; border-color: var(--line); color: var(--ink-soft); }
.hint-block { margin-top: 10px; font-size: 12px; color: var(--ink-soft); background: #F1F1EE; border-radius: 8px; padding: 8px 10px; line-height: 1.6; }
/* TeachingRecord2 visual refresh: learning handbook / sticky-note style */
body { margin: 0; background: var(--paper); }
button, input, select, textarea { transition: border-color 160ms ease, box-shadow 160ms ease, background 160ms ease, transform 160ms ease; }
button:active { transform: scale(.98); }
.shell { position: relative; min-height: 100vh; background: radial-gradient(circle at 88% 0%, #FFF3E7 0, transparent 25rem), radial-gradient(circle at 0% 35%, #EAF8F5 0, transparent 28rem), var(--paper); }
.shell::before { content: ""; position: fixed; inset: 0; pointer-events: none; opacity: .28; background-image: radial-gradient(#CBD4E7 0.7px, transparent 0.7px); background-size: 18px 18px; mask-image: linear-gradient(to bottom, black, transparent 75%); }
.topnav { position: sticky; top: 0; z-index: 10; min-height: 74px; padding: 13px clamp(18px, 4vw, 48px); gap: 22px; background: rgba(255,255,255,.88); border-bottom: 1px solid rgba(229,233,242,.9); box-shadow: 0 5px 22px rgba(49,62,92,.06); backdrop-filter: blur(18px); }
.brand { gap: 10px; min-width: 180px; }
.brand-mark { width: 40px; height: 40px; border-radius: 12px 12px 12px 4px; padding: 2px; object-fit: contain; background: linear-gradient(145deg, var(--coral), #F7B36D); box-shadow: 0 8px 15px rgba(242,125,114,.26); transform: rotate(-5deg); }
.brand-text { color: var(--ink); font-family: 'Noto Sans TC', sans-serif; font-size: 17px; letter-spacing: .04em; }
.nav-pills { gap: 6px; }
.nav-pill { display: inline-flex; align-items: center; gap: 6px; border: 0; padding: 9px 13px; color: #7B8799; }
.nav-pill.pill-active { background: #EEF0FF; color: var(--blue); }
.utility-pill { padding: 8px 11px; color: #8290A4; }
.pill-warning { background: #FFF0D8 !important; color: #B8791B !important; }
.view-pad { position: relative; z-index: 1; max-width: 1240px; padding: 28px clamp(18px, 4vw, 48px) 56px; }
.calendar-shell { border: 0; border-radius: 18px; padding: 20px; box-shadow: var(--shadow-soft); }
.calendar-header { margin-bottom: 18px; }.calendar-title-group { gap: 8px; }.calendar-title { color: var(--ink); font-size: 19px; letter-spacing: -.02em; }
.calendar-header-actions { gap: 9px; }.calendar-view-switch { display: inline-flex; padding: 3px; border-radius: 10px; background: #F0F3F9; }.calendar-view-switch button { border: 0; border-radius: 6px; padding: 6px 10px; color: #8792A2; background: transparent; font: 700 11px 'Noto Sans TC', sans-serif; cursor: pointer; }.calendar-view-switch button.active { color: var(--blue); background: white; box-shadow: 0 3px 8px rgba(49,62,92,.12); }
.calendar-weekdays { color: #9CA8BA; font-weight: 700; }.calendar-wd:first-child, .calendar-wd:last-child { color: var(--coral); }.calendar-grid { gap: 6px; }.calendar-cell { min-height: 98px; padding: 8px 6px 6px; border-radius: 14px; background: #FBFCFE; border: 1px solid #F0F2F7; }.calendar-cell:hover { background: #F4F6FF; border-color: #DCE2FA; transform: translateY(-1px); }.calendar-cell-selected { background: #EEF0FF !important; border-color: #98A7F1 !important; box-shadow: inset 0 0 0 1px #98A7F1; }.calendar-cell-holiday { background: #FFF4F1; color: #D9675D; }.calendar-cell-today { box-shadow: 0 0 0 2px #F4B26E, 0 5px 12px rgba(242,166,90,.12); border-color: #F4B26E; }.calendar-cell-topline { display: flex; align-items: center; justify-content: center; gap: 5px; }.calendar-cell-num { color: var(--ink); font-size: 13px; font-weight: 700; }.today-badge { padding: 2px 4px; border-radius: 6px; color: #FFFFFF; background: var(--coral); font-size: 11px; font-weight: 700; }.calendar-cell-dots { margin-top: 4px; }.dot { width: 6px; height: 6px; }.calendar-event-label { padding: 3px 4px; border-radius: 6px; font-size: 11px; font-weight: 700; }.calendar-event-label-range { background: #F1EEFF !important; }.calendar-event-more { font-weight: 700; }
.week-grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 8px; align-items: start; }.week-column { display: flex; flex-direction: column; align-items: stretch; justify-content: flex-start; min-width: 0; min-height: 310px; padding: 0; border: 1px solid #E9EDF5; border-radius: 14px; background: #FBFCFE; overflow: hidden; text-align: left; cursor: pointer; }.week-column:hover { border-color: #B9C5F7; transform: translateY(-2px); }.week-column-selected { border: 2px solid #8E9FF0; background: #F2F4FF; }.week-column-today { box-shadow: 0 0 0 2px #F4B26E; }.week-column-head { display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 11px 6px 10px; color: #8490A3; background: #F1F4FA; font-size: 11px; }.week-column-head strong { color: var(--ink); font: 700 16px 'IBM Plex Mono', monospace; }.week-column-head em { color: var(--coral); font-size: 11px; font-style: normal; font-weight: 700; }.week-column-body { display: flex; flex: 1; flex-direction: column; align-items: stretch; justify-content: flex-start; gap: 7px; padding: 10px; }.week-class, .week-event { display: flex; flex-direction: column; gap: 3px; padding: 8px 8px 8px 10px; border-left: 4px solid; border-radius: 6px; background: #FFFFFF; box-shadow: 0 4px 9px rgba(49,62,92,.06); }.week-class b, .week-event b { overflow: hidden; color: var(--ink); font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }.week-class small, .week-event small { overflow: hidden; color: var(--ink-soft); font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }.week-empty { padding: 0 4px 12px; color: #B4BECC; font-size: 11px; text-align: center; }
.section-heading-row { display: flex; align-items: end; justify-content: space-between; gap: 12px; margin: 24px 2px 9px; }.section-heading-row .section-label { margin: 0; }.section-count { padding: 5px 9px; border-radius: 999px; color: var(--blue); background: #EEF0FF; font: 700 10px 'IBM Plex Mono', monospace; }.empty-note-card { padding: 18px; border-radius: 14px; background: rgba(255,255,255,.72); border: 1px dashed #D7DFEC; }
.class-card { position: relative; overflow: hidden; border: 0; box-shadow: var(--shadow-soft); transition: transform 180ms ease, box-shadow 180ms ease; }.class-card:hover { transform: translateY(-2px); box-shadow: var(--shadow-lift); }.class-card-vivid { min-height: 76px; padding: 16px 18px 16px 22px; background: #FFFFFF; }.class-card-ribbon { position: absolute; inset: 0 auto 0 0; width: 6px; }.class-card-title { color: var(--ink); }.class-card-sub { color: var(--ink-soft); }.class-card-time { color: #E28A46; }
.calendar-events-panel, .form-card, .panel, .fee-card { border: 0; box-shadow: var(--shadow-soft); }.section-label, .form-title, .panel-title { color: var(--ink); }.section-label { font-size: 17px; }.btn-ghost:hover, .icon-btn:hover { border-color: #AAB7EF; color: var(--blue); background: #F5F6FF; }.icon-btn { border-color: #E0E6F0; background: #FFFFFF; }
.form-card, .calendar-events-panel { border-radius: 18px; }.field input, .field select, .student-input { border-color: #E1E6F0; }.field input:focus, .field select:focus, .student-input:focus { outline: none; border-color: #91A0EE; box-shadow: 0 0 0 4px rgba(97,119,232,.12); }
.toast { background: var(--ink); box-shadow: var(--shadow-lift); }.backup-warning { background: #FFF1D9; border-color: #F5D39B; }.detail-title { color: var(--ink); }.tab-active { color: var(--blue); border-bottom-color: var(--blue); }
@media (max-width: 860px) { .topnav { gap: 12px; } }
@media (max-width: 720px) { .view-pad { padding: 18px 12px 42px; }.calendar-shell { padding: 12px; }.calendar-header { align-items: flex-start; flex-direction: column; }.calendar-header-actions { width: 100%; flex-wrap: wrap; }.week-grid { overflow-x: auto; grid-template-columns: repeat(7, minmax(120px, 1fr)); padding-bottom: 6px; }.week-column { min-height: 260px; } }
.lesson-videos-view{max-width:1120px}.lesson-videos-toolbar{display:flex;flex-wrap:wrap;gap:10px;margin:16px 0}.lesson-videos-toolbar label{display:grid;gap:5px;color:var(--ink-soft);font-size:12px;font-weight:700}.lesson-videos-toolbar input,.lesson-videos-toolbar select{min-height:36px;border:1px solid var(--line);border-radius:10px;background:#FFF;color:var(--ink);padding:7px 10px;font:inherit;font-size:13px}.lesson-video-list{display:grid;gap:12px}.lesson-video-card{background:#FFF;border:1px solid var(--line);border-radius:18px;padding:16px;box-shadow:var(--shadow-soft)}.lesson-video-card-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px}.lesson-video-card-head strong{display:block;color:var(--ink);font:700 16px 'IBM Plex Mono',monospace}.lesson-video-card-head span:not(.tag){display:block;color:var(--ink-soft);font-size:13px;margin-top:4px}.lesson-video-students{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:14px 0;color:var(--ink-soft);font-size:13px}.lesson-video-student{padding:5px 8px;border-radius:8px;background:#FFF1F0;color:#B34C47;font-weight:700}.lesson-video-form{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.lesson-video-form input{flex:1 1 360px;min-width:0;border:1px solid var(--line);border-radius:10px;padding:9px 11px;font:inherit;font-size:13px}.lesson-video-form a{color:var(--blue);font-size:13px;font-weight:700;text-decoration:none}.lesson-videos-message{margin:10px 0}
@media (max-width:720px){.lesson-video-card{padding:13px}.lesson-video-card-head{flex-direction:column}.lesson-video-form input{flex-basis:100%}.lesson-video-form .btn-primary{width:100%}}
/* student roster: the three kinds of row (current, new, stopped) share one column grid,
   so name / school / group line up from row to row */
.roster-row { display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr) minmax(0, 1fr) 340px; gap: 8px; align-items: center; padding: 6px 10px; margin-bottom: 6px; border-radius: 10px; }
.roster-row > .student-input, .roster-row > .school-add-row { width: 100%; min-width: 0; flex: none; }
.roster-row.student-row-inactive { background: #F1F1EE; }
.roster-actions { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px; min-width: 0; }
.roster-row:has(.confirm-inline) .roster-actions { grid-column: 1 / -1; }
@media (max-width: 900px) {
  .roster-row { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .roster-row > :first-child { grid-column: 1 / -1; }
  .roster-actions { grid-column: 1 / -1; justify-content: flex-start; }
}

/* home: the date and a one-line summary instead of a banner */
.today-head { display: flex; align-items: baseline; justify-content: space-between; flex-wrap: wrap; gap: 4px 18px; margin: 0 2px 14px; padding-bottom: 12px; border-bottom: 1px solid var(--line); }
.today-head h1 { margin: 0; color: var(--ink); font-size: 22px; font-weight: 700; letter-spacing: 0; }
.today-summary { display: flex; flex-wrap: wrap; gap: 2px 16px; color: var(--ink-soft); font-size: 13px; }
.today-summary b { margin: 0 3px; color: var(--ink); font: 700 15px 'IBM Plex Mono', monospace; }
.nav-pills { margin-left: auto; }

/* subject tabs on the 平時考 / 段考 pages */
.subject-tabs { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
.subject-tab-count { margin-left: 6px; font: 700 11px 'IBM Plex Mono', monospace; opacity: .75; }
/* video link saving feedback */
.video-save-note { min-width: 0; font-size: 12px; font-weight: 700; color: var(--ink-soft); }
.video-save-note:empty { display: none; }
.video-save-saved { color: #3F7D5C; }
.video-save-error { color: var(--danger); }
.field-error { margin-top: 4px; color: var(--danger); font-size: 12px; font-weight: 700; }
${THEME_COMPONENTS_CSS}

`;
