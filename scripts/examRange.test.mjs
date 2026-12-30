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
