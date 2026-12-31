import test from "node:test";
import assert from "node:assert/strict";
import { examRangeKey, examTermLabel, examTermOf, nextExamTerm } from "../src/examRange.js";

test("dates map to 學年, 學期 and 第幾次", () => {
  assert.equal(examTermOf("2026-10-12"), "115-1-1");
  assert.equal(examTermOf("2026-12-30"), "115-1-3");
  assert.equal(examTermOf("2027-01-15"), "115-1-3");
  assert.equal(examTermOf("2027-03-25"), "115-2-1");
  assert.equal(examTermLabel("115-1-3"), "115上 第三次段考");
  assert.equal(nextExamTerm("115-1-3"), "115-2-1");
  assert.equal(nextExamTerm("115-2-3"), "116-1-1");
});

test("keys keep schools apart and are safe for Firebase", () => {
  const base = { term: "115-1-3", grade: "高二", subject: "物理" };
  assert.notEqual(examRangeKey({ ...base, school: "甲高中" }), examRangeKey({ ...base, school: "乙高中" }));
  assert.ok(!/[.#$[\]/]/.test(examRangeKey({ ...base, school: "a.b/c#d" })));
});

test("senior-high math splits into 數學A / 數學B, junior-high groups do not", async () => {
  const { trackSubject, examRangeCombosForClass } = await import("../src/examRange.js");
  assert.equal(trackSubject("數學", "高二", "數A"), "數學A");
  assert.equal(trackSubject("數學", "高二", "數B"), "數學B");
  assert.equal(trackSubject("數學", "國二", "數A"), "數學");
  assert.equal(trackSubject("物理", "高二", "數A"), "物理");
  assert.equal(trackSubject("數學", "高二", "", "數學 高二數B班"), "數學B");
  assert.equal(trackSubject("數學", "高二", "", "數學 高二數學"), "數學");

  const cls = {
    id: "h1", name: "高二數學", subject: "數學", grade: "高二", subjects: [],
    students: [
      { id: "a", name: "甲", school: "台南二中", group: "數A", joinDate: "2026-09-01", membership: "active" },
      { id: "b", name: "乙", school: "台南二中", group: "數B", joinDate: "2026-09-01", membership: "active" },
      { id: "c", name: "丙", school: "台南女中", group: "數A", joinDate: "2026-09-01", membership: "stopped", endDate: "2026-12-01" },
    ],
  };
  assert.deepEqual(
    examRangeCombosForClass(cls, { today: "2026-12-31" }).map((c) => `${c.school}|${c.grade}|${c.subject}`),
    ["台南二中|高二|數學A", "台南二中|高二|數學B"]
  );
});

test("rangeTextFor falls back to pre-split 數學 entries", async () => {
  const { rangeTextFor, examRangeKey } = await import("../src/examRange.js");
  const entries = {
    [examRangeKey({ term: "115-1-3", grade: "高二", school: "台南二中", subject: "數學" })]:
      { term: "115-1-3", grade: "高二", school: "台南二中", subject: "數學", text: "舊範圍" },
  };
  assert.equal(rangeTextFor(entries, { term: "115-1-3", grade: "高二", school: "台南二中", subject: "數學A" }), "舊範圍");
  assert.equal(rangeTextFor(entries, { term: "115-1-3", grade: "高二", school: "台南二中", subject: "數學B" }), "舊範圍");
  assert.equal(rangeTextFor(entries, { term: "115-1-3", grade: "高二", school: "台南女中", subject: "數學A" }), "");
  const exact = { ...entries, [examRangeKey({ term: "115-1-3", grade: "高二", school: "台南二中", subject: "數學A" })]:
    { term: "115-1-3", grade: "高二", school: "台南二中", subject: "數學A", text: "A 範圍" } };
  assert.equal(rangeTextFor(exact, { term: "115-1-3", grade: "高二", school: "台南二中", subject: "數學A" }), "A 範圍");
});
