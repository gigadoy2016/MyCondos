import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  api,
  getApiBaseUrl,
  getStoredToken,
  resolveFullMediaUrl,
  setStoredToken,
  type ChannelItem,
  type DashboardSummary,
  type HealthResponse,
  type LeadItem,
  type ListingItem,
  type PropertyItem,
  type TenantInfo,
  type UserInfo,
} from "./api";
import { AuthView } from "./components/AuthView";
import { PropertyModal } from "./components/PropertyModal";
import { MediaGalleryModal } from "./components/MediaGalleryModal";

type TabKey = "dashboard" | "properties" | "matrix" | "leads" | "settings";

const LEAD_STAGES: Array<{ value: LeadItem["stage"]; label: string; badge: string }> = [
  { value: "NEW", label: "ทักมาใหม่ (NEW)", badge: "badge-green" },
  { value: "CONTACTED", label: "ตอบกลับแล้ว", badge: "badge-blue" },
  { value: "VIEWING_SCHEDULED", label: "นัดดูห้องแล้ว", badge: "badge-amber" },
  { value: "NEGOTIATING", label: "กำลังต่อรอง", badge: "badge-amber" },
  { value: "WON", label: "ปิดดีลสำเร็จ (WON)", badge: "badge-green" },
  { value: "LOST", label: "ไม่ไปต่อ (LOST)", badge: "badge-slate" },
];

function fmtMoney(v?: number | null): string {
  if (v == null) return "-";
  return new Intl.NumberFormat("th-TH").format(v);
}

function fmtDate(iso?: string | null): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleDateString("th-TH", { day: "2-digit", month: "short", year: "2-digit" });
}

function listingBadge(status: string): string {
  if (status === "ACTIVE") return "badge-green";
  if (status === "EXPIRING_SOON" || status === "REPOST_PENDING") return "badge-amber";
  if (status === "EXPIRED") return "badge-red";
  if (status === "CLOSED") return "badge-slate";
  return "badge-blue";
}

function captionKeyForChannel(channelCode: string): string {
  if (channelCode === "fb_marketplace") return "fb_marketplace";
  if (channelCode === "fb_group") return "fb_group";
  return "portal_th";
}

export function App() {
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<UserInfo | null>(null);
  const [tenant, setTenant] = useState<TenantInfo | null>(null);
  const [lineConfigured, setLineConfigured] = useState(false);

  const [tab, setTab] = useState<TabKey>("dashboard");
  const [toast, setToast] = useState<string | null>(null);

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [channels, setChannels] = useState<ChannelItem[]>([]);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [properties, setProperties] = useState<PropertyItem[]>([]);
  const [listings, setListings] = useState<ListingItem[]>([]);
  const [leads, setLeads] = useState<LeadItem[]>([]);

  // Modals & forms
  const [editingProperty, setEditingProperty] = useState<PropertyItem | null | undefined>(undefined);
  const [galleryPropertyId, setGalleryPropertyId] = useState<string | null>(null);
  const [listingDraft, setListingDraft] = useState<{
    propertyId: string;
    channelCode: string;
    externalUrl: string;
    lastViewsCount: string;
  } | null>(null);
  const [leadForm, setLeadForm] = useState({
    propertyId: "",
    sourceChannel: "propertyhub",
    contactName: "",
    contactPhone: "",
    contactLine: "",
    message: "",
  });
  const [lineUserIdInput, setLineUserIdInput] = useState("");
  const [savingLine, setSavingLine] = useState(false);
  const [pwForm, setPwForm] = useState({ currentPassword: "", newPassword: "" });
  const [savingPw, setSavingPw] = useState(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3200);
  }, []);

  const loadAllData = useCallback(async () => {
    const [h, ch, sum, props, lst, lds] = await Promise.all([
      api.health().catch(() => null),
      api.channels().catch(() => ({ channels: [] })),
      api.dashboardSummary(),
      api.listProperties(),
      api.listListings(),
      api.listLeads(),
    ]);
    if (h) setHealth(h);
    setChannels(ch.channels);
    setSummary(sum);
    setProperties(props.properties);
    setListings(lst.listings);
    setLeads(lds.leads);
  }, []);

  useEffect(() => {
    async function init() {
      const token = getStoredToken();
      if (!token) {
        setBooting(false);
        return;
      }
      try {
        const me = await api.me();
        setUser(me.user);
        setTenant(me.tenant);
        setLineConfigured(me.lineConfigured);
        setLineUserIdInput(me.user.lineUserId ?? "");
        await loadAllData();
      } catch {
        setStoredToken(null);
      } finally {
        setBooting(false);
      }
    }
    void init();
  }, [loadAllData]);

  const listingMatrixMap = useMemo(() => {
    const map = new Map<string, ListingItem>();
    for (const l of listings) {
      map.set(`${l.propertyId}::${l.channelCode}`, l);
    }
    return map;
  }, [listings]);

  async function handleAuthSuccess(u: UserInfo, t: TenantInfo) {
    setUser(u);
    setTenant(t);
    setLineUserIdInput(u.lineUserId ?? "");
    try {
      const me = await api.me();
      setLineConfigured(me.lineConfigured);
    } catch {
      // ignore
    }
    await loadAllData();
    showToast(`ยินดีต้อนรับคุณ ${u.displayName}`);
  }

  function handleLogout() {
    setStoredToken(null);
    setUser(null);
    setTenant(null);
  }

  async function handleSeedSample() {
    try {
      const res = await api.seedSample();
      await loadAllData();
      showToast(res.seeded ? `เติมข้อมูลตัวอย่าง ${res.propertiesCreated} ห้องเรียบร้อย` : res.message || "มีข้อมูลอยู่แล้ว");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "เติมข้อมูลไม่สำเร็จ");
    }
  }

  async function handleBulkCloseProperty(p: PropertyItem, newStatus: "SOLD" | "RENTED") {
    if (!confirm(`ยืนยันเปลี่ยนสถานะ "${p.projectName}" เป็น ${newStatus} และปิดประกาศทุกช่องทาง?`)) return;
    try {
      const res = await api.updateProperty(p.id, { status: newStatus, closeActiveListings: true });
      await loadAllData();
      showToast(`อัปเดตสถานะเป็น ${newStatus} และปิดประกาศแล้ว ${res.closedListingsCount} รายการ`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "อัปเดตไม่สำเร็จ");
    }
  }

  async function handleDeleteProperty(p: PropertyItem) {
    if (!confirm(`ยืนยันลบห้อง "${p.projectName}" และโพสต์ที่เกี่ยวข้องทั้งหมด?`)) return;
    try {
      await api.deleteProperty(p.id);
      await loadAllData();
      showToast("ลบห้องคอนโดเรียบร้อย");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "ลบไม่สำเร็จ");
    }
  }

  async function handleCopyPropertyCaption(propertyId: string, channelCode: string) {
    const prop = properties.find((p) => p.id === propertyId);
    const key = captionKeyForChannel(channelCode);
    const text = prop?.captions?.[key] || prop?.captions?.portal_th;
    if (!text) {
      showToast("ยังไม่มีแคปชันสำหรับห้องนี้");
      return;
    }
    await navigator.clipboard.writeText(text);
    showToast(`คัดลอกแคปชัน (${key}) แล้ว พร้อมวางลงประกาศ!`);
  }

  async function handleCreateListing(e: FormEvent) {
    e.preventDefault();
    if (!listingDraft) return;
    try {
      await api.createListing({
        propertyId: listingDraft.propertyId,
        channelCode: listingDraft.channelCode,
        externalUrl: listingDraft.externalUrl.trim() || undefined,
        status: "ACTIVE",
        lastViewsCount: Number(listingDraft.lastViewsCount || 0),
      });
      setListingDraft(null);
      await loadAllData();
      showToast("บันทึกโพสต์และคำนวณรอบรีโพสต์อัตโนมัติเรียบร้อย");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "บันทึกโพสต์ไม่สำเร็จ");
    }
  }

  async function handleRepost(listingId: string) {
    try {
      await api.repostListing(listingId, { action: "REPOST", mode: "ASSISTED", note: "Reposted from Dashboard" });
      await loadAllData();
      showToast("อัปเดตการรีโพสต์และตั้งรอบถัดไปเรียบร้อย");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "รีโพสต์ไม่สำเร็จ");
    }
  }

  async function handleUpdateViews(listing: ListingItem) {
    const input = prompt(`กรอกยอดวิวล่าสุดของ ${listing.projectName} (${listing.channelName}):`, String(listing.lastViewsCount));
    if (input === null) return;
    const views = Number(input);
    if (!Number.isInteger(views) || views < 0) {
      showToast("กรุณากรอกตัวเลขจำนวนเต็มตั้งแต่ 0 ขึ้นไป");
      return;
    }
    try {
      await api.updateListing(listing.id, { lastViewsCount: views });
      await loadAllData();
      showToast("อัปเดตยอดวิวเรียบร้อย");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "อัปเดตยอดวิวไม่สำเร็จ");
    }
  }

  async function handleCreateLead(e: FormEvent) {
    e.preventDefault();
    try {
      const res = await api.createLead({
        propertyId: leadForm.propertyId || undefined,
        sourceChannel: leadForm.sourceChannel,
        contactName: leadForm.contactName.trim() || undefined,
        contactPhone: leadForm.contactPhone.trim() || undefined,
        contactLine: leadForm.contactLine.trim() || undefined,
        message: leadForm.message.trim() || undefined,
      });
      setLeadForm({
        propertyId: "",
        sourceChannel: "propertyhub",
        contactName: "",
        contactPhone: "",
        contactLine: "",
        message: "",
      });
      await loadAllData();
      showToast(
        res.notification.sent
          ? "บันทึก Lead ใหม่ + ส่งแจ้งเตือน LINE แล้ว!"
          : "บันทึก Lead ใหม่เรียบร้อย"
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "บันทึก Lead ไม่สำเร็จ");
    }
  }

  async function handleUpdateLeadStage(leadId: string, stage: LeadItem["stage"]) {
    try {
      await api.updateLead(leadId, { stage });
      await loadAllData();
      showToast(`เปลี่ยนสถานะ Lead เป็น ${stage}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "อัปเดตสถานะไม่สำเร็จ");
    }
  }

  async function handleSaveLineProfile(e: FormEvent) {
    e.preventDefault();
    setSavingLine(true);
    try {
      const res = await api.updateProfile({ lineUserId: lineUserIdInput.trim() || null });
      setUser(res.user);
      showToast("บันทึก LINE User ID เรียบร้อย");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "บันทึกไม่สำเร็จ");
    } finally {
      setSavingLine(false);
    }
  }

  async function handleTestLine() {
    try {
      const res = await api.testLine();
      showToast(res.sent ? "ส่งข้อความทดสอบเข้า LINE สำเร็จ!" : `ยังไม่สามารถส่ง LINE ได้: ${res.reason}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "ทดสอบ LINE ไม่สำเร็จ");
    }
  }

  async function handleChangePassword(e: FormEvent) {
    e.preventDefault();
    setSavingPw(true);
    try {
      await api.changePassword(pwForm);
      setPwForm({ currentPassword: "", newPassword: "" });
      showToast("เปลี่ยนรหัสผ่านเรียบร้อยแล้ว!");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "เปลี่ยนรหัสผ่านไม่สำเร็จ");
    } finally {
      setSavingPw(false);
    }
  }

  const galleryProperty = useMemo(
    () => properties.find((p) => p.id === galleryPropertyId) ?? null,
    [properties, galleryPropertyId]
  );

  if (booting) {
    return (
      <div className="auth-wrap">
        <div style={{ color: "#64748b", fontWeight: 600 }}>กำลังโหลด MyCondos...</div>
      </div>
    );
  }

  if (!user || !tenant) {
    return <AuthView onSuccess={handleAuthSuccess} />;
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-logo">MC</div>
          <div>
            <h1>MyCondos</h1>
            <small>
              {tenant.name} · {tenant.planTier} ({summary?.totalProperties ?? 0}/{tenant.maxProperties} ห้อง)
            </small>
          </div>
        </div>

        <nav className="nav-tabs">
          <button className={`nav-tab ${tab === "dashboard" ? "active" : ""}`} onClick={() => setTab("dashboard")}>
            ภาพรวม
          </button>
          <button className={`nav-tab ${tab === "properties" ? "active" : ""}`} onClick={() => setTab("properties")}>
            ห้องคอนโด ({properties.length})
          </button>
          <button className={`nav-tab ${tab === "matrix" ? "active" : ""}`} onClick={() => setTab("matrix")}>
            ตารางโพสต์ ({listings.length})
          </button>
          <button className={`nav-tab ${tab === "leads" ? "active" : ""}`} onClick={() => setTab("leads")}>
            คนสนใจ ({leads.length})
          </button>
          <button className={`nav-tab ${tab === "settings" ? "active" : ""}`} onClick={() => setTab("settings")}>
            ตั้งค่า & Cloud
          </button>
        </nav>

        <div className="user-area">
          <span>
            <strong>{user.displayName}</strong>
          </span>
          <button className="btn btn-sm" onClick={handleLogout}>
            ออกจากระบบ
          </button>
        </div>
      </header>

      <main className="main-container">
        {/* ================= TAB 1: DASHBOARD ================= */}
        {tab === "dashboard" && (
          <>
            <div className="section-header">
              <h2>ภาพรวมพอร์ตคอนโด (Executive Dashboard)</h2>
              <div className="pill-row">
                {properties.length === 0 && (
                  <button className="btn" onClick={handleSeedSample}>
                    ✨ เติมข้อมูลตัวอย่าง 2 ห้อง
                  </button>
                )}
                <button className="btn btn-primary" onClick={() => setEditingProperty(null)}>
                  + เพิ่มห้องคอนโด
                </button>
              </div>
            </div>

            <section className="kpi-grid">
              <div className="card">
                <div className="kpi-label">ห้องทั้งหมด (Properties)</div>
                <div className="kpi-value">{summary?.totalProperties ?? 0}</div>
                <div className="kpi-sub">
                  กำลังทำตลาด {summary?.activeProperties ?? 0} · ปิดดีล {summary?.closedProperties ?? 0}
                </div>
              </div>
              <div className="card">
                <div className="kpi-label">โพสต์ออนไลน์ (Active Listings)</div>
                <div className="kpi-value" style={{ color: "#2563eb" }}>
                  {summary?.activeListings ?? 0}
                </div>
                <div className="kpi-sub">ยอดเข้าชมรวม {fmtMoney(summary?.totalViews ?? 0)} วิว</div>
              </div>
              <div className="card">
                <div className="kpi-label">ใกล้หมดอายุ / ถึงรอบรีโพสต์</div>
                <div className="kpi-value" style={{ color: "#d97706" }}>
                  {summary?.expiringSoonListings ?? 0}
                </div>
                <div className="kpi-sub">รายการที่ควรดันประกาศวันนี้</div>
              </div>
              <div className="card">
                <div className="kpi-label">คนสนใจใหม่ (New Leads)</div>
                <div className="kpi-value" style={{ color: "#16a34a" }}>
                  {summary?.newLeadsCount ?? 0}
                </div>
                <div className="kpi-sub">
                  ทั้งหมด {summary?.totalLeadsCount ?? 0} · นัดดูห้อง {summary?.viewingScheduledCount ?? 0}
                </div>
              </div>
            </section>

            <section className="grid-2">
              <div className="card">
                <div className="section-header">
                  <h3>⏰ โพสต์ที่ต้องรีโพสต์ / ใกล้หมดอายุ</h3>
                  <button className="btn btn-sm" onClick={() => setTab("matrix")}>
                    ดูทั้งหมด
                  </button>
                </div>
                {summary && summary.actionQueue.listings.length > 0 ? (
                  summary.actionQueue.listings.map((item) => (
                    <div className="list-item" key={item.id}>
                      <div>
                        <div style={{ fontWeight: 700 }}>
                          {item.projectName}{" "}
                          <span className={`badge ${listingBadge(item.status)}`}>{item.status}</span>
                        </div>
                        <div style={{ fontSize: 12.5, color: "#64748b", marginTop: 2 }}>
                          ช่องทาง: <strong>{item.channelName}</strong> · หมดอายุ {fmtDate(item.expiresAt)} · รอบรีโพสต์{" "}
                          {fmtDate(item.nextRepostAt)}
                        </div>
                      </div>
                      <div className="pill-row">
                        <a
                          href={item.externalUrl || item.portalUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="btn btn-sm"
                        >
                          เปิดเว็บ
                        </a>
                        <button className="btn btn-sm btn-primary" onClick={() => handleRepost(item.id)}>
                          รีโพสต์แล้ว
                        </button>
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="empty-state">ยังไม่มีโพสต์ที่ถึงรอบรีโพสต์วันนี้</div>
                )}
              </div>

              <div className="card">
                <div className="section-header">
                  <h3>🔥 คนสนใจใหม่ที่ยังไม่ตอบ (New Leads)</h3>
                  <button className="btn btn-sm" onClick={() => setTab("leads")}>
                    เปิด Inbox
                  </button>
                </div>
                {summary && summary.actionQueue.newLeads.length > 0 ? (
                  summary.actionQueue.newLeads.map((ld) => (
                    <div className="list-item" key={ld.id}>
                      <div>
                        <div style={{ fontWeight: 700 }}>
                          {ld.contactName || "ผู้สนใจ"} ·{" "}
                          <span className="badge badge-blue">{ld.sourceChannel}</span>
                        </div>
                        <div style={{ fontSize: 12.5, color: "#475569", marginTop: 2 }}>
                          {ld.projectName ? `ห้อง: ${ld.projectName}` : "ไม่ระบุห้อง"}{" "}
                          {ld.contactPhone ? `· โทร ${ld.contactPhone}` : ""}{" "}
                          {ld.contactLine ? `· LINE ${ld.contactLine}` : ""}
                        </div>
                        {ld.message && (
                          <div style={{ fontSize: 12.5, color: "#64748b", marginTop: 4 }}>"{ld.message}"</div>
                        )}
                      </div>
                      <button
                        className="btn btn-sm btn-success"
                        onClick={() => handleUpdateLeadStage(ld.id, "CONTACTED")}
                      >
                        ตอบแล้ว
                      </button>
                    </div>
                  ))
                ) : (
                  <div className="empty-state">ไม่มี Lead ใหม่ค้างตอบ</div>
                )}
              </div>
            </section>

            <section className="card">
              <div className="section-header">
                <h3>📊 ประสิทธิภาพรายช่องทาง (Channel Performance)</h3>
              </div>
              {summary && summary.channelPerformance.length > 0 ? (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>แพลตฟอร์ม</th>
                        <th>จำนวนโพสต์</th>
                        <th>ยอดเข้าชมรวม</th>
                        <th>คนทัก (Leads)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary.channelPerformance.map((cp) => (
                        <tr key={cp.channelCode}>
                          <td>
                            <strong>{cp.channelName}</strong>
                          </td>
                          <td>{cp.listingsCount}</td>
                          <td>{fmtMoney(cp.totalViews)}</td>
                          <td>{cp.leadsCount}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="empty-state">เพิ่มโพสต์ในหน้า "ตารางโพสต์" เพื่อเริ่มเก็บสถิติเปรียบเทียบแต่ละเว็บ</div>
              )}
            </section>
          </>
        )}

        {/* ================= TAB 2: PROPERTY VAULT ================= */}
        {tab === "properties" && (
          <div className="card">
            <div className="section-header">
              <h2>คลังห้องคอนโด (Property Vault — Single Source of Truth)</h2>
              <button className="btn btn-primary" onClick={() => setEditingProperty(null)}>
                + เพิ่มห้องคอนโด
              </button>
            </div>

            {properties.length === 0 ? (
              <div className="empty-state">
                <p>ยังไม่มีข้อมูลห้องคอนโดในระบบ</p>
                <div className="pill-row" style={{ justifyContent: "center" }}>
                  <button className="btn btn-primary" onClick={() => setEditingProperty(null)}>
                    + เพิ่มห้องแรกของคุณ
                  </button>
                  <button className="btn" onClick={handleSeedSample}>
                    ✨ เติมข้อมูลตัวอย่าง 2 ห้อง
                  </button>
                </div>
              </div>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>โครงการ / ห้อง</th>
                      <th>สเปก</th>
                      <th>ราคาขาย / เช่า</th>
                      <th>สถานะ</th>
                      <th>โพสต์ / วิว / Lead</th>
                      <th>จัดการ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {properties.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                            {p.coverUrl ? (
                              <img
                                src={resolveFullMediaUrl(p.coverUrl)}
                                alt={p.projectName}
                                className="thumb-56"
                                style={{ cursor: "pointer" }}
                                onClick={() => setGalleryPropertyId(p.id)}
                              />
                            ) : (
                              <div
                                className="thumb-placeholder"
                                onClick={() => setGalleryPropertyId(p.id)}
                                title="คลิกเพื่อเพิ่มรูปห้อง"
                              >
                                📷
                              </div>
                            )}
                            <div>
                              <strong>{p.projectName}</strong>
                              <div style={{ fontSize: 12, color: "#64748b" }}>
                                {[p.building && `ตึก ${p.building}`, p.floor && `ชั้น ${p.floor}`, p.unitNo && `ห้อง ${p.unitNo}`]
                                  .filter(Boolean)
                                  .join(" · ") || "-"}
                              </div>
                              {p.driveFolderUrl && (
                                <a
                                  href={p.driveFolderUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  style={{ fontSize: 11.5 }}
                                >
                                  📁 เปิดโฟลเดอร์ Google Drive ↗
                                </a>
                              )}
                            </div>
                          </div>
                        </td>
                        <td>
                          {p.sizeSqm} ตร.ม.
                          <div style={{ fontSize: 12, color: "#64748b" }}>
                            {p.bedrooms} นอน {p.bathrooms} น้ำ
                          </div>
                        </td>
                        <td>
                          {p.salePrice ? <div>ขาย: {fmtMoney(p.salePrice)} ฿</div> : null}
                          {p.rentPrice ? <div>เช่า: {fmtMoney(p.rentPrice)} ฿/ด.</div> : null}
                        </td>
                        <td>
                          <span className={`badge ${p.status === "ACTIVE" ? "badge-green" : "badge-slate"}`}>
                            {p.status}
                          </span>
                        </td>
                        <td>
                          {p.activeListingsCount}/{p.totalListingsCount} โพสต์ · {fmtMoney(p.totalViews)} วิว ·{" "}
                          {p.leadsCount} Lead
                        </td>
                        <td>
                          <div className="pill-row">
                            <button
                              className="btn btn-sm btn-primary"
                              onClick={() => setGalleryPropertyId(p.id)}
                            >
                              📷 คลังรูป ({p.mediaCount})
                            </button>
                            <button className="btn btn-sm" onClick={() => setEditingProperty(p)}>
                              แก้ไข / แคปชัน
                            </button>
                            {p.status === "ACTIVE" && (
                              <button
                                className="btn btn-sm"
                                onClick={() =>
                                  handleBulkCloseProperty(p, p.dealType === "RENT" ? "RENTED" : "SOLD")
                                }
                              >
                                ปิดดีล+ปิดทุกโพสต์
                              </button>
                            )}
                            <button className="btn btn-sm btn-danger" onClick={() => handleDeleteProperty(p)}>
                              ลบ
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ================= TAB 3: POST MATRIX & REPOST ================= */}
        {tab === "matrix" && (
          <>
            <div className="card" style={{ marginBottom: 20 }}>
              <div className="section-header">
                <h2>ตารางกระจายประกาศ 10 เว็บไทย (Post Matrix)</h2>
                <span style={{ fontSize: 12.5, color: "#64748b" }}>
                  กด "+ โพสต์" เพื่อคัดลอกแคปชัน เปิดเว็บ และบันทึกวันหมดอายุอัตโนมัติ
                </span>
              </div>

              {properties.length === 0 ? (
                <div className="empty-state">เพิ่มห้องคอนโดในแท็บ "ห้องคอนโด" ก่อนเริ่มกระจายโพสต์ครับ</div>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th style={{ minWidth: 180 }}>ห้องคอนโด</th>
                        {channels.map((ch) => (
                          <th key={ch.code} className="matrix-cell">
                            <div>{ch.display_name}</div>
                            <div style={{ fontWeight: 400, fontSize: 11 }}>
                              รีโพสต์/{ch.recommended_repost_days}วัน
                            </div>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {properties.map((p) => (
                        <tr key={p.id}>
                          <td>
                            <strong>{p.projectName}</strong>
                            <div style={{ fontSize: 12, color: "#64748b" }}>
                              {p.unitNo ? `ห้อง ${p.unitNo}` : `${p.sizeSqm} ตร.ม.`}
                            </div>
                          </td>
                          {channels.map((ch) => {
                            const existing = listingMatrixMap.get(`${p.id}::${ch.code}`);
                            return (
                              <td key={ch.code} className="matrix-cell">
                                {existing ? (
                                  <div style={{ display: "flex", flexDirection: "column", gap: 4, alignItems: "center" }}>
                                    <span className={`badge ${listingBadge(existing.status)}`}>
                                      {existing.status}
                                    </span>
                                    <button
                                      className="btn btn-sm"
                                      style={{ fontSize: 11, padding: "2px 6px" }}
                                      onClick={() => handleRepost(existing.id)}
                                    >
                                      รีโพสต์ ({existing.repostCount})
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    className="btn btn-sm"
                                    onClick={() =>
                                      setListingDraft({
                                        propertyId: p.id,
                                        channelCode: ch.code,
                                        externalUrl: "",
                                        lastViewsCount: "0",
                                      })
                                    }
                                  >
                                    + โพสต์
                                  </button>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="card">
              <div className="section-header">
                <h3>รายการประกาศทั้งหมด & รอบหมดอายุ ({listings.length})</h3>
              </div>
              {listings.length === 0 ? (
                <div className="empty-state">ยังไม่มีประกาศที่บันทึกไว้ กด "+ โพสต์" จากตารางด้านบนได้เลย</div>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>ห้องคอนโด</th>
                        <th>ช่องทาง</th>
                        <th>สถานะ</th>
                        <th>หมดอายุ</th>
                        <th>รอบรีโพสต์ถัดไป</th>
                        <th>วิว / รีโพสต์</th>
                        <th>จัดการ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {listings.map((l) => (
                        <tr key={l.id}>
                          <td>
                            <strong>{l.projectName}</strong>
                            {l.unitNo ? ` (${l.unitNo})` : ""}
                          </td>
                          <td>
                            <a href={l.externalUrl || l.portalUrl} target="_blank" rel="noreferrer">
                              {l.channelName} ↗
                            </a>
                          </td>
                          <td>
                            <span className={`badge ${listingBadge(l.status)}`}>{l.status}</span>
                          </td>
                          <td>{fmtDate(l.expiresAt)}</td>
                          <td>{fmtDate(l.nextRepostAt)}</td>
                          <td>
                            {fmtMoney(l.lastViewsCount)} วิว · {l.repostCount} ครั้ง
                          </td>
                          <td>
                            <div className="pill-row">
                              <button
                                className="btn btn-sm"
                                onClick={() => handleCopyPropertyCaption(l.propertyId, l.channelCode)}
                              >
                                Copy แคปชัน
                              </button>
                              <button className="btn btn-sm" onClick={() => handleUpdateViews(l)}>
                                ใส่วิว
                              </button>
                              <button className="btn btn-sm btn-primary" onClick={() => handleRepost(l.id)}>
                                รีโพสต์แล้ว
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}

        {/* ================= TAB 4: LEADS MINI-CRM ================= */}
        {tab === "leads" && (
          <div className="grid-2" style={{ gridTemplateColumns: "minmax(300px, 380px) 1fr" }}>
            <div className="card" style={{ alignSelf: "start" }}>
              <div className="section-header">
                <h3>+ บันทึกคนสนใจใหม่ (Lead)</h3>
              </div>
              <form onSubmit={handleCreateLead} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div className="field">
                  <label>ห้องที่สนใจ</label>
                  <select
                    value={leadForm.propertyId}
                    onChange={(e) => setLeadForm((f) => ({ ...f, propertyId: e.target.value }))}
                  >
                    <option value="">-- ไม่ระบุห้อง --</option>
                    {properties.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.projectName} {p.unitNo ? `(${p.unitNo})` : ""}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>มาจากช่องทาง *</label>
                  <select
                    value={leadForm.sourceChannel}
                    onChange={(e) => setLeadForm((f) => ({ ...f, sourceChannel: e.target.value }))}
                  >
                    {channels.map((ch) => (
                      <option key={ch.code} value={ch.code}>
                        {ch.display_name}
                      </option>
                    ))}
                    <option value="line_direct">LINE / โทรตรง</option>
                    <option value="co_agent">Co-Agent</option>
                  </select>
                </div>
                <div className="field">
                  <label>ชื่อผู้ติดต่อ</label>
                  <input
                    value={leadForm.contactName}
                    onChange={(e) => setLeadForm((f) => ({ ...f, contactName: e.target.value }))}
                    placeholder="คุณ..."
                  />
                </div>
                <div className="field">
                  <label>เบอร์โทร</label>
                  <input
                    value={leadForm.contactPhone}
                    onChange={(e) => setLeadForm((f) => ({ ...f, contactPhone: e.target.value }))}
                    placeholder="08x-xxx-xxxx"
                  />
                </div>
                <div className="field">
                  <label>LINE ID</label>
                  <input
                    value={leadForm.contactLine}
                    onChange={(e) => setLeadForm((f) => ({ ...f, contactLine: e.target.value }))}
                    placeholder="@lineid"
                  />
                </div>
                <div className="field">
                  <label>ข้อความ / ความต้องการ</label>
                  <textarea
                    value={leadForm.message}
                    onChange={(e) => setLeadForm((f) => ({ ...f, message: e.target.value }))}
                    placeholder="เช่น สนใจนัดดูห้องวันเสาร์นี้ งบ 18,000-20,000"
                  />
                </div>
                <button type="submit" className="btn btn-primary">
                  บันทึก Lead (+แจ้งเตือน LINE ถ้าตั้งไว้)
                </button>
              </form>
            </div>

            <div className="card">
              <div className="section-header">
                <h2>Unified Lead Inbox & Mini-CRM ({leads.length})</h2>
              </div>
              {leads.length === 0 ? (
                <div className="empty-state">ยังไม่มีรายชื่อผู้สนใจในระบบ</div>
              ) : (
                leads.map((ld) => {
                  const stageMeta = LEAD_STAGES.find((s) => s.value === ld.stage) ?? LEAD_STAGES[0];
                  return (
                    <div className="list-item" key={ld.id}>
                      <div style={{ flex: 1 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                          <strong>{ld.contactName || "ผู้สนใจไม่ระบุชื่อ"}</strong>
                          <span className={`badge ${stageMeta.badge}`}>{stageMeta.label}</span>
                          <span className="badge badge-slate">{ld.sourceChannel}</span>
                          {ld.alertSentAt && <span className="badge badge-green">LINE Alert Sent</span>}
                        </div>
                        <div style={{ fontSize: 13, color: "#475569", marginTop: 4 }}>
                          {ld.projectName ? `🏢 ${ld.projectName}` : ""}
                          {ld.contactPhone ? ` · 📞 ${ld.contactPhone}` : ""}
                          {ld.contactLine ? ` · 💬 ${ld.contactLine}` : ""}
                        </div>
                        {ld.message && (
                          <div style={{ fontSize: 13, color: "#64748b", marginTop: 4 }}>{ld.message}</div>
                        )}
                        <div style={{ fontSize: 11.5, color: "#94a3b8", marginTop: 4 }}>
                          รับเมื่อ {fmtDate(ld.createdAt)}
                        </div>
                      </div>

                      <div style={{ display: "flex", flexDirection: "column", gap: 6, alignItems: "flex-end" }}>
                        <select
                          value={ld.stage}
                          onChange={(e) => handleUpdateLeadStage(ld.id, e.target.value as LeadItem["stage"])}
                          style={{ padding: "5px 8px", borderRadius: 8, border: "1px solid #cbd5e1", fontSize: 12.5 }}
                        >
                          {LEAD_STAGES.map((s) => (
                            <option key={s.value} value={s.value}>
                              {s.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* ================= TAB 5: SETTINGS & CLOUD DEPLOY ================= */}
        {tab === "settings" && (
          <div className="grid-2">
            <div className="card">
              <div className="section-header">
                <h3>🔔 ตั้งค่าแจ้งเตือน LINE Messaging API</h3>
                <span className={`badge ${lineConfigured ? "badge-green" : "badge-amber"}`}>
                  {lineConfigured ? "Token พร้อมใช้งาน" : "ยังไม่ใส่ LINE_CHANNEL_ACCESS_TOKEN"}
                </span>
              </div>
              <form onSubmit={handleSaveLineProfile} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <div className="field">
                  <label>LINE User ID ของคุณ (ขึ้นต้นด้วย U...)</label>
                  <input
                    value={lineUserIdInput}
                    onChange={(e) => setLineUserIdInput(e.target.value)}
                    placeholder="Uxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
                  />
                </div>
                <div className="pill-row">
                  <button className="btn btn-primary" type="submit" disabled={savingLine}>
                    {savingLine ? "กำลังบันทึก..." : "บันทึก LINE User ID"}
                  </button>
                  <button className="btn" type="button" onClick={handleTestLine}>
                    ทดสอบส่งข้อความ LINE
                  </button>
                </div>
              </form>

              <hr style={{ border: "none", borderTop: "1px solid #e2e8f0", margin: "20px 0" }} />

              <h3 style={{ margin: "0 0 10px" }}>🩺 สถานะการเชื่อมต่อระบบ</h3>
              <div style={{ fontSize: 13.5, display: "flex", flexDirection: "column", gap: 6 }}>
                <div>
                  API Endpoint: <code>{getApiBaseUrl()}</code>
                </div>
                <div>
                  PostgreSQL:{" "}
                  <span className={`badge ${health?.db.connected ? "badge-green" : "badge-red"}`}>
                    {health?.db.connected ? `Connected (${health.db.database}, ${health.db.latencyMs}ms)` : "Disconnected"}
                  </span>
                </div>
                <div>
                  Photo Storage:{" "}
                  <span className={`badge ${health?.storage?.mode === "supabase" ? "badge-green" : "badge-blue"}`}>
                    {health?.storage?.mode === "supabase"
                      ? `Supabase Storage (${health.storage.bucket})`
                      : "Local Disk (Dev)"}
                  </span>
                </div>
                <div>
                  Workspace ID: <code>{tenant.id}</code>
                </div>
              </div>

              <hr style={{ border: "none", borderTop: "1px solid #e2e8f0", margin: "20px 0" }} />

              <h3 style={{ margin: "0 0 10px" }}>🔑 เปลี่ยนรหัสผ่าน</h3>
              <form onSubmit={handleChangePassword} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div className="field">
                  <label>รหัสผ่านปัจจุบัน</label>
                  <input
                    type="password"
                    required
                    value={pwForm.currentPassword}
                    onChange={(e) => setPwForm((f) => ({ ...f, currentPassword: e.target.value }))}
                  />
                </div>
                <div className="field">
                  <label>รหัสผ่านใหม่ (อย่างน้อย 8 ตัวอักษร)</label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={pwForm.newPassword}
                    onChange={(e) => setPwForm((f) => ({ ...f, newPassword: e.target.value }))}
                  />
                </div>
                <div>
                  <button className="btn btn-primary btn-sm" type="submit" disabled={savingPw}>
                    {savingPw ? "กำลังบันทึก..." : "บันทึกรหัสผ่านใหม่"}
                  </button>
                </div>
              </form>
            </div>

            <div className="card">
              <div className="section-header">
                <h3>☁️ เช็กลิสต์ขึ้นออนไลน์ (Supabase + Cloud Run + Firebase)</h3>
              </div>
              <ol style={{ paddingLeft: 20, margin: "0 0 12px", fontSize: 13.5, color: "#334155", display: "flex", flexDirection: "column", gap: 8 }}>
                <li>
                  สร้างโปรเจกต์ฟรีบน <strong>Supabase (Singapore)</strong> แล้วรันไฟล์ <code>apps/api/db/schema.sql</code> ใน SQL Editor
                </li>
                <li>
                  คัดลอก <strong>Session Pooler URI</strong> (พอร์ต <code>5432</code>) ไปเก็บใน GCP Secret Manager (<code>MYCONDOS_DATABASE_URL</code>)
                </li>
                <li>
                  รันสคริปต์ <code>scripts/deploy-gcp.sh</code> ใน Google Cloud Shell เพื่อ Deploy API + ตั้ง Cloud Scheduler รายวัน
                </li>
                <li>
                  รัน <code>scripts/deploy-web.ps1</code> บนเครื่องนี้เพื่อ Build และ Deploy Web ขึ้น Firebase Hosting
                </li>
              </ol>
              <div className="code-block">{`# Deploy Web App ขึ้น Firebase Hosting (PowerShell)
cd D:\\06_Project\\04_MyCondo
.\\scripts\\deploy-web.ps1`}</div>
            </div>
          </div>
        )}
      </main>

      {/* Property Create / Edit Modal */}
      {editingProperty !== undefined && (
        <PropertyModal
          property={editingProperty}
          onClose={() => setEditingProperty(undefined)}
          onSaved={async (msg) => {
            await loadAllData();
            showToast(msg);
          }}
        />
      )}

      {/* Media Gallery Modal */}
      {galleryProperty && (
        <MediaGalleryModal
          property={galleryProperty}
          onClose={() => setGalleryPropertyId(null)}
          onChanged={() => {
            void loadAllData();
          }}
          onToast={showToast}
        />
      )}

      {/* Quick Create Listing Modal from Post Matrix */}
      {listingDraft && (
        <div className="modal-backdrop" onClick={() => setListingDraft(null)}>
          <div className="modal-panel" style={{ maxWidth: 500 }} onClick={(e) => e.stopPropagation()}>
            <div className="section-header">
              <h3>บันทึกการลงประกาศใหม่</h3>
              <button className="btn btn-sm" onClick={() => setListingDraft(null)}>
                ปิด
              </button>
            </div>
            {(() => {
              const ch = channels.find((c) => c.code === listingDraft.channelCode);
              const prop = properties.find((p) => p.id === listingDraft.propertyId);
              return (
                <form onSubmit={handleCreateListing} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  <div style={{ background: "#f8fafc", padding: 12, borderRadius: 10, fontSize: 13.5 }}>
                    <div>
                      ห้อง: <strong>{prop?.projectName}</strong>
                    </div>
                    <div>
                      ช่องทาง: <strong>{ch?.display_name}</strong>{" "}
                      {ch?.default_expiry_days ? `(หมดอายุอัตโนมัติ ${ch.default_expiry_days} วัน)` : ""} · รอบรีโพสต์{" "}
                      {ch?.recommended_repost_days} วัน
                    </div>
                    <div className="pill-row" style={{ marginTop: 10 }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => handleCopyPropertyCaption(listingDraft.propertyId, listingDraft.channelCode)}
                      >
                        📋 1. คัดลอกแคปชัน
                      </button>
                      {ch && (
                        <a href={ch.portal_url} target="_blank" rel="noreferrer" className="btn btn-sm">
                          🌐 2. เปิดเว็บ {ch.display_name} ↗
                        </a>
                      )}
                    </div>
                  </div>

                  <div className="field">
                    <label>ลิงก์ประกาศหลังโพสต์เสร็จ (วางทีหลังได้)</label>
                    <input
                      type="url"
                      value={listingDraft.externalUrl}
                      onChange={(e) => setListingDraft((d) => (d ? { ...d, externalUrl: e.target.value } : null))}
                      placeholder="https://..."
                    />
                  </div>

                  <div className="field">
                    <label>ยอดวิวเริ่มต้น</label>
                    <input
                      type="number"
                      min="0"
                      value={listingDraft.lastViewsCount}
                      onChange={(e) => setListingDraft((d) => (d ? { ...d, lastViewsCount: e.target.value } : null))}
                    />
                  </div>

                  <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                    <button type="button" className="btn" onClick={() => setListingDraft(null)}>
                      ยกเลิก
                    </button>
                    <button type="submit" className="btn btn-primary">
                      3. บันทึกโพสต์ & ตั้งรอบรีโพสต์
                    </button>
                  </div>
                </form>
              );
            })()}
          </div>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
