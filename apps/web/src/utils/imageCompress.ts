export interface CompressedImage {
  filename: string;
  contentType: "image/jpeg" | "image/png" | "image/webp";
  dataBase64: string;
  sizeKb: number;
}

const MAX_DIMENSION = 1600;
const JPEG_QUALITY = 0.82;

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("ไม่สามารถอ่านไฟล์รูปภาพได้"));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("ไฟล์นี้ไม่ใช่รูปภาพที่รองรับ"));
    img.src = src;
  });
}

/**
 * Resizes and compresses a browser image File to <= 1600px JPEG (~200-350 KB)
 * so uploads stay fast and fit comfortably inside Supabase Storage Free (1 GB).
 */
export async function compressImageFile(file: File): Promise<CompressedImage> {
  const dataUrl = await readAsDataUrl(file);
  const img = await loadImage(dataUrl);

  let width = img.naturalWidth || img.width;
  let height = img.naturalHeight || img.height;

  if (width > MAX_DIMENSION || height > MAX_DIMENSION) {
    if (width >= height) {
      height = Math.round((height * MAX_DIMENSION) / width);
      width = MAX_DIMENSION;
    } else {
      width = Math.round((width * MAX_DIMENSION) / height);
      height = MAX_DIMENSION;
    }
  }

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas not supported");
  }
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  const outputDataUrl = canvas.toDataURL("image/jpeg", JPEG_QUALITY);
  const base64 = outputDataUrl.replace(/^data:image\/jpeg;base64,/, "");
  const sizeKb = Math.round((base64.length * 3) / 4 / 1024);

  const safeBaseName = file.name.replace(/\.[^.]+$/, "") || "photo";
  return {
    filename: `${safeBaseName}.jpg`,
    contentType: "image/jpeg",
    dataBase64: base64,
    sizeKb,
  };
}
