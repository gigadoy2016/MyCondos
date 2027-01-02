import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const MAX_FILE_BYTES = 4 * 1024 * 1024; // 4 MB after client-side compression
const LOCAL_UPLOADS_ROOT = path.resolve(process.cwd(), "uploads");

function getSupabaseConfig() {
  const url = process.env.SUPABASE_URL?.trim().replace(/\/+$/, "");
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const bucket = process.env.SUPABASE_STORAGE_BUCKET?.trim() || "property-media";
  if (url && serviceKey) {
    return { url, serviceKey, bucket };
  }
  return null;
}

export function getStorageMode(): { mode: "supabase" | "local"; bucket?: string } {
  const cfg = getSupabaseConfig();
  return cfg ? { mode: "supabase", bucket: cfg.bucket } : { mode: "local" };
}

function extensionForContentType(contentType: string): string {
  if (contentType === "image/webp") return "webp";
  if (contentType === "image/png") return "png";
  return "jpg";
}

function verifyImageMagicBytes(buf: Buffer, contentType: string): boolean {
  if (buf.length < 12) return false;
  if (contentType === "image/jpeg") {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (contentType === "image/png") {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (contentType === "image/webp") {
    return (
      buf.subarray(0, 4).toString("ascii") === "RIFF" &&
      buf.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }
  return false;
}

function buildSupabaseAuthHeaders(serviceKey: string): Record<string, string> {
  // Modern Supabase secret keys (sb_secret_...) are NOT JWTs:
  // send ONLY `apikey` so Supabase API Gateway exchanges it for an internal service_role JWT.
  // Legacy service_role JWTs (3 dot-separated segments starting with eyJ) require Authorization: Bearer.
  const isLegacyJwt = serviceKey.split(".").length === 3 && !serviceKey.startsWith("sb_");
  if (isLegacyJwt) {
    return {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
    };
  }
  return {
    apikey: serviceKey,
  };
}

let bucketChecked = false;

async function ensureSupabaseBucket(cfg: { url: string; serviceKey: string; bucket: string }): Promise<void> {
  if (bucketChecked) return;
  try {
    const res = await fetch(`${cfg.url}/storage/v1/bucket`, {
      method: "POST",
      headers: {
        ...buildSupabaseAuthHeaders(cfg.serviceKey),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        id: cfg.bucket,
        name: cfg.bucket,
        public: true,
        file_size_limit: MAX_FILE_BYTES,
        allowed_mime_types: ["image/jpeg", "image/png", "image/webp"],
      }),
    });
    if (res.ok || res.status === 409) {
      bucketChecked = true;
      return;
    }
    const errText = await res.text().catch(() => "");
    if (errText.toLowerCase().includes("already exists") || errText.includes("Duplicate")) {
      bucketChecked = true;
      return;
    }
    console.warn(`[storage] Bucket ensure HTTP ${res.status}: ${errText.slice(0, 200)}`);
  } catch (err) {
    console.warn("[storage] Bucket ensure warning:", err instanceof Error ? err.message : err);
  }
}

export async function uploadImageObject(params: {
  tenantId: string;
  propertyId: string;
  contentType: "image/jpeg" | "image/png" | "image/webp";
  dataBase64: string;
}): Promise<{ objectKey: string; publicUrl: string }> {
  const cleanedBase64 = params.dataBase64.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "");
  const buffer = Buffer.from(cleanedBase64, "base64");

  if (buffer.length === 0 || buffer.length > MAX_FILE_BYTES) {
    throw new Error("ขนาดไฟล์รูปต้องไม่เกิน 4 MB");
  }
  if (!verifyImageMagicBytes(buffer, params.contentType)) {
    throw new Error("ไฟล์รูปภาพไม่ถูกต้อง (รองรับเฉพาะ JPG, PNG, WebP)");
  }

  const ext = extensionForContentType(params.contentType);
  const fileName = `${crypto.randomUUID()}.${ext}`;
  const relPath = `${params.tenantId}/${params.propertyId}/${fileName}`;

  const sb = getSupabaseConfig();
  if (sb) {
    await ensureSupabaseBucket(sb);
    const uploadRes = await fetch(`${sb.url}/storage/v1/object/${sb.bucket}/${relPath}`, {
      method: "POST",
      headers: {
        ...buildSupabaseAuthHeaders(sb.serviceKey),
        "Content-Type": params.contentType,
        "x-upsert": "true",
      },
      body: buffer,
    });

    if (!uploadRes.ok) {
      const errText = await uploadRes.text().catch(() => "");
      throw new Error(`Supabase Storage upload failed (${uploadRes.status}): ${errText.slice(0, 200)}`);
    }

    const objectKey = `sb:${sb.bucket}/${relPath}`;
    return {
      objectKey,
      publicUrl: resolveMediaUrl(objectKey),
    };
  }

  // Local disk fallback for local development
  const targetPath = path.resolve(LOCAL_UPLOADS_ROOT, relPath);
  if (!targetPath.startsWith(LOCAL_UPLOADS_ROOT + path.sep)) {
    throw new Error("Invalid upload path");
  }
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  await fs.writeFile(targetPath, buffer);

  const objectKey = `local:${relPath}`;
  return {
    objectKey,
    publicUrl: resolveMediaUrl(objectKey),
  };
}

export function resolveMediaUrl(objectKey: string | null | undefined): string {
  if (!objectKey) return "";
  if (objectKey.startsWith("https://") || objectKey.startsWith("http://")) {
    return objectKey;
  }
  if (objectKey.startsWith("sb:")) {
    const sb = getSupabaseConfig();
    const rest = objectKey.slice(3); // "<bucket>/<tenantId>/<propertyId>/<file>"
    if (sb) {
      return `${sb.url}/storage/v1/object/public/${rest}`;
    }
    return `/api/v1/media/unconfigured/${rest}`;
  }
  if (objectKey.startsWith("local:")) {
    return `/api/v1/media/files/${objectKey.slice(6)}`;
  }
  return objectKey;
}

export async function deleteImageObject(objectKey: string): Promise<void> {
  if (objectKey.startsWith("sb:")) {
    const sb = getSupabaseConfig();
    if (!sb) return;
    const rest = objectKey.slice(3);
    const slashIdx = rest.indexOf("/");
    if (slashIdx === -1) return;
    const bucket = rest.slice(0, slashIdx);
    const relPath = rest.slice(slashIdx + 1);
    await fetch(`${sb.url}/storage/v1/object/${bucket}/${relPath}`, {
      method: "DELETE",
      headers: buildSupabaseAuthHeaders(sb.serviceKey),
    }).catch(() => undefined);
    return;
  }

  if (objectKey.startsWith("local:")) {
    const relPath = objectKey.slice(6);
    const targetPath = path.resolve(LOCAL_UPLOADS_ROOT, relPath);
    if (!targetPath.startsWith(LOCAL_UPLOADS_ROOT + path.sep)) return;
    await fs.unlink(targetPath).catch(() => undefined);
  }
}

export async function readLocalUploadFile(
  tenantId: string,
  propertyId: string,
  filename: string
): Promise<{ buffer: Buffer; contentType: string } | null> {
  const safeFile = path.basename(filename);
  if (!/^[a-f0-9-]+\.(jpg|png|webp)$/i.test(safeFile)) {
    return null;
  }
  const targetPath = path.resolve(LOCAL_UPLOADS_ROOT, tenantId, propertyId, safeFile);
  if (!targetPath.startsWith(LOCAL_UPLOADS_ROOT + path.sep)) {
    return null;
  }
  try {
    const buffer = await fs.readFile(targetPath);
    const ext = path.extname(safeFile).toLowerCase();
    const contentType =
      ext === ".webp" ? "image/webp" : ext === ".png" ? "image/png" : "image/jpeg";
    return { buffer, contentType };
  } catch {
    return null;
  }
}
