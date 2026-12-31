import assert from "node:assert/strict";
import test from "node:test";
import {
  attendanceProgress, buildExamSummaryText, examZoneRows, missingVideoRows,
  overdueFeeRows, sessionsOn, unmarkedSessions, upcomingExams,
} from "../src/workbench.js";
import { getSessionInfo, isSessionDay } from "../src/schedule.js";

const cls = {
  id: "c1", name: "國二數學", subject: "數學", grade: "國二", hasFee: true,
  students: [
    { id: "s1", name: "小明", school: "安南國中", joinDate: "2026-09-01", membership: "active" },
    { id: "s2", name: "小華", school: "安南國中", joinDate: "2026-09-01", membership: "active" },
    { id: "s3", name: "小英", school: "和順國中", joinDate: "2026-09-01", membership: "active", endDate: "2026-12-01" },
  ],
  // 2026-12-31 is a Thursday (dayOfWeek 4)
  scheduleRules: [{ dayOfWeek: 4, interval: 1, startTime: "18:00", endTime: "20:00", effectiveFrom: "2026-09-01" }],
  overrides: [],
};
const today = "2026-12-31";

test("schedule: weekly rule, override cancel, recorded history still counts", () => {
  assert.equal(getSessionInfo(cls, today).scheduled, true);
  assert.equal(getSessionInfo(cls, "2027-01-01").scheduled, false);
  const cancelled = { ...cls, overrides: [{ date: today, action: "cancel" }] };
  assert.equal(getSessionInfo(cancelled, today).scheduled, false);
  assert.equal(isSessionDay(cancelled, today, { [today]: { records: { s1: "出席" } } }), true);
});

test("attendanceProgress counts expected students and whole-day 延課", () => {
  const partial = attendanceProgress(cls, today, { [today]: { records: { s1: "出席" } } });
  assert.deepEqual([partial.expected, partial.marked, partial.done], [2, 1, false]);
  const whole = attendanceProgress(cls, today, { [today]: { records: { s1: "延課", s2: ["延課"] } } });
  assert.equal(whole.done, true);
});

test("sessionsOn lists today's classes with progress", () => {
  const rows = sessionsOn([cls], today, { c1: { [today]: { records: { s1: "出席", s2: "請假" } } } });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].progress.done, true);
  assert.equal(sessionsOn([cls], "2027-01-01", {}).length, 0);
});

test("unmarkedSessions finds past scheduled days nobody marked, skipping holidays", () => {
  // Thursdays: 2026-12-24 and 2026-12-17 within 14 days back
  const rows = unmarkedSessions([cls], { c1: {} }, [], today, 14);
  assert.deepEqual(rows.map((r) => r.date), ["2026-12-24", "2026-12-17"]);
  const holiday = [{ type: "nationalHoliday", dates: ["2026-12-24"] }];
  assert.deepEqual(unmarkedSessions([cls], { c1: {} }, holiday, today, 14).map((r) => r.date), ["2026-12-17"]);
  const marked = { c1: { "2026-12-24": { records: { s1: "出席", s2: "出席" } } } };
  assert.deepEqual(unmarkedSessions([cls], marked, [], today, 14).map((r) => r.date), ["2026-12-17"]);
});

test("missingVideoRows only lists absences without a video link", () => {
  const map = { c1: {
    "2026-12-24": { records: { s1: "請假", s2: "出席" } },
    "2026-12-17": { records: { s1: "曠課" }, videoUrl: "https://example.com/v" },
    "2026-12-10": { records: { s1: "出席", s2: "出席" } },
  } };
  const rows = missingVideoRows([cls], map, "2026-11-01", today);
  assert.equal(rows.length, 1);
  map.c1["2026-12-24"].videoNone = true;
  assert.equal(missingVideoRows([cls], map, "2026-11-01", today).length, 0);
  // 早退／遲到也需要補影片
  map.c1["2026-12-31"] = { records: { s1: ["出席", "早退"], s2: ["出席", "遲到"] } };
  const partial = missingVideoRows([cls], map, "2026-11-01", today);
  assert.equal(partial.length, 1);
  assert.deepEqual(partial[0].absent, ["小明", "小華"]);
  assert.deepEqual(rows[0].absent, ["小明"]);
});

test("overdueFeeRows groups unpaid past-due charges by student", () => {
  const feeMap = { c1: { charges: [
    { studentId: "s1", tuition: 3000, materials: 200, discount: 0, paid: false, periodEnd: "2026-12-15" },
    { studentId: "s1", tuition: 3000, materials: 0, discount: 500, paid: false, periodEnd: "2026-11-15" },
    { studentId: "s2", tuition: 3000, paid: true, periodEnd: "2026-12-15" },
    { studentId: "s2", tuition: 3000, paid: false, periodEnd: "2027-01-15" },
  ] } };
  const rows = overdueFeeRows([cls], feeMap, today);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].total, 5700);
  assert.deepEqual(rows[0].students.map((s) => [s.name, s.amount, s.count]), [["小明", 5700, 2]]);
});

test("upcomingExams keeps school and major exams inside the window", () => {
  const events = [
    { type: "schoolExam", title: "安南三段", schools: ["安南國中"], dates: ["2027-01-18", "2027-01-19"] },
    { type: "majorExam", title: "學測", dates: ["2027-01-16"] },
    { type: "fieldTrip", title: "校外教學", dates: ["2027-01-05"] },
    { type: "schoolExam", title: "很久以後", dates: ["2027-03-01"] },
  ];
  const rows = upcomingExams(events, today, 30);
  assert.deepEqual(rows.map((r) => [r.event.title, r.daysUntil]), [["學測", 16], ["安南三段", 18]]);
});

test("examZoneRows joins schools, dates and ranges; summary text lists missing", () => {
  const events = [{ type: "schoolExam", title: "安南三段", schools: ["安南國中"], dates: ["2027-01-18", "2027-01-19"] }];
  const entries = { "115-1-3|國二|安南國中|數學": { text: "第 3 章" } };
  // cls 的和順學生已退班（endDate 2026-12-01），另外加一位在班的和順學生
  const cls2 = { ...cls, id: "c2", name: "國二自然", subject: "自然",
    students: [{ id: "s9", name: "小光", school: "和順國中", joinDate: "2026-09-01", membership: "active" }] };
  const rows = examZoneRows({ classes: [cls, cls2], events, entries, term: "115-1-3", today });
  assert.equal(rows[0].school, "安南國中");
  assert.equal(rows[0].daysUntil, 18);
  assert.deepEqual([rows[0].filled, rows[0].missing], [1, 0]);
  const heshun = rows.find((r) => r.school === "和順國中");
  assert.equal(heshun.missing, 1);
  const text = buildExamSummaryText(rows, "115-1-3", (d) => d.slice(5));
  assert.match(text, /安南國中：01-18、01-19/);
  assert.match(text, /和順國中：日期未公告/);
  assert.match(text, /還沒問到/);
});

test("App.jsx still defines the local helpers its screens call", async () => {
  const { readFile } = await import("node:fs/promises");
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  // formatDisplay / genId were once deleted while extracting schedule.js,
  // which broke every screen that called them at runtime (build passed).
  assert.match(app, /function formatDisplay\(/);
  assert.match(app, /function genId\(/);
});

test("recentAttendanceByClass keeps only recent dates and known classes", async () => {
  const { recentAttendanceByClass, feesByClass } = await import("../src/workbench.js");
  const attendance = {
    a: { classId: "c1", studentId: "s1", date: "2026-12-31", status: "請假" },
    b: { classId: "c1", studentId: "s1", date: "2026-09-01", status: "出席" },
    c: { classId: "other", studentId: "s9", date: "2026-12-31", status: "出席" },
  };
  const journal = { j: { classId: "c1", date: "2026-12-31", videoUrl: "https://example.com/v" } };
  const map = recentAttendanceByClass([cls], attendance, journal, "2026-11-01");
  assert.deepEqual(Object.keys(map.c1), ["2026-12-31"]);
  assert.equal(map.c1["2026-12-31"].records.s1, "請假");
  assert.equal(map.c1["2026-12-31"].videoUrl, "https://example.com/v");
  const fees = feesByClass([cls], { f1: { classId: "c1", id: "f1" }, f2: { classId: "other", id: "f2" } });
  assert.deepEqual(fees.c1.charges.map((c) => c.id), ["f1"]);
});

test("examZoneRows only lists schools/grades of students still in class", () => {
  const mixed = {
    ...cls,
    students: [
      { id: "s1", name: "在班生", school: "安南國中", grade: "國二", joinDate: "2026-09-01", membership: "active" },
      { id: "s2", name: "退班生", school: "土城國中", grade: "國二", joinDate: "2026-09-01", membership: "stopped", endDate: "2026-12-28" },
      { id: "s3", name: "未入班", school: "南大附中", grade: "國二", joinDate: "2027-02-01", membership: "active" },
      { id: "s4", name: "跨年級", school: "瀛海中學", grade: "國一", joinDate: "2026-09-01", membership: "active" },
    ],
  };
  const rows = examZoneRows({ classes: [mixed], events: [], entries: {}, term: "115-1-3", today });
  assert.deepEqual(rows.map((r) => r.school).sort(), ["安南國中", "瀛海中學"]);
  assert.deepEqual(rows.find((r) => r.school === "瀛海中學").ranges.map((r) => r.grade), ["國一"]);
});
