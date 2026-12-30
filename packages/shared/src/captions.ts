export interface CaptionSource {
  projectName: string;
  building?: string | null;
  floor?: string | null;
  unitNo?: string | null;
  sizeSqm: number;
  bedrooms: number;
  bathrooms: number;
  direction?: string | null;
  dealType: "SALE" | "RENT" | "BOTH";
  salePrice?: number | null;
  rentPrice?: number | null;
  transferFeeTerms?: string | null;
  amenities?: Record<string, boolean | undefined>;
}

const AMENITY_LABELS: Record<string, string> = {
  digitalLock: "Digital Door Lock",
  washingMachine: "เครื่องซักผ้า",
  aircon: "เครื่องปรับอากาศ",
  nearBtsMrt: "ใกล้ BTS/MRT",
  parking: "สิทธิ์จอดรถ",
  fullyFurnished: "เฟอร์นิเจอร์ครบ พร้อมอยู่",
  riverOrCityView: "วิวสวย โล่ง ไม่บล็อก",
  petFriendly: "เลี้ยงสัตว์ได้",
};

function formatPrice(val?: number | null): string {
  if (val == null || Number.isNaN(val)) return "-";
  return new Intl.NumberFormat("th-TH").format(val);
}

function dealLabel(dealType: CaptionSource["dealType"]): string {
  if (dealType === "SALE") return "ขายด่วน";
  if (dealType === "RENT") return "ให้เช่า";
  return "ขาย / เช่า";
}

function priceLines(src: CaptionSource): string[] {
  const lines: string[] = [];
  if ((src.dealType === "SALE" || src.dealType === "BOTH") && src.salePrice) {
    lines.push(`ราคาขาย: ${formatPrice(src.salePrice)} บาท`);
  }
  if ((src.dealType === "RENT" || src.dealType === "BOTH") && src.rentPrice) {
    lines.push(`ค่าเช่า: ${formatPrice(src.rentPrice)} บาท/เดือน`);
  }
  return lines;
}

export function generateCondoCaptions(src: CaptionSource): Record<string, string> {
  const header = `${dealLabel(src.dealType)} คอนโด ${src.projectName}`;
  const locParts = [
    src.building ? `อาคาร ${src.building}` : null,
    src.floor ? `ชั้น ${src.floor}` : null,
    src.direction ? `ทิศ ${src.direction}` : null,
  ].filter(Boolean);
  const specs = `${src.sizeSqm} ตร.ม. | ${src.bedrooms} ห้องนอน ${src.bathrooms} ห้องน้ำ`;
  const prices = priceLines(src);
  const activeAmenities = Object.entries(src.amenities ?? {})
    .filter(([, enabled]) => Boolean(enabled))
    .map(([key]) => AMENITY_LABELS[key] ?? key);

  const portalTh = [
    `✨ ${header} (${specs})`,
    locParts.length ? `📍 ${locParts.join(" · ")}` : null,
    ...prices.map((p) => `💰 ${p}`),
    src.transferFeeTerms ? `📄 เงื่อนไข: ${src.transferFeeTerms}` : null,
    activeAmenities.length ? `\nจุดเด่นและสิ่งอำนวยความสะดวก:\n- ${activeAmenities.join("\n- ")}` : null,
    "\nสนใจนัดชมห้องจริง / ขอรูปเพิ่มเติม ทักแชทหรือโทรสอบถามได้เลยครับ (เจ้าของห้องปล่อยเอง)",
  ]
    .filter(Boolean)
    .join("\n");

  const fbMarketplace = [
    `${header} | ${src.sizeSqm} ตร.ม. ${src.bedrooms} นอน ${src.bathrooms} น้ำ`,
    locParts.length ? locParts.join(" / ") : null,
    ...prices,
    activeAmenities.length ? `จุดเด่น: ${activeAmenities.join(", ")}` : null,
    src.transferFeeTerms ? `เงื่อนไข: ${src.transferFeeTerms}` : null,
    "พร้อมเข้าอยู่ นัดดูห้องได้ ทักแชทสอบถามเพิ่มเติมได้เลยครับ",
  ]
    .filter(Boolean)
    .join("\n");

  const fbGroup = [
    `🔥 [${dealLabel(src.dealType)}] ${src.projectName} ห้องสวยพร้อมอยู่!`,
    `📐 ขนาด ${src.sizeSqm} ตร.ม. (${src.bedrooms} นอน ${src.bathrooms} น้ำ)${locParts.length ? ` · ${locParts.join(" ")}` : ""}`,
    ...prices.map((p) => `🏷️ ${p}`),
    activeAmenities.length ? `✅ ${activeAmenities.join(" | ")}` : null,
    `📲 สนใจทักอินบ็อกซ์ได้เลยครับ #คอนโด${src.projectName.replace(/\s+/g, "")} #ขายคอนโด #เช่าคอนโด`,
  ]
    .filter(Boolean)
    .join("\n");

  const agentBrief = [
    `[Co-Agent Brief] ${src.projectName}`,
    `Unit: ${src.unitNo || "-"} | ${locParts.join(" | ") || "-"}`,
    `Spec: ${src.sizeSqm} sqm, ${src.bedrooms}BR/${src.bathrooms}BA`,
    `Deal: ${src.dealType} | ${prices.join(" | ") || "-"}`,
    src.transferFeeTerms ? `Terms: ${src.transferFeeTerms}` : null,
    activeAmenities.length ? `Highlights: ${activeAmenities.join(", ")}` : null,
    "Photos without watermark available upon request. Welcome Co-Agent.",
  ]
    .filter(Boolean)
    .join("\n");

  return {
    portal_th: portalTh,
    fb_marketplace: fbMarketplace,
    fb_group: fbGroup,
    agent_brief: agentBrief,
  };
}
