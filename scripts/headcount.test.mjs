import test from "node:test";
import assert from "node:assert/strict";
import { enrolledForColumn } from "../src/assessment.js";

const appId = (ms) => ms.toString(36) + "k2l9ab";
const ids = (result) => result.students.map((student) => student.id);
const students = [
  { id: "s1", name: "一直在班", joinDate: "2020-01-01" },
  { id: "s2", name: "之後才入班", joinDate: "2026-12-01" },
  { id: "s3", name: "之前已停班", joinDate: "2020-01-01", endDate: "2026-01-01", membership: "stopped" },
  { id: "s4", name: "之後才停班", joinDate: "2020-01-01", endDate: "2027-06-01", membership: "stopped" },
  { id: "s5", name: "當天入班", joinDate: "2026-11-10" },
  { id: "s6", name: "舊資料沒有入班日" },
];
const CREATED = Date.UTC(2026, 10, 10, 4); // 2026-11-10 12:00 in Taiwan

test("a 段考 counts the students who were in the class on the day it was created", () => {
  const result = enrolledForColumn(students, { id: "x", name: "高二上一段", createdAt: CREATED });
  assert.deepEqual(ids(result), ["s1", "s4", "s5", "s6"]);
  assert.equal(result.known, true);
  assert.equal(result.when, "2026-11-10");
});

test("the creation time is also read from the id of an exam made by the app", () => {
  const result = enrolledForColumn(students, { id: appId(CREATED), name: "高二上一段" });
  assert.deepEqual(ids(result), ["s1", "s4", "s5", "s6"]);
  assert.equal(result.known, true);
});

test("an exam with its own date is judged on that date, not on when it was created", () => {
  const result = enrolledForColumn(students, { id: "x", name: "小考", date: "2026-01-02", createdAt: CREATED });
  assert.deepEqual(ids(result), ["s1", "s4", "s6"]);
  assert.equal(result.when, "2026-01-02");
});

test("the join day counts, and the date is the Taiwan date (UTC+8)", () => {
  assert.ok(ids(enrolledForColumn(students, { id: "x", createdAt: Date.UTC(2026, 10, 9, 17) })).includes("s5"));   // 11/10 01:00 in Taiwan
  assert.ok(!ids(enrolledForColumn(students, { id: "x", createdAt: Date.UTC(2026, 10, 9, 15) })).includes("s5")); // 11/09 23:00 in Taiwan
});

test("when the time of an exam is unknown (older data) everyone on the list is counted and it says so", () => {
  const result = enrolledForColumn(students, { id: "q7x2k9a", name: "高二上一段" });
  assert.equal(result.known, false);
  assert.equal(result.students.length, 6);
});

test("the headcount of an old exam does not change when students join or stop later", () => {
  const exam = { id: "x", name: "高二上一段", createdAt: CREATED };
  const before = ids(enrolledForColumn(students, exam));
  const later = [...students.map((student) => (student.id === "s1" ? { ...student, endDate: "2027-07-01", membership: "stopped" } : student)), { id: "s7", name: "明年入班", joinDate: "2027-09-01" }];
  assert.deepEqual(ids(enrolledForColumn(later, exam)).filter((id) => id !== "s7"), before);
  assert.ok(!ids(enrolledForColumn(later, exam)).includes("s7"));
});
