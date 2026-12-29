"use client";

import React, { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";

// ─── Session store (per tab) ─────────────────────────────────────────────────

const STORAGE_KEY = "vrx_admin_session";
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function setStoredSession(session: { token: string; expiresAt: number } | null) {
  if (session) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  else sessionStorage.removeItem(STORAGE_KEY);
  listeners.forEach((listener) => listener());
}

function parseSession(raw: string | null): { token: string; expiresAt: number } | null {
  if (!raw) return null;
  try {
    const session = JSON.parse(raw);
    return typeof session?.token === "string" && typeof session?.expiresAt === "number" ? session : null;
  } catch {
    return null;
  }
}

// ─── Gate ────────────────────────────────────────────────────────────────────

/**
 * Shows the login form until the server accepts the session. This is only the
 * UI: the Convex functions check the token themselves on every call.
 */
export default function AdminGate({ children }: {
  children: (session: { token: string; logout: () => void }) => React.ReactNode;
}) {
  const raw = useSyncExternalStore(subscribe, () => sessionStorage.getItem(STORAGE_KEY), () => null);
  const session = parseSession(raw);
  const token = session?.token;
  const expiresAt = session?.expiresAt;

  const valid = useQuery(api.admin.checkSession, token ? { token } : "skip");
  const logoutMutation = useMutation(api.admin.logout);

  useEffect(() => {
    if (valid === false) setStoredSession(null);
  }, [valid]);

  useEffect(() => {
    if (expiresAt === undefined) return;
    const t = setTimeout(() => setStoredSession(null), Math.max(0, expiresAt - Date.now()));
    return () => clearTimeout(t);
  }, [expiresAt]);

  const logout = useCallback(() => {
    if (token) logoutMutation({ token }).catch(() => {});
    setStoredSession(null);
  }, [token, logoutMutation]);

  if (!token || valid === false) return <LoginForm />;
  if (!valid) {
    return <div className="min-h-screen bg-slate-950 flex items-center justify-center text-slate-400 animate-pulse">กำลังโหลด...</div>;
  }
  return <>{children({ token, logout })}</>;
}

// ─── Login form ──────────────────────────────────────────────────────────────

const ERRORS = {
  wrong_password: "รหัสผ่านไม่ถูกต้อง ลองอีกครั้ง",
  locked: "ใส่รหัสผิดหลายครั้งเกินไป กรุณารอ 15 นาที",
  not_configured: "ยังไม่ได้ตั้งค่า ADMIN_PASSWORD ใน Convex (อย่างน้อย 12 ตัวอักษร)",
  network: "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ลองอีกครั้ง",
};

function LoginForm() {
  const login = useAction(api.admin.login);
  const [input, setInput] = useState("");
  const [error, setError] = useState<keyof typeof ERRORS | null>(null);
  const [shake, setShake] = useState(false);
  const [busy, setBusy] = useState(false);

  const fail = (reason: keyof typeof ERRORS) => {
    setError(reason);
    setShake(true);
    setTimeout(() => setShake(false), 500);
    setInput("");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !input) return;
    setBusy(true);
    try {
      const result = await login({ password: input });
      if (result.status === "ok") setStoredSession({ token: result.token, expiresAt: result.expiresAt });
      else fail(result.status);
    } catch {
      fail("network");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="min-h-screen bg-slate-950 flex flex-col items-center justify-center p-8">
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-1/3 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[400px] bg-rose-600/10 rounded-full blur-3xl" />
      </div>

      <div
        className={`relative z-10 w-full max-w-md bg-slate-900/80 border ${
          error ? "border-rose-500" : "border-slate-700"
        } rounded-2xl p-10 backdrop-blur-md shadow-2xl transition-colors duration-300 ${
          shake ? "animate-shake" : ""
        }`}
      >
        <div className="flex justify-center mb-6">
          <div className="w-20 h-20 rounded-full bg-slate-800 border-2 border-slate-600 flex items-center justify-center text-4xl shadow-inner">
            🔒
          </div>
        </div>

        <h1 className="text-3xl font-extrabold text-center text-transparent bg-clip-text bg-gradient-to-r from-rose-400 to-orange-400 mb-2">
          ADMIN PANEL
        </h1>
        <p className="text-slate-400 text-center text-sm mb-8">
          กรุณาใส่รหัสผ่านผู้ดูแลระบบ
        </p>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <input
            type="password"
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              setError(null);
            }}
            placeholder="รหัสผ่าน..."
            autoComplete="current-password"
            autoFocus
            className={`w-full bg-slate-800 border-2 ${
              error ? "border-rose-500 text-rose-300" : "border-slate-600 text-white"
            } rounded-xl px-5 py-4 text-xl font-mono tracking-widest placeholder:text-slate-600 focus:outline-none focus:border-cyan-500 transition-colors`}
          />

          {error && (
            <p className="text-rose-400 text-sm text-center">
              ❌ {ERRORS[error]}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full py-4 bg-gradient-to-r from-rose-600 to-orange-500 hover:from-rose-500 hover:to-orange-400 text-white font-bold text-lg rounded-xl transition-all duration-200 shadow-lg hover:scale-[1.02] active:scale-95 disabled:opacity-50"
          >
            {busy ? "กำลังตรวจสอบ..." : "เข้าสู่ระบบ Admin →"}
          </button>
        </form>

        <p className="text-slate-600 text-xs text-center mt-6">
          VRX Admin Panel • จัดการข้อมูลผู้ใช้
        </p>
      </div>

      <style>{`
        @keyframes shake {
          0%, 100% { transform: translateX(0); }
          20%       { transform: translateX(-8px); }
          40%       { transform: translateX(8px); }
          60%       { transform: translateX(-6px); }
          80%       { transform: translateX(6px); }
        }
        .animate-shake { animation: shake 0.4s ease-in-out; }
      `}</style>
    </main>
  );
}
