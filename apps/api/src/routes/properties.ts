import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  CreatePropertySchema,
  UpdatePropertySchema,
  generateCondoCaptions,
} from "@mycondos/shared";
import { withTenant } from "../db.js";
import { requireAuth } from "../auth.js";
import { resolveMediaUrl } from "../services/storage.js";

const IdParamSchema = z.object({ id: z.string().uuid() });

interface PropertyRow {
  id: string;
  tenant_id: string;
  project_name: string;
  building: string | null;
  floor: string | null;
  unit_no: string | null;
  size_sqm: string;
  bedrooms: number;
  bathrooms: number;
  direction: string | null;
  deal_type: "SALE" | "RENT" | "BOTH";
  sale_price: string | null;
  rent_price: string | null;
  transfer_fee_terms: string | null;
  drive_folder_url: string | null;
  status: string;
  amenities_json: Record<string, boolean>;
  captions_json: Record<string, string>;
  created_at: string;
  updated_at: string;
  active_listings_count?: string;
  total_listings_count?: string;
  total_views?: string;
  leads_count?: string;
  media_count?: string;
  cover_object_key?: string | null;
}

function mapProperty(row: PropertyRow) {
  return {
    id: row.id,
    projectName: row.project_name,
    building: row.building,
    floor: row.floor,
    unitNo: row.unit_no,
    sizeSqm: Number(row.size_sqm),
    bedrooms: row.bedrooms,
    bathrooms: row.bathrooms,
    direction: row.direction,
    dealType: row.deal_type,
    salePrice: row.sale_price != null ? Number(row.sale_price) : null,
    rentPrice: row.rent_price != null ? Number(row.rent_price) : null,
    transferFeeTerms: row.transfer_fee_terms,
    driveFolderUrl: row.drive_folder_url ?? null,
    status: row.status,
    amenities: row.amenities_json ?? {},
    captions: row.captions_json ?? {},
    activeListingsCount: Number(row.active_listings_count ?? 0),
    totalListingsCount: Number(row.total_listings_count ?? 0),
    totalViews: Number(row.total_views ?? 0),
    leadsCount: Number(row.leads_count ?? 0),
    mediaCount: Number(row.media_count ?? 0),
    coverUrl: row.cover_object_key ? resolveMediaUrl(row.cover_object_key) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function propertyRoutes(app: FastifyInstance): Promise<void> {
  // List properties with listing & lead rollups
  app.get("/api/v1/properties", { preHandler: requireAuth }, async (request) => {
    const { tenantId } = request.auth!;
    const rows = await withTenant(tenantId, async (client) => {
      const res = await client.query<PropertyRow>(
        `SELECT p.*,
                COALESCE(l.active_cnt, 0)::text AS active_listings_count,
                COALESCE(l.total_cnt, 0)::text AS total_listings_count,
                COALESCE(l.views_sum, 0)::text AS total_views,
                COALESCE(ld.leads_cnt, 0)::text AS leads_count,
                COALESCE(pm.media_cnt, 0)::text AS media_count,
                pm_cov.object_key AS cover_object_key
         FROM properties p
         LEFT JOIN (
           SELECT property_id,
                  COUNT(*) FILTER (WHERE status IN ('ACTIVE', 'EXPIRING_SOON')) AS active_cnt,
                  COUNT(*) AS total_cnt,
                  COALESCE(SUM(last_views_count), 0) AS views_sum
           FROM listings
           WHERE tenant_id = $1
           GROUP BY property_id
         ) l ON l.property_id = p.id
         LEFT JOIN (
           SELECT property_id, COUNT(*) AS leads_cnt
           FROM leads
           WHERE tenant_id = $1
           GROUP BY property_id
         ) ld ON ld.property_id = p.id
         LEFT JOIN (
           SELECT property_id, COUNT(*) AS media_cnt
           FROM property_media
           WHERE tenant_id = $1
           GROUP BY property_id
         ) pm ON pm.property_id = p.id
         LEFT JOIN LATERAL (
           SELECT object_key
           FROM property_media
           WHERE property_id = p.id AND tenant_id = $1
           ORDER BY is_cover DESC, sort_order ASC, created_at ASC
           LIMIT 1
         ) pm_cov ON TRUE
         WHERE p.tenant_id = $1
         ORDER BY p.created_at DESC`,
        [tenantId]
      );
      return res.rows;
    });

    return { properties: rows.map(mapProperty) };
  });

  // Get single property
  app.get("/api/v1/properties/:id", { preHandler: requireAuth }, async (request, reply) => {
    const paramParsed = IdParamSchema.safeParse(request.params);
    if (!paramParsed.success) return reply.code(400).send({ error: "Invalid property ID" });

    const { tenantId } = request.auth!;
    const row = await withTenant(tenantId, async (client) => {
      const res = await client.query<PropertyRow>(
        "SELECT * FROM properties WHERE id = $1 AND tenant_id = $2",
        [paramParsed.data.id, tenantId]
      );
      return res.rows[0] ?? null;
    });

    if (!row) return reply.code(404).send({ error: "Property not found" });
    return { property: mapProperty(row) };
  });

  // Create property (auto-generates multi-channel captions if none provided)
  app.post("/api/v1/properties", { preHandler: requireAuth }, async (request, reply) => {
    const parsed = CreatePropertySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Validation failed", details: parsed.error.flatten() });
    }

    const { tenantId } = request.auth!;
    const input = parsed.data;
    const captions =
      Object.keys(input.captions).length > 0
        ? input.captions
        : generateCondoCaptions({
            projectName: input.projectName,
            building: input.building,
            floor: input.floor,
            unitNo: input.unitNo,
            sizeSqm: input.sizeSqm,
            bedrooms: input.bedrooms,
            bathrooms: input.bathrooms,
            direction: input.direction,
            dealType: input.dealType,
            salePrice: input.salePrice,
            rentPrice: input.rentPrice,
            transferFeeTerms: input.transferFeeTerms,
            amenities: input.amenities,
          });

    const outcome = await withTenant(tenantId, async (client) => {
      const quota = await client.query<{ max_properties: number; current_count: string }>(
        `SELECT t.max_properties,
                (SELECT COUNT(*)::text FROM properties WHERE tenant_id = $1 AND status <> 'ARCHIVED') AS current_count
         FROM tenants t WHERE t.id = $1`,
        [tenantId]
      );
      const maxProps = quota.rows[0]?.max_properties ?? 10;
      const currentCount = Number(quota.rows[0]?.current_count ?? 0);
      if (currentCount >= maxProps) {
        return { error: `เกินโควต้าแพ็กเกจ (${maxProps} ห้อง)` as const };
      }

      const res = await client.query<PropertyRow>(
        `INSERT INTO properties (
           tenant_id, project_name, building, floor, unit_no, size_sqm,
           bedrooms, bathrooms, direction, deal_type, sale_price, rent_price,
           transfer_fee_terms, drive_folder_url, status, amenities_json, captions_json
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
         RETURNING *`,
        [
          tenantId,
          input.projectName,
          input.building ?? null,
          input.floor ?? null,
          input.unitNo ?? null,
          input.sizeSqm,
          input.bedrooms,
          input.bathrooms,
          input.direction ?? null,
          input.dealType,
          input.salePrice ?? null,
          input.rentPrice ?? null,
          input.transferFeeTerms ?? null,
          input.driveFolderUrl || null,
          input.status,
          JSON.stringify(input.amenities),
          JSON.stringify(captions),
        ]
      );
      return { property: mapProperty(res.rows[0]) };
    });

    if ("error" in outcome) {
      return reply.code(403).send({ error: outcome.error });
    }
    return reply.code(201).send(outcome);
  });

  // Update property (supports Bulk Close of all active listings when marked SOLD/RENTED)
  app.patch("/api/v1/properties/:id", { preHandler: requireAuth }, async (request, reply) => {
    const paramParsed = IdParamSchema.safeParse(request.params);
    if (!paramParsed.success) return reply.code(400).send({ error: "Invalid property ID" });

    const parsed = UpdatePropertySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Validation failed", details: parsed.error.flatten() });
    }

    const { tenantId } = request.auth!;
    const { closeActiveListings, ...fields } = parsed.data;

    const columnMap: Record<string, string> = {
      projectName: "project_name",
      building: "building",
      floor: "floor",
      unitNo: "unit_no",
      sizeSqm: "size_sqm",
      bedrooms: "bedrooms",
      bathrooms: "bathrooms",
      direction: "direction",
      dealType: "deal_type",
      salePrice: "sale_price",
      rentPrice: "rent_price",
      transferFeeTerms: "transfer_fee_terms",
      driveFolderUrl: "drive_folder_url",
      status: "status",
      amenities: "amenities_json",
      captions: "captions_json",
    };

    const sets: string[] = [];
    const values: unknown[] = [];

    for (const [key, val] of Object.entries(fields)) {
      if (val === undefined) continue;
      const col = columnMap[key];
      if (!col) continue;
      values.push(
        key === "amenities" || key === "captions"
          ? JSON.stringify(val)
          : key === "driveFolderUrl" && val === ""
            ? null
            : val
      );
      sets.push(`${col} = $${values.length}`);
    }

    if (sets.length === 0 && !closeActiveListings) {
      return reply.code(400).send({ error: "No fields to update" });
    }

    const result = await withTenant(tenantId, async (client) => {
      let propertyRow: PropertyRow | undefined;

      if (sets.length > 0) {
        sets.push("updated_at = NOW()");
        values.push(paramParsed.data.id, tenantId);
        const res = await client.query<PropertyRow>(
          `UPDATE properties SET ${sets.join(", ")}
           WHERE id = $${values.length - 1} AND tenant_id = $${values.length}
           RETURNING *`,
          values
        );
        propertyRow = res.rows[0];
      } else {
        const res = await client.query<PropertyRow>(
          "SELECT * FROM properties WHERE id = $1 AND tenant_id = $2",
          [paramParsed.data.id, tenantId]
        );
        propertyRow = res.rows[0];
      }

      if (!propertyRow) return null;

      let closedListingsCount = 0;
      if (closeActiveListings) {
        const closedRes = await client.query<{ id: string }>(
          `UPDATE listings
           SET status = 'CLOSED', updated_at = NOW()
           WHERE tenant_id = $1 AND property_id = $2 AND status <> 'CLOSED'
           RETURNING id`,
          [tenantId, propertyRow.id]
        );
        closedListingsCount = closedRes.rows.length;
        for (const l of closedRes.rows) {
          await client.query(
            `INSERT INTO repost_logs (tenant_id, listing_id, action, mode, status, note)
             VALUES ($1, $2, 'CLOSE', 'ASSISTED', 'SUCCESS', 'Bulk closed when property status changed')`,
            [tenantId, l.id]
          );
        }
      }

      return { property: mapProperty(propertyRow), closedListingsCount };
    });

    if (!result) return reply.code(404).send({ error: "Property not found" });
    return result;
  });

  // Delete property
  app.delete("/api/v1/properties/:id", { preHandler: requireAuth }, async (request, reply) => {
    const paramParsed = IdParamSchema.safeParse(request.params);
    if (!paramParsed.success) return reply.code(400).send({ error: "Invalid property ID" });

    const { tenantId } = request.auth!;
    const deleted = await withTenant(tenantId, async (client) => {
      const res = await client.query(
        "DELETE FROM properties WHERE id = $1 AND tenant_id = $2 RETURNING id",
        [paramParsed.data.id, tenantId]
      );
      return res.rowCount ?? 0;
    });

    if (deleted === 0) return reply.code(404).send({ error: "Property not found" });
    return { deleted: true };
  });
}
