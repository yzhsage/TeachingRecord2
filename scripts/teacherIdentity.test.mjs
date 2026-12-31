import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { TEACHER_UID, isTeacherUser } from "../src/teacherIdentity.js";

test("老師身分只認固定 UID，不認電子郵件", () => {
  assert.equal(isTeacherUser({ uid: TEACHER_UID, email: "any@example.com" }), true);
  assert.equal(isTeacherUser({ uid: "someone-else", email: "yzhsage@gmail.com" }), false);
  assert.equal(isTeacherUser(null), false);
  assert.equal(isTeacherUser(undefined), false);
  assert.equal(isTeacherUser({}), false);
});

test("firebase.rules.json 與前端老師 UID 一致，且小墨只開 examRanges 與 calendarEvents", () => {
  const rules = JSON.parse(readFileSync(new URL("../firebase.rules.json", import.meta.url), "utf8")).rules;
  const XIAOMO_UID = "QlAis7oTKrTBTGBv4nFVKirVfuE2";
  const serialized = JSON.stringify(rules);
  assert.equal(serialized.includes("yzhsage@gmail.com"), false);
  assert.equal(serialized.includes("auth.token.email"), false);
  for (const [node, value] of Object.entries(rules)) {
    const text = JSON.stringify(value);
    if (node === "calendarEvents" || node === "examRanges") {
      assert.equal(text.includes(XIAOMO_UID), true, `${node} 應允許小墨 UID`);
    } else {
      assert.equal(text.includes(XIAOMO_UID), false, `${node} 不應允許小墨 UID`);
    }
  }
  assert.equal(rules.examRanges[".read"].includes(TEACHER_UID), true);
  assert.equal(rules.students[".read"].includes(TEACHER_UID), true);
});
