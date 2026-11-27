import test from "node:test";
import assert from "node:assert/strict";
import { columnCreatedAt, compareAssessmentColumns, idCreatedAt, naturalNameCompare } from "../src/assessment.js";
import { assessmentForClass, assessmentRowsFor } from "../src/assessmentRows.js";
import { buildAllPortalData, buildStudentCard } from "../src/studentRecords.js";

// an id the way the app makes it: Date.now().toString(36) + 6 random characters
const appId = (ms, tail = "k2l9ab") => ms.toString(36) + tail;
const T = (y, m, d, h = 12) => Date.UTC(y, m - 1, d, h);
const names = (columns) => columns.map((column) => column.name);
const sorted = (columns) => [...columns].sort(compareAssessmentColumns);

test("numbers in names count as numbers (Chinese and Arabic)", () => {
  assert.ok(naturalNameCompare("高二上一段", "高二上二段") < 0);
  assert.ok(naturalNameCompare("高一下第三次", "高二上一段") < 0);
  assert.ok(naturalNameCompare("高二上二段", "高二下一段") < 0);          // 上 before 下
  assert.ok(naturalNameCompare("第三次", "第十次") < 0);
  assert.ok(naturalNameCompare("第九次", "第十一次") < 0);
  assert.ok(naturalNameCompare("第2次", "第10次") < 0);
  assert.ok(naturalNameCompare("第二十次", "第二十一次") < 0);
  assert.ok(naturalNameCompare("期中考", "期末考") < 0);
  assert.equal(naturalNameCompare("小考", "小考"), 0);
  assert.equal(naturalNameCompare(undefined, ""), 0);
});

test("only ids made by the app are read as a time", () => {
  const ms = T(2026, 11, 10);
  assert.equal(idCreatedAt(appId(ms)), ms);
  assert.equal(idCreatedAt(appId(ms, "k2l9a")), ms);                 // 5 random characters
  assert.equal(idCreatedAt("q7x2k9a"), null);                        // 7 characters
  assert.equal(idCreatedAt("3f9a1c2e-7b4d-4f6a-8c1d-2e9b7a5c3d10"), null);   // uuid
  assert.equal(idCreatedAt("EXAM001"), null);
  assert.equal(idCreatedAt(""), null);
  assert.equal(idCreatedAt("zzzzzzzzabcdef"), null);                 // would be the year 2059: not possible yet
  assert.equal(idCreatedAt(appId(Date.now() + 10 * 86400000)), null);  // newer than now
});

test("a saved createdAt wins over the id", () => {
  assert.equal(columnCreatedAt({ id: appId(T(2026, 1, 1)), createdAt: T(2026, 11, 10) }), T(2026, 11, 10));
  assert.equal(columnCreatedAt({ id: "legacy" }), null);
});

test("exams with a date sort by date; exams without one sort by when they were created", () => {
  const a = { id: "a", name: "A", date: "2026-03-02" };
  const b = { id: "b", name: "B", date: "2026-02-01" };
  assert.deepEqual(names(sorted([a, b])), ["B", "A"]);
  const early = { id: appId(T(2026, 3, 1)), name: "先建立" };
  const late = { id: appId(T(2026, 11, 10)), name: "後建立" };
  assert.deepEqual(names(sorted([late, early])), ["先建立", "後建立"]);
  // same day: the exact creation time decides
  const first = { id: appId(T(2026, 11, 10, 9)), name: "乙" };
  const second = { id: appId(T(2026, 11, 10, 15)), name: "甲" };
  assert.deepEqual(names(sorted([second, first])), ["乙", "甲"]);
});

test("exams whose creation time is unknown (older data) count as the oldest, in name order", () => {
  const newer = { id: appId(T(2026, 11, 10)), createdAt: T(2026, 11, 10), name: "高二上二段" };
  const legacyB = { id: "q7x2k9a", name: "高二上一段" };
  const legacyA = { id: "5kqz8w1p", name: "高一下第三次" };
  assert.deepEqual(names(sorted([newer, legacyB, legacyA])), ["高一下第三次", "高二上一段", "高二上二段"]);
});

test("the reported case: a newer 段考 used to appear in front of an older one after a reload", () => {
  const classId = "c1";
  const table = {
    columns: [
      { id: "5kqz8w1p", name: "高一下第三次", date: "", subject: "", segment: "" },   // made by an older version
      { id: "q7x2k9a", name: "高二上一段", date: "", subject: "", segment: "" },       // made by an older version
      { id: appId(T(2026, 11, 10)), createdAt: T(2026, 11, 10), name: "高二上二段", date: "", subject: "", segment: "" }, // new
    ],
    scores: {},
  };
  const stored = assessmentRowsFor(classId, table, "exam");
  // the database hands the records back in alphabetical order of their keys
  const firebaseOrder = Object.fromEntries(Object.entries(stored.columns).sort(([x], [y]) => (x < y ? -1 : 1)));
  const loaded = assessmentForClass({}, classId, "exam", firebaseOrder);
  assert.deepEqual(names(loaded.columns), ["高一下第三次", "高二上二段", "高二上一段"], "this is the order the table used to show (same as the screenshot)");
  assert.deepEqual(names(sorted(loaded.columns)), ["高一下第三次", "高二上一段", "高二上二段"], "this is the order it shows now");
});

test("createdAt is saved with the exam and read back; exams without one are stored exactly as before", () => {
  const table = { columns: [{ id: "old1", name: "舊的" }, { id: "new1", name: "新的", createdAt: T(2026, 11, 10) }], scores: { old1: { s1: { score: 50 } }, new1: { s1: { score: 60 } } } };
  const { rows, columns } = assessmentRowsFor("c", table, "exam");
  assert.equal(Object.values(columns).find((c) => c.assessmentId === "new1").createdAt, T(2026, 11, 10));
  assert.equal("createdAt" in Object.values(columns).find((c) => c.assessmentId === "old1"), false);
  assert.equal(Object.values(rows).find((r) => r.assessmentId === "new1").createdAt, T(2026, 11, 10));
  assert.equal("createdAt" in Object.values(rows).find((r) => r.assessmentId === "old1"), false);
  const back = assessmentForClass(rows, "c", "exam", columns);
  assert.equal(back.columns.find((c) => c.id === "new1").createdAt, T(2026, 11, 10));
  const fromRowsOnly = assessmentForClass(rows, "c", "exam", {});
  assert.equal(fromRowsOnly.columns.find((c) => c.id === "new1").createdAt, T(2026, 11, 10));
});

test("the student card lists the exams in the same order as the teacher's table", () => {
  const row = (assessmentId, name, extra = {}) => ({ id: "r" + assessmentId, studentId: "s1", classId: "c1", type: "exam", assessmentId, name, score: { score: 70 }, ...extra });
  const roots = {
    students: { s1: { id: "s1", displayName: "王小明", enrollments: { e1: { classId: "c1", className: "物理", status: "active" } } } },
    classes: { c1: { id: "c1", name: "物理" } }, attendance: {}, attendanceJournal: {},
    assessments: {
      z: row(appId(T(2026, 11, 10)), "高二上二段", { createdAt: T(2026, 11, 10) }),
      y: row("q7x2k9a", "高二上一段"),
      x: row("5kqz8w1p", "高一下第三次"),
    },
  };
  const card = buildStudentCard(buildAllPortalData(roots).s1);
  assert.deepEqual(card.scores.map((score) => score.name), ["高一下第三次", "高二上一段", "高二上二段"]);
});
