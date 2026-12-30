import { useState, type FormEvent } from "react";
import { api, getApiBaseUrl, setStoredToken, type TenantInfo, type UserInfo } from "../api";

interface AuthViewProps {
  onSuccess: (user: UserInfo, tenant: TenantInfo) => void;
}

export function AuthView({ onSuccess }: AuthViewProps) {
  const [mode, setMode] = useState<"login" | "register">("register");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [workspaceName, setWorkspaceName] = useState("MyCondo Portfolio");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res =
        mode === "register"
          ? await api.register({ email, password, displayName, workspaceName })
          : await api.login({ email, password });
      setStoredToken(res.token);
      onSuccess(res.user, res.tenant);
    } catch (err) {
      setError(err instanceof Error ? err.message : "เกิดข้อผิดพลาด");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="auth-wrap">
      <div className="auth-card">
        <div className="brand" style={{ marginBottom: 18 }}>
          <div className="brand-logo">MC</div>
          <div>
            <h1>MyCondos</h1>
            <small>แพลตฟอร์มจัดการประกาศขาย-เช่าคอนโด</small>
          </div>
        </div>

        <div className="pill-row" style={{ marginBottom: 18 }}>
          <button
            type="button"
            className={`btn ${mode === "register" ? "btn-primary" : ""}`}
            style={{ flex: 1 }}
            onClick={() => {
              setMode("register");
              setError(null);
            }}
          >
            สร้างบัญชีใหม่
          </button>
          <button
            type="button"
            className={`btn ${mode === "login" ? "btn-primary" : ""}`}
            style={{ flex: 1 }}
            onClick={() => {
              setMode("login");
              setError(null);
            }}
          >
            เข้าสู่ระบบ
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {mode === "register" && (
            <>
              <div className="field">
                <label>ชื่อผู้ใช้งาน</label>
                <input
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="เช่น คุณดอย / เจ้าของห้อง"
                />
              </div>
              <div className="field">
                <label>ชื่อ Workspace / พอร์ตคอนโด</label>
                <input
                  value={workspaceName}
                  onChange={(e) => setWorkspaceName(e.target.value)}
                  placeholder="MyCondo Portfolio"
                />
              </div>
            </>
          )}

          <div className="field">
            <label>อีเมล</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="owner@mycondos.com"
            />
          </div>

          <div className="field">
            <label>รหัสผ่าน (อย่างน้อย 8 ตัวอักษร)</label>
            <input
              type="password"
              required
              minLength={mode === "register" ? 8 : 1}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
            />
          </div>

          {error && (
            <div style={{ color: "#dc2626", fontSize: 13, background: "#fef2f2", padding: "8px 10px", borderRadius: 8 }}>
              {error}
            </div>
          )}

          <button className="btn btn-primary" type="submit" disabled={loading} style={{ marginTop: 4, padding: "10px 14px" }}>
            {loading ? "กำลังดำเนินการ..." : mode === "register" ? "สร้าง Workspace & เริ่มใช้งาน" : "เข้าสู่ระบบ"}
          </button>
        </form>

        <div style={{ marginTop: 18, fontSize: 12, color: "#64748b", textAlign: "center" }}>
          API Endpoint: <code>{getApiBaseUrl()}</code>
        </div>
      </div>
    </div>
  );
}
