import { useCallback, useEffect, useState, type ChangeEvent, type DragEvent, type FormEvent } from "react";
import { api, resolveFullMediaUrl, type MediaItem, type PropertyItem } from "../api";
import { compressImageFile } from "../utils/imageCompress";

interface MediaGalleryModalProps {
  property: PropertyItem;
  onClose: () => void;
  onChanged: () => void;
  onToast: (msg: string) => void;
}

const ROOM_ZONES = [
  { value: "cover", label: "รูปปก / ภาพรวม" },
  { value: "living", label: "ห้องนั่งเล่น" },
  { value: "bedroom", label: "ห้องนอน" },
  { value: "kitchen", label: "ห้องครัว" },
  { value: "bathroom", label: "ห้องน้ำ" },
  { value: "view", label: "วิว / ระเบียง" },
  { value: "facilities", label: "ส่วนกลาง / สระ / ฟิตเนส" },
  { value: "floorplan", label: "แปลนห้อง" },
  { value: "other", label: "อื่นๆ" },
];

export function MediaGalleryModal({
  property,
  onClose,
  onChanged,
  onToast,
}: MediaGalleryModalProps) {
  const [media, setMedia] = useState<MediaItem[]>([]);
  const [storageMode, setStorageMode] = useState<"supabase" | "local">("local");
  const [loading, setLoading] = useState(true);

  const [driveUrl, setDriveUrl] = useState(property.driveFolderUrl ?? "");
  const [savingDrive, setSavingDrive] = useState(false);

  const [uploadZone, setUploadZone] = useState("living");
  const [uploadWatermark, setUploadWatermark] = useState(false);
  const [uploadingText, setUploadingText] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadMedia = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listMedia(property.id);
      setMedia(res.media);
      setStorageMode(res.storage.mode);
    } catch (err) {
      setError(err instanceof Error ? err.message : "โหลดคลังรูปไม่สำเร็จ");
    } finally {
      setLoading(false);
    }
  }, [property.id]);

  useEffect(() => {
    void loadMedia();
  }, [loadMedia]);

  async function handleSaveDrive(e: FormEvent) {
    e.preventDefault();
    setSavingDrive(true);
    setError(null);
    try {
      await api.updateProperty(property.id, { driveFolderUrl: driveUrl.trim() || null });
      onChanged();
      onToast("บันทึกลิงก์โฟลเดอร์ Google Drive เรียบร้อย");
    } catch (err) {
      setError(err instanceof Error ? err.message : "บันทึกลิงก์ไม่สำเร็จ (กรุณาใส่ URL ที่ขึ้นต้นด้วย https://)");
    } finally {
      setSavingDrive(false);
    }
  }

  async function handleCopyDriveLink() {
    if (!driveUrl.trim()) return;
    await navigator.clipboard.writeText(driveUrl.trim());
    onToast("คัดลอกลิงก์ Google Drive แล้ว พร้อมส่งให้ Co-Agent!");
  }

  async function processFiles(files: FileList | File[]) {
    const arr = Array.from(files).filter((f) => f.type.startsWith("image/"));
    if (arr.length === 0) {
      setError("กรุณาเลือกไฟล์รูปภาพ (JPG, PNG, WebP)");
      return;
    }
    setError(null);

    let successCount = 0;
    for (let i = 0; i < arr.length; i++) {
      setUploadingText(`กำลังย่อและอัปโหลดรูปที่ ${i + 1}/${arr.length}...`);
      try {
        const compressed = await compressImageFile(arr[i]);
        await api.uploadMedia(property.id, {
          filename: compressed.filename,
          contentType: compressed.contentType,
          dataBase64: compressed.dataBase64,
          roomZone: uploadZone,
          hasWatermark: uploadWatermark,
        });
        successCount++;
      } catch (err) {
        setError(err instanceof Error ? err.message : "อัปโหลดบางรูปไม่สำเร็จ");
      }
    }

    setUploadingText(null);
    if (successCount > 0) {
      await loadMedia();
      onChanged();
      onToast(`อัปโหลดรูปเรียบร้อย ${successCount} รูป`);
    }
  }

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    if (e.target.files && e.target.files.length > 0) {
      void processFiles(e.target.files);
      e.target.value = "";
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void processFiles(e.dataTransfer.files);
    }
  }

  async function handleSetCover(item: MediaItem) {
    try {
      await api.updateMedia(property.id, item.id, { isCover: true });
      await loadMedia();
      onChanged();
      onToast("ตั้งเป็นรูปปกเรียบร้อย");
    } catch (err) {
      setError(err instanceof Error ? err.message : "ตั้งรูปปกไม่สำเร็จ");
    }
  }

  async function handleUpdateZone(item: MediaItem, roomZone: string) {
    try {
      await api.updateMedia(property.id, item.id, { roomZone });
      setMedia((prev) => prev.map((m) => (m.id === item.id ? { ...m, roomZone } : m)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "อัปเดตโซนห้องไม่สำเร็จ");
    }
  }

  async function handleToggleWatermark(item: MediaItem) {
    try {
      const nextVal = !item.hasWatermark;
      await api.updateMedia(property.id, item.id, { hasWatermark: nextVal });
      setMedia((prev) => prev.map((m) => (m.id === item.id ? { ...m, hasWatermark: nextVal } : m)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "อัปเดตไม่สำเร็จ");
    }
  }

  async function handleMove(index: number, direction: -1 | 1) {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= media.length) return;
    const nextList = [...media];
    const [moved] = nextList.splice(index, 1);
    nextList.splice(targetIdx, 0, moved);
    setMedia(nextList);

    try {
      const res = await api.reorderMedia(
        property.id,
        nextList.map((m) => m.id)
      );
      setMedia(res.media);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "สลับลำดับรูปไม่สำเร็จ");
      await loadMedia();
    }
  }

  async function handleDelete(item: MediaItem) {
    if (!confirm("ยืนยันลบรูปนี้?")) return;
    try {
      await api.deleteMedia(property.id, item.id);
      await loadMedia();
      onChanged();
      onToast("ลบรูปเรียบร้อย");
    } catch (err) {
      setError(err instanceof Error ? err.message : "ลบรูปไม่สำเร็จ");
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" style={{ maxWidth: 920 }} onClick={(e) => e.stopPropagation()}>
        <div className="section-header">
          <div>
            <h2>📷 คลังรูปภาพ: {property.projectName}</h2>
            <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
              เก็บไฟล์บน:{" "}
              <span className={`badge ${storageMode === "supabase" ? "badge-green" : "badge-blue"}`}>
                {storageMode === "supabase" ? "Supabase Storage (Cloud)" : "Local Storage (Dev)"}
              </span>{" "}
              · ทั้งหมด {media.length}/30 รูป (ย่อขนาดอัตโนมัติให้โหลดไว)
            </div>
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            ปิด
          </button>
        </div>

        {/* Google Drive Folder Section */}
        <form
          onSubmit={handleSaveDrive}
          style={{
            background: "#f8fafc",
            border: "1px solid #e2e8f0",
            borderRadius: 10,
            padding: 12,
            marginBottom: 16,
          }}
        >
          <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 6, color: "#334155" }}>
            📁 ลิงก์โฟลเดอร์ Google Drive (เก็บไฟล์ต้นฉบับ / คลิปวิดีโอ / ส่ง Co-Agent)
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input
              type="url"
              value={driveUrl}
              onChange={(e) => setDriveUrl(e.target.value)}
              placeholder="https://drive.google.com/drive/folders/..."
              style={{
                flex: 1,
                minWidth: 240,
                padding: "7px 10px",
                borderRadius: 8,
                border: "1px solid #cbd5e1",
                fontSize: 13.5,
              }}
            />
            <button type="submit" className="btn btn-sm btn-primary" disabled={savingDrive}>
              {savingDrive ? "กำลังบันทึก..." : "บันทึกลิงก์"}
            </button>
            {driveUrl.trim() && (
              <>
                <a href={driveUrl.trim()} target="_blank" rel="noreferrer" className="btn btn-sm">
                  เปิด Drive ↗
                </a>
                <button type="button" className="btn btn-sm" onClick={handleCopyDriveLink}>
                  ก๊อปลิงก์ส่งเอเจนต์
                </button>
              </>
            )}
          </div>
        </form>

        {/* Upload Dropzone */}
        <div
          className={`dropzone ${dragOver ? "drag-over" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <label style={{ fontSize: 12.5, fontWeight: 600, color: "#475569" }}>
                โซนรูปที่จะอัปโหลด:
                <select
                  value={uploadZone}
                  onChange={(e) => setUploadZone(e.target.value)}
                  style={{ marginLeft: 6, padding: "5px 8px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                >
                  {ROOM_ZONES.map((z) => (
                    <option key={z.value} value={z.value}>
                      {z.label}
                    </option>
                  ))}
                </select>
              </label>

              <label style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12.5, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={uploadWatermark}
                  onChange={(e) => setUploadWatermark(e.target.checked)}
                />
                รูปมีลายน้ำ
              </label>
            </div>

            <label className="btn btn-primary" style={{ cursor: "pointer" }}>
              {uploadingText ? uploadingText : "+ เลือกรูปจากเครื่อง (เลือกหลายรูปได้)"}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                disabled={Boolean(uploadingText)}
                onChange={handleFileChange}
                style={{ display: "none" }}
              />
            </label>
          </div>
          <div style={{ fontSize: 12, color: "#64748b", marginTop: 8 }}>
            ลากรูปมาวางในกรอบนี้ได้เลย · รองรับ JPG, PNG, WebP (ระบบย่ออัตโนมัติเหลือ ~250 KB/รูป)
          </div>
        </div>

        {error && (
          <div style={{ color: "#dc2626", fontSize: 13, background: "#fef2f2", padding: "8px 10px", borderRadius: 8, marginTop: 12 }}>
            {error}
          </div>
        )}

        {/* Gallery Grid */}
        <div style={{ marginTop: 16 }}>
          {loading ? (
            <div className="empty-state">กำลังโหลดคลังรูป...</div>
          ) : media.length === 0 ? (
            <div className="empty-state">
              ยังไม่มีรูปในคลังของห้องนี้ — กดปุ่มด้านบนเพื่ออัปโหลดรูปสวยๆ 10–15 รูปได้เลยครับ
            </div>
          ) : (
            <div className="media-grid">
              {media.map((item, idx) => {
                const fullUrl = resolveFullMediaUrl(item.url);
                return (
                  <div className={`media-card ${item.isCover ? "is-cover" : ""}`} key={item.id}>
                    <a href={fullUrl} target="_blank" rel="noreferrer" className="media-img-wrap">
                      <img src={fullUrl} alt={item.roomZone} loading="lazy" />
                      {item.isCover && <span className="cover-pill">⭐ รูปปก</span>}
                      <span className="order-pill">#{idx + 1}</span>
                    </a>

                    <div className="media-meta">
                      <select
                        value={item.roomZone}
                        onChange={(e) => handleUpdateZone(item, e.target.value)}
                        style={{ width: "100%", padding: "4px 6px", fontSize: 12, borderRadius: 6, border: "1px solid #cbd5e1" }}
                      >
                        {ROOM_ZONES.map((z) => (
                          <option key={z.value} value={z.value}>
                            {z.label}
                          </option>
                        ))}
                      </select>

                      <div className="pill-row" style={{ marginTop: 6, justifyContent: "space-between", alignItems: "center" }}>
                        <label style={{ fontSize: 11.5, color: "#475569", display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
                          <input
                            type="checkbox"
                            checked={item.hasWatermark}
                            onChange={() => handleToggleWatermark(item)}
                          />
                          ลายน้ำ
                        </label>
                        <div className="pill-row" style={{ gap: 4 }}>
                          <button
                            type="button"
                            className="btn btn-sm"
                            style={{ padding: "2px 6px" }}
                            disabled={idx === 0}
                            onClick={() => handleMove(idx, -1)}
                            title="เลื่อนไปทางซ้าย"
                          >
                            ◀
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            style={{ padding: "2px 6px" }}
                            disabled={idx === media.length - 1}
                            onClick={() => handleMove(idx, 1)}
                            title="เลื่อนไปทางขวา"
                          >
                            ▶
                          </button>
                        </div>
                      </div>

                      <div className="pill-row" style={{ marginTop: 8 }}>
                        {!item.isCover && (
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            style={{ flex: 1, fontSize: 11.5, padding: "4px 6px" }}
                            onClick={() => handleSetCover(item)}
                          >
                            ⭐ ตั้งรูปปก
                          </button>
                        )}
                        <a
                          href={fullUrl}
                          download={`condo-${idx + 1}.jpg`}
                          target="_blank"
                          rel="noreferrer"
                          className="btn btn-sm"
                          style={{ fontSize: 11.5, padding: "4px 6px" }}
                        >
                          โหลด
                        </a>
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          style={{ fontSize: 11.5, padding: "4px 6px" }}
                          onClick={() => handleDelete(item)}
                        >
                          ลบ
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
