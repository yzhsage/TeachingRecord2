import React, { Suspense, lazy, useEffect, useState } from "react";
import { GoogleAuthProvider, createUserWithEmailAndPassword, onAuthStateChanged, signInWithEmailAndPassword, signInWithPopup } from "firebase/auth";
import { auth } from "./firebase";
/* Lazy: the parent portal pulls in the chart library, which the
   teacher landing screen must not wait for. */
const ParentPortal = lazy(() => import("./ParentPortal.jsx"));
import { THEME_CSS } from "./theme.js";
import { TEACHER_LOGIN_EMAIL, isAdminUser, isMuseUser } from "./teacherIdentity.js";

const googleProvider = new GoogleAuthProvider();

export default function AuthGate({ children }) {
  const [user, setUser] = useState(undefined);
  const [password, setPassword] = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [email, setEmail] = useState("");
  const [portalMode, setPortalMode] = useState("login");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => onAuthStateChanged(auth, (nextUser) => setUser(nextUser)), []);

  async function handleGoogleLogin() {
    setError(""); setLoading(true);
    try { await signInWithPopup(auth, googleProvider); }
    catch (err) { setError(err.code === "auth/popup-closed-by-user" ? "登入視窗已關閉。" : "Google 登入失敗，請確認已啟用 Google 登入。"); }
    finally { setLoading(false); }
  }

  async function handleTeacherLogin(event) {
    event.preventDefault(); setError(""); setLoading(true);
    try { await signInWithEmailAndPassword(auth, TEACHER_LOGIN_EMAIL, adminPassword); }
    catch (err) { setError("管理者密碼錯誤，請再試一次。"); }
    finally { setLoading(false); setAdminPassword(""); }
  }

  async function handlePortalEmail(event) {
    event.preventDefault(); setError(""); setLoading(true);
    try {
      if (portalMode === "register") await createUserWithEmailAndPassword(auth, email.trim(), password);
      else await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch (err) {
      const messages = {
        "auth/email-already-in-use": "這個電子郵件已註冊，請改用登入。",
        "auth/invalid-credential": "電子郵件或密碼錯誤。",
        "auth/weak-password": "密碼至少需要 6 個字元。",
        "auth/invalid-email": "電子郵件格式不正確。",
      };
      setError(messages[err.code] || "登入失敗，請稍後再試。");
    } finally { setLoading(false); setPassword(""); }
  }

  if (user === undefined) return <div className="auth-shell"><div className="auth-loading">載入中…</div><style>{AUTH_CSS}</style></div>;
  if (user && !isAdminUser(user)) return <Suspense fallback={<div className="auth-shell"><div className="auth-loading">載入中…</div><style>{AUTH_CSS}</style></div>}><ParentPortal user={user} /></Suspense>;
  if (user) return React.cloneElement(children, { restricted: isMuseUser(user) });

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <div className="auth-title">教學紀錄</div>
        {error && <div className="auth-error">{error}</div>}
        <button type="button" className="google-btn" onClick={handleGoogleLogin} disabled={loading}>使用 Google 帳戶登入</button>
        <div className="auth-divider"><span>家長／學生電子郵件登入</span></div>
        <div className="auth-mode-tabs"><button type="button" className={portalMode === "login" ? "active" : ""} onClick={() => { setPortalMode("login"); setError(""); }}>登入</button><button type="button" className={portalMode === "register" ? "active" : ""} onClick={() => { setPortalMode("register"); setError(""); }}>首次註冊</button></div>
        <form onSubmit={handlePortalEmail}>
          <input type="email" className="auth-input" placeholder="家長／學生電子郵件" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
          <input type="password" className="auth-input" placeholder="密碼（至少 6 個字元）" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={portalMode === "register" ? "new-password" : "current-password"} />
          <button type="submit" className="portal-email-btn" disabled={loading || !email.trim() || password.length < 6}>{portalMode === "register" ? "建立家長／學生帳戶" : "家長／學生登入"}</button>
        </form>
        <div className="auth-divider"><span>管理者登入</span></div>
        <form onSubmit={handleTeacherLogin}>
          <input type="password" className="auth-input" placeholder="請輸入管理者密碼" value={adminPassword} onChange={(e) => setAdminPassword(e.target.value)} autoComplete="current-password" />
          <button type="submit" className="auth-btn" disabled={loading || !adminPassword}>{loading ? "登入中…" : "管理者登入"}</button>
        </form>
      </div>
      <style>{AUTH_CSS}</style>
    </div>
  );
}

const AUTH_CSS = `
${THEME_CSS}
.auth-shell{min-height:100vh;display:flex;align-items:center;justify-content:center;background:var(--paper);color:var(--ink);font-family:'Noto Sans TC',-apple-system,BlinkMacSystemFont,sans-serif;padding:20px}
.auth-shell *{box-sizing:border-box}
.auth-card{width:100%;max-width:360px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:28px 24px;display:flex;flex-direction:column;gap:12px;box-shadow:var(--shadow-soft)}
.auth-title{font-family:'Noto Serif TC',serif;font-weight:700;font-size:19px;text-align:center;margin-bottom:6px;color:var(--ink)}
.auth-input{width:100%;margin-bottom:8px}
.auth-error{color:var(--danger);font-size:13px;margin:8px 0}
.auth-divider{display:flex;align-items:center;gap:8px;color:var(--ink-soft);font-size:12px;margin:6px 0}
.auth-divider:before,.auth-divider:after{content:"";height:1px;background:var(--line);flex:1}
.auth-mode-tabs{display:flex;gap:6px}
.auth-mode-tabs button{flex:1;min-height:34px;border:1px solid var(--line);background:var(--card);border-radius:8px;color:var(--ink-soft);font-family:inherit;font-size:13px;font-weight:600;cursor:pointer}
.auth-mode-tabs button.active{background:var(--blue-soft);border-color:var(--blue);color:var(--blue-deep);font-weight:700}
.auth-loading{color:var(--ink-soft);font-size:14px}
`;
