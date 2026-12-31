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
