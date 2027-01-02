import { useState, type FormEvent } from "react";
import { api, type PropertyItem } from "../api";

interface PropertyModalProps {
  property: PropertyItem | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}

const AMENITY_OPTIONS = [
  { key: "digitalLock", label: "Digital Door Lock" },
  { key: "washingMachine", label: "เครื่องซักผ้า" },
  { key: "aircon", label: "เครื่องปรับอากาศ" },
  { key: "nearBtsMrt", label: "ใกล้ BTS / MRT" },
  { key: "parking", label: "สิทธิ์จอดรถ" },
  { key: "fullyFurnished", label: "เฟอร์นิเจอร์ครบ พร้อมอยู่" },
  { key: "riverOrCityView", label: "วิวเมือง/แม่น้ำโล่ง" },
  { key: "petFriendly", label: "เลี้ยงสัตว์ได้" },
];

const CAPTION_TABS = [
  { key: "portal_th", label: "เว็บอสังหาฯ (ไทย)" },
  { key: "fb_marketplace", label: "FB Marketplace" },
  { key: "fb_group", label: "กลุ่ม Facebook" },
  { key: "agent_brief", label: "Co-Agent Brief" },
];

export function PropertyModal({ property, onClose, onSaved }: PropertyModalProps) {
  const [projectName, setProjectName] = useState(property?.projectName ?? "");
  const [building, setBuilding] = useState(property?.building ?? "");
  const [floor, setFloor] = useState(property?.floor ?? "");
  const [unitNo, setUnitNo] = useState(property?.unitNo ?? "");
  const [sizeSqm, setSizeSqm] = useState(property ? String(property.sizeSqm) : "35");
  const [bedrooms, setBedrooms] = useState(property ? String(property.bedrooms) : "1");
  const [bathrooms, setBathrooms] = useState(property ? String(property.bathrooms) : "1");
  const [direction, setDirection] = useState(property?.direction ?? "");
  const [dealType, setDealType] = useState<"SALE" | "RENT" | "BOTH">(property?.dealType ?? "BOTH");
  const [salePrice, setSalePrice] = useState(property?.salePrice ? String(property.salePrice) : "");
  const [rentPrice, setRentPrice] = useState(property?.rentPrice ? String(property.rentPrice) : "");
  const [transferFeeTerms, setTransferFeeTerms] = useState(property?.transferFeeTerms ?? "");
  const [driveFolderUrl, setDriveFolderUrl] = useState(property?.driveFolderUrl ?? "");
  const [status, setStatus] = useState<PropertyItem["status"]>(property?.status ?? "ACTIVE");
  const [amenities, setAmenities] = useState<Record<string, boolean>>(property?.amenities ?? {});
  const [captions, setCaptions] = useState<Record<string, string>>(property?.captions ?? {});
  const [activeCaptionTab, setActiveCaptionTab] = useState("portal_th");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  function toggleAmenity(key: string) {
    setAmenities((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  async function copyCaption(key: string) {
    const text = captions[key];
    if (!text) return;
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        projectName: projectName.trim(),
        building: building.trim() || undefined,
        floor: floor.trim() || undefined,
        unitNo: unitNo.trim() || undefined,
        sizeSqm: Number(sizeSqm),
        bedrooms: Number(bedrooms),
        bathrooms: Number(bathrooms),
        direction: direction.trim() || undefined,
        dealType,
        salePrice: salePrice ? Number(salePrice) : undefined,
        rentPrice: rentPrice ? Number(rentPrice) : undefined,
        transferFeeTerms: transferFeeTerms.trim() || undefined,
        driveFolderUrl: driveFolderUrl.trim() || (property ? null : undefined),
        status,
        amenities,
      };
      if (Object.values(captions).some((v) => v.trim().length > 0)) {
        payload.captions = captions;
      }

      if (property) {
        await api.updateProperty(property.id, payload);
        onSaved("บันทึกการแก้ไขห้องคอนโดแล้ว");
      } else {
        await api.createProperty(payload);
        onSaved("เพิ่มห้องคอนโดใหม่ + สร้างแคปชัน 4 เวอร์ชันเรียบร้อย");
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "บันทึกไม่สำเร็จ");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="section-header">
          <h2>{property ? `แก้ไขห้อง: ${property.projectName}` : "เพิ่มห้องคอนโดใหม่ (Property Vault)"}</h2>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            ปิด
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div className="form-grid">
            <div className="field" style={{ gridColumn: "1 / -1" }}>
              <label>ชื่อโครงการ *</label>
              <input
                required
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                placeholder="เช่น Life Asoke Hype, Rhythm Ekkamai"
              />
            </div>

            <div className="field">
              <label>อาคาร / ตึก</label>
              <input value={building} onChange={(e) => setBuilding(e.target.value)} placeholder="A" />
            </div>
            <div className="field">
              <label>ชั้น</label>
              <input value={floor} onChange={(e) => setFloor(e.target.value)} placeholder="24" />
            </div>
            <div className="field">
              <label>เลขห้อง</label>
              <input value={unitNo} onChange={(e) => setUnitNo(e.target.value)} placeholder="2408" />
            </div>
            <div className="field">
              <label>ขนาด (ตร.ม.) *</label>
              <input
                type="number"
                step="0.1"
                required
                value={sizeSqm}
                onChange={(e) => setSizeSqm(e.target.value)}
              />
            </div>
            <div className="field">
              <label>ห้องนอน</label>
              <input type="number" min="0" value={bedrooms} onChange={(e) => setBedrooms(e.target.value)} />
            </div>
            <div className="field">
              <label>ห้องน้ำ</label>
              <input type="number" min="1" value={bathrooms} onChange={(e) => setBathrooms(e.target.value)} />
            </div>
            <div className="field">
              <label>ทิศ / วิว</label>
              <input value={direction} onChange={(e) => setDirection(e.target.value)} placeholder="เหนือ (วิวเมือง)" />
            </div>
            <div className="field">
              <label>ประเภทการปล่อย</label>
              <select value={dealType} onChange={(e) => setDealType(e.target.value as "SALE" | "RENT" | "BOTH")}>
                <option value="SALE">ขาย (SALE)</option>
                <option value="RENT">เช่า (RENT)</option>
                <option value="BOTH">ขายและเช่า (BOTH)</option>
              </select>
            </div>
            <div className="field">
              <label>ราคาขาย (บาท)</label>
              <input
                type="number"
                value={salePrice}
                onChange={(e) => setSalePrice(e.target.value)}
                placeholder="4500000"
              />
            </div>
            <div className="field">
              <label>ค่าเช่า (บาท/เดือน)</label>
              <input
                type="number"
                value={rentPrice}
                onChange={(e) => setRentPrice(e.target.value)}
                placeholder="19000"
              />
            </div>
            <div className="field">
              <label>สถานะห้อง</label>
              <select value={status} onChange={(e) => setStatus(e.target.value as PropertyItem["status"])}>
                <option value="ACTIVE">กำลังทำตลาด (ACTIVE)</option>
                <option value="DRAFT">ร่าง (DRAFT)</option>
                <option value="SOLD">ขายแล้ว (SOLD)</option>
                <option value="RENTED">ปล่อยเช่าแล้ว (RENTED)</option>
                <option value="ARCHIVED">เก็บถาวร (ARCHIVED)</option>
              </select>
            </div>
            <div className="field" style={{ gridColumn: "1 / -1" }}>
              <label>เงื่อนไขค่าโอน / สัญญาเช่า</label>
              <input
                value={transferFeeTerms}
                onChange={(e) => setTransferFeeTerms(e.target.value)}
                placeholder="ค่าโอน 50/50 · สัญญาเช่าขั้นต่ำ 1 ปี มัดจำ 2 เดือน"
              />
            </div>
            <div className="field" style={{ gridColumn: "1 / -1" }}>
              <label>ลิงก์โฟลเดอร์ Google Drive (ต้นฉบับ / วิดีโอ / ส่ง Co-Agent)</label>
              <input
                type="url"
                value={driveFolderUrl}
                onChange={(e) => setDriveFolderUrl(e.target.value)}
                placeholder="https://drive.google.com/drive/folders/..."
              />
            </div>
          </div>

          <div>
            <div style={{ fontSize: 12, fontWeight: 600, color: "#64748b", marginBottom: 6 }}>
              จุดเด่น & สิ่งอำนวยความสะดวก
            </div>
            <div className="pill-row">
              {AMENITY_OPTIONS.map((opt) => (
                <label
                  key={opt.key}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    fontSize: 13,
                    padding: "5px 10px",
                    border: "1px solid #e2e8f0",
                    borderRadius: 8,
                    background: amenities[opt.key] ? "#eff6ff" : "#fff",
                    cursor: "pointer",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={Boolean(amenities[opt.key])}
                    onChange={() => toggleAmenity(opt.key)}
                  />
                  {opt.label}
                </label>
              ))}
            </div>
          </div>

          {property && (
            <div style={{ borderTop: "1px solid #e2e8f0", paddingTop: 14 }}>
              <div className="section-header" style={{ marginBottom: 8 }}>
                <h3>แคปชันหลายแพลตฟอร์ม (1-Click Copy)</h3>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => copyCaption(activeCaptionTab)}
                >
                  {copiedKey === activeCaptionTab ? "คัดลอกแล้ว!" : "คัดลอกแคปชันนี้"}
                </button>
              </div>
              <div className="pill-row" style={{ marginBottom: 8 }}>
                {CAPTION_TABS.map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    className={`btn btn-sm ${activeCaptionTab === t.key ? "btn-primary" : ""}`}
                    onClick={() => setActiveCaptionTab(t.key)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <div className="field">
                <textarea
                  value={captions[activeCaptionTab] ?? ""}
                  onChange={(e) =>
                    setCaptions((prev) => ({ ...prev, [activeCaptionTab]: e.target.value }))
                  }
                  style={{ minHeight: 130 }}
                />
              </div>
            </div>
          )}

          {!property && (
            <div style={{ fontSize: 12.5, color: "#475569", background: "#f1f5f9", padding: "10px 12px", borderRadius: 8 }}>
              ระบบจะสร้างแคปชันให้ครบ 4 เวอร์ชันอัตโนมัติ (เว็บอสังหาฯ, FB Marketplace, กลุ่ม Facebook, และ Co-Agent Brief) ทันทีเมื่อบันทึกครับ
            </div>
          )}

          {error && (
            <div style={{ color: "#dc2626", fontSize: 13, background: "#fef2f2", padding: "8px 10px", borderRadius: 8 }}>
              {error}
            </div>
          )}

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
            <button type="button" className="btn" onClick={onClose}>
              ยกเลิก
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? "กำลังบันทึก..." : property ? "บันทึกการแก้ไข" : "บันทึกห้องใหม่"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
