import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MUSE_UID, TEACHER_UID, isAdminUser, isMuseUser, isTeacherUser } from "../src/teacherIdentity.js";

test("老師身分只認固定 UID，不認電子郵件", () => {
  assert.equal(isTeacherUser({ uid: TEACHER_UID, email: "any@example.com" }), true);
  assert.equal(isTeacherUser({ uid: "someone-else", email: "yzhsage@gmail.com" }), false);
  assert.equal(isTeacherUser(null), false);
  assert.equal(isTeacherUser(undefined), false);
  assert.equal(isTeacherUser({}), false);
});

test("小墨帳號是受限管理員：前端認 UID、規則只開兩節點可寫與學生班級唯讀", () => {
  assert.equal(isMuseUser({ uid: MUSE_UID }), true);
  assert.equal(isMuseUser({ uid: TEACHER_UID }), false);
  assert.equal(isAdminUser({ uid: MUSE_UID }), true);
  assert.equal(isAdminUser({ uid: TEACHER_UID }), true);
  assert.equal(isAdminUser({ uid: "someone-else" }), false);
  assert.equal(isTeacherUser({ uid: MUSE_UID }), false);
  const rules = JSON.parse(readFileSync(new URL("../firebase.rules.json", import.meta.url), "utf8")).rules;
  const XIAOMO_UID = "QlAis7oTKrTBTGBv4nFVKirVfuE2";
  const serialized = JSON.stringify(rules);
  assert.equal(serialized.includes("yzhsage@gmail.com"), false);
  assert.equal(serialized.includes("auth.token.email"), false);
  for (const [node, value] of Object.entries(rules)) {
    const text = JSON.stringify(value);
    if (["calendarEvents", "examRanges", "students", "classes"].includes(node)) {
      assert.equal(text.includes(XIAOMO_UID), true, `${node} 應允許小墨 UID`);
    } else {
      assert.equal(text.includes(XIAOMO_UID), false, `${node} 不應允許小墨 UID`);
    }
  }
  assert.equal(rules.examRanges[".read"].includes(TEACHER_UID), true);
  assert.equal(rules.students[".read"].includes(TEACHER_UID), true);
  // 學生與班級對小墨唯讀：.write 不得含小墨 UID
  assert.equal(rules.students[".write"].includes(XIAOMO_UID), false);
  assert.equal(rules.classes[".write"].includes(XIAOMO_UID), false);
  assert.equal(rules.examRanges[".write"].includes(XIAOMO_UID), true);
  assert.equal(rules.calendarEvents[".write"].includes(XIAOMO_UID), true);
});
