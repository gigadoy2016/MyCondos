import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  ReorderMediaSchema,
  UpdateMediaSchema,
  UploadMediaSchema,
} from "@mycondos/shared";
import { withTenant } from "../db.js";
import { requireAuth } from "../auth.js";
import {
  deleteImageObject,
  getStorageMode,
  readLocalUploadFile,
  resolveMediaUrl,
  uploadImageObject,
} from "../services/storage.js";

const PropIdParamSchema = z.object({ id: z.string().uuid() });
const MediaIdParamSchema = z.object({ id: z.string().uuid(), mediaId: z.string().uuid() });
const LocalFileParamSchema = z.object({
  tenantId: z.string().uuid(),
  propertyId: z.string().uuid(),
  filename: z.string().min(5).max(80),
});

const MAX_PHOTOS_PER_PROPERTY = 30;

interface MediaRow {
  id: string;
  property_id: string;
  object_key: string;
  media_type: string;
  room_zone: string | null;
  is_cover: boolean;
  has_watermark: boolean;
  sort_order: number;
  created_at: string;
}

function mapMedia(row: MediaRow) {
  return {
    id: row.id,
    propertyId: row.property_id,
    objectKey: row.object_key,
    url: resolveMediaUrl(row.object_key),
    mediaType: row.media_type,
    roomZone: row.room_zone || "other",
    isCover: row.is_cover,
    hasWatermark: row.has_watermark,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
  };
}

export async function mediaRoutes(app: FastifyInstance): Promise<void> {
  // Serve locally stored images during local development (filenames are unguessable UUIDs)
  app.get("/api/v1/media/files/:tenantId/:propertyId/:filename", async (request, reply) => {
    const parsed = LocalFileParamSchema.safeParse(request.params);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid file path" });

    const file = await readLocalUploadFile(
      parsed.data.tenantId,
      parsed.data.propertyId,
      parsed.data.filename
    );
    if (!file) return reply.code(404).send({ error: "Media file not found" });

    return reply
      .header("Content-Type", file.contentType)
      .header("Cache-Control", "public, max-age=86400")
      .header("Cross-Origin-Resource-Policy", "cross-origin")
      .send(file.buffer);
  });

  // List all media for a property
  app.get("/api/v1/properties/:id/media", { preHandler: requireAuth }, async (request, reply) => {
    const paramParsed = PropIdParamSchema.safeParse(request.params);
    if (!paramParsed.success) return reply.code(400).send({ error: "Invalid property ID" });

    const { tenantId } = request.auth!;
    const rows = await withTenant(tenantId, async (client) => {
      const propCheck = await client.query(
        "SELECT id FROM properties WHERE id = $1 AND tenant_id = $2",
        [paramParsed.data.id, tenantId]
      );
      if (propCheck.rows.length === 0) return null;

      const res = await client.query<MediaRow>(
        `SELECT id, property_id, object_key, media_type, room_zone, is_cover, has_watermark, sort_order, created_at
         FROM property_media
         WHERE property_id = $1 AND tenant_id = $2
         ORDER BY is_cover DESC, sort_order ASC, created_at ASC`,
        [paramParsed.data.id, tenantId]
      );
      return res.rows;
    });

    if (rows === null) return reply.code(404).send({ error: "Property not found" });
    return {
      media: rows.map(mapMedia),
      storage: getStorageMode(),
    };
  });

  // Upload a new photo for a property
  app.post("/api/v1/properties/:id/media", { preHandler: requireAuth }, async (request, reply) => {
    const paramParsed = PropIdParamSchema.safeParse(request.params);
    if (!paramParsed.success) return reply.code(400).send({ error: "Invalid property ID" });

    const parsed = UploadMediaSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Validation failed", details: parsed.error.flatten() });
    }

    const { tenantId } = request.auth!;
    const propertyId = paramParsed.data.id;
    const input = parsed.data;

    // Pre-check ownership and quota before uploading binary object
    const precheck = await withTenant(tenantId, async (client) => {
      const propCheck = await client.query(
        "SELECT id FROM properties WHERE id = $1 AND tenant_id = $2",
        [propertyId, tenantId]
      );
      if (propCheck.rows.length === 0) return { error: "Property not found" as const, code: 404 as const };

      const cntRes = await client.query<{ cnt: string; max_sort: string | null }>(
        "SELECT COUNT(*)::text AS cnt, MAX(sort_order)::text AS max_sort FROM property_media WHERE property_id = $1 AND tenant_id = $2",
        [propertyId, tenantId]
      );
      const count = Number(cntRes.rows[0]?.cnt ?? 0);
      if (count >= MAX_PHOTOS_PER_PROPERTY) {
        return { error: `อัปโหลดได้สูงสุด ${MAX_PHOTOS_PER_PROPERTY} รูปต่อห้อง` as const, code: 400 as const };
      }
      const nextSort = cntRes.rows[0]?.max_sort != null ? Number(cntRes.rows[0].max_sort) + 1 : 0;
      return { count, nextSort };
    });

    if ("error" in precheck && precheck.error) {
      return reply.code(precheck.code ?? 400).send({ error: precheck.error });
    }

    let uploaded: { objectKey: string; publicUrl: string };
    try {
      uploaded = await uploadImageObject({
        tenantId,
        propertyId,
        contentType: input.contentType,
        dataBase64: input.dataBase64,
      });
    } catch (err) {
      return reply.code(400).send({
        error: err instanceof Error ? err.message : "อัปโหลดรูปไม่สำเร็จ",
      });
    }

    const makeCover = input.isCover ?? precheck.count === 0;
    const mediaRow = await withTenant(tenantId, async (client) => {
      if (makeCover) {
        await client.query(
          "UPDATE property_media SET is_cover = FALSE WHERE property_id = $1 AND tenant_id = $2",
          [propertyId, tenantId]
        );
      }

      const ins = await client.query<MediaRow>(
        `INSERT INTO property_media (
           tenant_id, property_id, object_key, media_type, room_zone, is_cover, has_watermark, sort_order
         ) VALUES ($1, $2, $3, 'IMAGE', $4, $5, $6, $7)
         RETURNING id, property_id, object_key, media_type, room_zone, is_cover, has_watermark, sort_order, created_at`,
        [tenantId, propertyId, uploaded.objectKey, input.roomZone, makeCover, input.hasWatermark, precheck.nextSort]
      );
      return ins.rows[0];
    });

    return reply.code(201).send({ media: mapMedia(mediaRow) });
  });

  // Update media metadata (set as cover, roomZone, hasWatermark)
  app.patch(
    "/api/v1/properties/:id/media/:mediaId",
    { preHandler: requireAuth },
    async (request, reply) => {
      const paramParsed = MediaIdParamSchema.safeParse(request.params);
      if (!paramParsed.success) return reply.code(400).send({ error: "Invalid media ID" });

      const parsed = UpdateMediaSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Validation failed", details: parsed.error.flatten() });
      }

      const { tenantId } = request.auth!;
      const { id: propertyId, mediaId } = paramParsed.data;
      const input = parsed.data;

      const updated = await withTenant(tenantId, async (client) => {
        const check = await client.query(
          "SELECT id FROM property_media WHERE id = $1 AND property_id = $2 AND tenant_id = $3",
          [mediaId, propertyId, tenantId]
        );
        if (check.rows.length === 0) return null;

        if (input.isCover === true) {
          await client.query(
            "UPDATE property_media SET is_cover = FALSE WHERE property_id = $1 AND tenant_id = $2",
            [propertyId, tenantId]
          );
        }

        const sets: string[] = [];
        const values: unknown[] = [];
        if (input.roomZone !== undefined) {
          values.push(input.roomZone);
          sets.push(`room_zone = $${values.length}`);
        }
        if (input.isCover !== undefined) {
          values.push(input.isCover);
          sets.push(`is_cover = $${values.length}`);
        }
        if (input.hasWatermark !== undefined) {
          values.push(input.hasWatermark);
          sets.push(`has_watermark = $${values.length}`);
        }

        if (sets.length === 0) return null;
        values.push(mediaId, propertyId, tenantId);

        const res = await client.query<MediaRow>(
          `UPDATE property_media SET ${sets.join(", ")}
           WHERE id = $${values.length - 2} AND property_id = $${values.length - 1} AND tenant_id = $${values.length}
           RETURNING id, property_id, object_key, media_type, room_zone, is_cover, has_watermark, sort_order, created_at`,
          values
        );
        return res.rows[0] ?? null;
      });

      if (!updated) return reply.code(404).send({ error: "Media not found" });
      return { media: mapMedia(updated) };
    }
  );

  // Reorder media photos for a property
  app.put(
    "/api/v1/properties/:id/media/reorder",
    { preHandler: requireAuth },
    async (request, reply) => {
      const paramParsed = PropIdParamSchema.safeParse(request.params);
      if (!paramParsed.success) return reply.code(400).send({ error: "Invalid property ID" });

      const parsed = ReorderMediaSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Validation failed", details: parsed.error.flatten() });
      }

      const { tenantId } = request.auth!;
      const propertyId = paramParsed.data.id;

      const rows = await withTenant(tenantId, async (client) => {
        for (let idx = 0; idx < parsed.data.orderedIds.length; idx++) {
          await client.query(
            `UPDATE property_media SET sort_order = $1
             WHERE id = $2 AND property_id = $3 AND tenant_id = $4`,
            [idx, parsed.data.orderedIds[idx], propertyId, tenantId]
          );
        }

        const res = await client.query<MediaRow>(
          `SELECT id, property_id, object_key, media_type, room_zone, is_cover, has_watermark, sort_order, created_at
           FROM property_media
           WHERE property_id = $1 AND tenant_id = $2
           ORDER BY is_cover DESC, sort_order ASC, created_at ASC`,
          [propertyId, tenantId]
        );
        return res.rows;
      });

      return { media: rows.map(mapMedia) };
    }
  );

  // Delete a photo (and promote next photo to cover if deleted photo was cover)
  app.delete(
    "/api/v1/properties/:id/media/:mediaId",
    { preHandler: requireAuth },
    async (request, reply) => {
      const paramParsed = MediaIdParamSchema.safeParse(request.params);
      if (!paramParsed.success) return reply.code(400).send({ error: "Invalid media ID" });

      const { tenantId } = request.auth!;
      const { id: propertyId, mediaId } = paramParsed.data;

      const deletedRow = await withTenant(tenantId, async (client) => {
        const res = await client.query<{ object_key: string; is_cover: boolean }>(
          `DELETE FROM property_media
           WHERE id = $1 AND property_id = $2 AND tenant_id = $3
           RETURNING object_key, is_cover`,
          [mediaId, propertyId, tenantId]
        );
        const removed = res.rows[0];
        if (!removed) return null;

        if (removed.is_cover) {
          await client.query(
            `UPDATE property_media
             SET is_cover = TRUE
             WHERE id = (
               SELECT id FROM property_media
               WHERE property_id = $1 AND tenant_id = $2
               ORDER BY sort_order ASC, created_at ASC
               LIMIT 1
             )`,
            [propertyId, tenantId]
          );
        }
        return removed;
      });

      if (!deletedRow) return reply.code(404).send({ error: "Media not found" });
      await deleteImageObject(deletedRow.object_key);
      return { deleted: true };
    }
  );
}
