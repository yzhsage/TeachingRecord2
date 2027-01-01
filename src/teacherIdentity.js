/* 老師身分以固定 Firebase UID 認定，與 firebase.rules.json 的
   auth.uid 條件必須一致；不要再用電子郵件判斷老師身分，
   因為電子郵件可被同名註冊或變更，UID 才是帳號本體。 */
export const TEACHER_UID = "2hxdhj34i4f7kef9l8BxsPqbrLq1";

/* 管理者密碼登入的帳號本身（signInWithEmailAndPassword 需要電子郵件
   當登入帳號），只用於登入，不用於身分判斷。 */
export const TEACHER_LOGIN_EMAIL = "yzhsage@gmail.com";

export function isTeacherUser(user) {
  return user?.uid === TEACHER_UID;
}

/* 小墨專用帳號（2027-01-01 老師核准）：前端視為受限管理員，
   只顯示行事曆與段考專區；實際權限由 firebase.rules.json 把關：
   examRanges、calendarEvents 可讀寫，students、classes 唯讀，
   其餘節點（收費、成績、點名、家長入口等）一律禁止。 */
export const MUSE_UID = "QlAis7oTKrTBTGBv4nFVKirVfuE2";

export function isMuseUser(user) {
  return user?.uid === MUSE_UID;
}

export function isAdminUser(user) {
  return isTeacherUser(user) || isMuseUser(user);
}
