import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  CreateListingSchema,
  RepostListingSchema,
  UpdateListingSchema,
} from "@mycondos/shared";
import { withTenant } from "../db.js";
import { requireAuth } from "../auth.js";

const IdParamSchema = z.object({ id: z.string().uuid() });

interface ListingJoinedRow {
  id: string;
  property_id: string;
  project_name: string;
  unit_no: string | null;
  channel_code: string;
  channel_name: string;
  portal_url: string;
  default_expiry_days: number | null;
  recommended_repost_days: number;
  external_url: string | null;
  external_listing_id: string | null;
  status: string;
  published_at: string | null;
  expires_at: string | null;
  next_repost_at: string | null;
  last_views_count: number;
  repost_count: number;
  created_at: string;
  updated_at: string;
}

function mapListing(row: ListingJoinedRow) {
  return {
    id: row.id,
    propertyId: row.property_id,
    projectName: row.project_name,
    unitNo: row.unit_no,
    channelCode: row.channel_code,
    channelName: row.channel_name,
    portalUrl: row.portal_url,
    defaultExpiryDays: row.default_expiry_days,
    recommendedRepostDays: row.recommended_repost_days,
    externalUrl: row.external_url,
    externalListingId: row.external_listing_id,
    status: row.status,
    publishedAt: row.published_at,
    expiresAt: row.expires_at,
    nextRepostAt: row.next_repost_at,
    lastViewsCount: row.last_views_count,
    repostCount: row.repost_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function addDaysIso(days: number): string {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

export async function listingRoutes(app: FastifyInstance): Promise<void> {
  // List all listings with property & channel metadata
  app.get("/api/v1/listings", { preHandler: requireAuth }, async (request) => {
    const { tenantId } = request.auth!;
    const query = request.query as { propertyId?: string; channelCode?: string; status?: string };

    const filters = ["l.tenant_id = $1"];
    const params: unknown[] = [tenantId];

    if (query.propertyId && z.string().uuid().safeParse(query.propertyId).success) {
      params.push(query.propertyId);
      filters.push(`l.property_id = $${params.length}`);
    }
    if (query.channelCode) {
      params.push(query.channelCode);
      filters.push(`l.channel_code = $${params.length}`);
    }
    if (query.status) {
      params.push(query.status);
      filters.push(`l.status = $${params.length}`);
    }

    const rows = await withTenant(tenantId, async (client) => {
      const res = await client.query<ListingJoinedRow>(
        `SELECT l.*,
                p.project_name, p.unit_no,
                c.display_name AS channel_name, c.portal_url,
                c.default_expiry_days, c.recommended_repost_days
         FROM listings l
         JOIN properties p ON p.id = l.property_id
         JOIN platform_channels c ON c.code = l.channel_code
         WHERE ${filters.join(" AND ")}
         ORDER BY
           CASE l.status
             WHEN 'EXPIRED' THEN 1
             WHEN 'EXPIRING_SOON' THEN 2
             WHEN 'REPOST_PENDING' THEN 3
             WHEN 'ACTIVE' THEN 4
             ELSE 5
           END,
           l.expires_at ASC NULLS LAST,
           l.created_at DESC`,
        params
      );
      return res.rows;
    });

    return { listings: rows.map(mapListing) };
  });

  // Create listing & auto-compute expiry / repost schedule from channel rules
  app.post("/api/v1/listings", { preHandler: requireAuth }, async (request, reply) => {
    const parsed = CreateListingSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Validation failed", details: parsed.error.flatten() });
    }

    const { tenantId } = request.auth!;
    const input = parsed.data;

    const outcome = await withTenant(tenantId, async (client) => {
      const propCheck = await client.query(
        "SELECT id FROM properties WHERE id = $1 AND tenant_id = $2",
        [input.propertyId, tenantId]
      );
      if (propCheck.rows.length === 0) {
        return { error: "Property not found" as const, code: 404 as const };
      }

      const chRes = await client.query<{
        default_expiry_days: number | null;
        recommended_repost_days: number;
      }>(
        "SELECT default_expiry_days, recommended_repost_days FROM platform_channels WHERE code = $1",
        [input.channelCode]
      );
      const ch = chRes.rows[0];
      if (!ch) return { error: "Channel not found" as const, code: 400 as const };

      const isActive = input.status === "ACTIVE";
      const publishedAt = isActive ? new Date().toISOString() : null;
      const expiresAt =
        input.expiresAt ??
        (isActive && ch.default_expiry_days ? addDaysIso(ch.default_expiry_days) : null);
      const nextRepostAt =
        input.nextRepostAt ??
        (isActive && ch.recommended_repost_days ? addDaysIso(ch.recommended_repost_days) : null);

      const ins = await client.query<{ id: string }>(
        `INSERT INTO listings (
           tenant_id, property_id, channel_code, external_url, external_listing_id,
           status, published_at, expires_at, next_repost_at, last_views_count
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         RETURNING id`,
        [
          tenantId,
          input.propertyId,
          input.channelCode,
          input.externalUrl || null,
          input.externalListingId || null,
          input.status,
          publishedAt,
          expiresAt,
          nextRepostAt,
          input.lastViewsCount ?? 0,
        ]
      );
      const listingId = ins.rows[0].id;

      await client.query(
        `INSERT INTO repost_logs (tenant_id, listing_id, action, mode, status, note)
         VALUES ($1, $2, 'PUBLISH', 'ASSISTED', 'SUCCESS', 'Initial listing created')`,
        [tenantId, listingId]
      );

      if ((input.lastViewsCount ?? 0) > 0) {
        await client.query(
          `INSERT INTO listing_metrics_daily (tenant_id, listing_id, metric_date, views_count)
           VALUES ($1, $2, CURRENT_DATE, $3)
           ON CONFLICT (listing_id, metric_date) DO UPDATE SET views_count = EXCLUDED.views_count`,
          [tenantId, listingId, input.lastViewsCount]
        );
      }

      const full = await client.query<ListingJoinedRow>(
        `SELECT l.*,
                p.project_name, p.unit_no,
                c.display_name AS channel_name, c.portal_url,
                c.default_expiry_days, c.recommended_repost_days
         FROM listings l
         JOIN properties p ON p.id = l.property_id
         JOIN platform_channels c ON c.code = l.channel_code
         WHERE l.id = $1`,
        [listingId]
      );

      return { listing: mapListing(full.rows[0]) };
    });

    if ("error" in outcome && outcome.error) {
      return reply.code(outcome.code ?? 400).send({ error: outcome.error });
    }
    return reply.code(201).send(outcome);
  });

  // Update listing (URL, views, status, expiry dates)
  app.patch("/api/v1/listings/:id", { preHandler: requireAuth }, async (request, reply) => {
    const paramParsed = IdParamSchema.safeParse(request.params);
    if (!paramParsed.success) return reply.code(400).send({ error: "Invalid listing ID" });

    const parsed = UpdateListingSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Validation failed", details: parsed.error.flatten() });
    }

    const { tenantId } = request.auth!;
    const input = parsed.data;
    const sets: string[] = [];
    const values: unknown[] = [];

    if (input.externalUrl !== undefined) {
      values.push(input.externalUrl || null);
      sets.push(`external_url = $${values.length}`);
    }
    if (input.externalListingId !== undefined) {
      values.push(input.externalListingId || null);
      sets.push(`external_listing_id = $${values.length}`);
    }
    if (input.status !== undefined) {
      values.push(input.status);
      sets.push(`status = $${values.length}`);
    }
    if (input.expiresAt !== undefined) {
      values.push(input.expiresAt);
      sets.push(`expires_at = $${values.length}`);
    }
    if (input.nextRepostAt !== undefined) {
      values.push(input.nextRepostAt);
      sets.push(`next_repost_at = $${values.length}`);
    }
    if (input.lastViewsCount !== undefined) {
      values.push(input.lastViewsCount);
      sets.push(`last_views_count = $${values.length}`);
    }

    if (sets.length === 0) return reply.code(400).send({ error: "No fields to update" });

    const updated = await withTenant(tenantId, async (client) => {
      sets.push("updated_at = NOW()");
      values.push(paramParsed.data.id, tenantId);
      const res = await client.query<{ id: string }>(
        `UPDATE listings SET ${sets.join(", ")}
         WHERE id = $${values.length - 1} AND tenant_id = $${values.length}
         RETURNING id`,
        values
      );
      if (res.rows.length === 0) return null;

      if (input.lastViewsCount !== undefined) {
        await client.query(
          `INSERT INTO listing_metrics_daily (tenant_id, listing_id, metric_date, views_count)
           VALUES ($1, $2, CURRENT_DATE, $3)
           ON CONFLICT (listing_id, metric_date) DO UPDATE SET views_count = EXCLUDED.views_count`,
          [tenantId, paramParsed.data.id, input.lastViewsCount]
        );
      }

      const full = await client.query<ListingJoinedRow>(
        `SELECT l.*,
                p.project_name, p.unit_no,
                c.display_name AS channel_name, c.portal_url,
                c.default_expiry_days, c.recommended_repost_days
         FROM listings l
         JOIN properties p ON p.id = l.property_id
         JOIN platform_channels c ON c.code = l.channel_code
         WHERE l.id = $1`,
        [paramParsed.data.id]
      );
      return mapListing(full.rows[0]);
    });

    if (!updated) return reply.code(404).send({ error: "Listing not found" });
    return { listing: updated };
  });

  // 1-Click Assisted Repost / Renewal / Close
  app.post("/api/v1/listings/:id/repost", { preHandler: requireAuth }, async (request, reply) => {
    const paramParsed = IdParamSchema.safeParse(request.params);
    if (!paramParsed.success) return reply.code(400).send({ error: "Invalid listing ID" });

    const parsed = RepostListingSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: "Validation failed", details: parsed.error.flatten() });
    }

    const { tenantId } = request.auth!;
    const { action, mode, note, externalUrl } = parsed.data;

    const updated = await withTenant(tenantId, async (client) => {
      const existing = await client.query<{
        id: string;
        default_expiry_days: number | null;
        recommended_repost_days: number;
      }>(
        `SELECT l.id, c.default_expiry_days, c.recommended_repost_days
         FROM listings l
         JOIN platform_channels c ON c.code = l.channel_code
         WHERE l.id = $1 AND l.tenant_id = $2`,
        [paramParsed.data.id, tenantId]
      );
      const row = existing.rows[0];
      if (!row) return null;

      if (action === "CLOSE") {
        await client.query(
          `UPDATE listings SET status = 'CLOSED', updated_at = NOW()
           WHERE id = $1 AND tenant_id = $2`,
          [row.id, tenantId]
        );
      } else {
        const nextExpiry = row.default_expiry_days ? addDaysIso(row.default_expiry_days) : null;
        const nextRepost = row.recommended_repost_days
          ? addDaysIso(row.recommended_repost_days)
          : null;

        await client.query(
          `UPDATE listings
           SET status = 'ACTIVE',
               published_at = COALESCE(published_at, NOW()),
               expires_at = COALESCE($3::timestamptz, expires_at),
               next_repost_at = $4::timestamptz,
               external_url = COALESCE(NULLIF($5, ''), external_url),
               repost_count = repost_count + 1,
               updated_at = NOW()
           WHERE id = $1 AND tenant_id = $2`,
          [row.id, tenantId, nextExpiry, nextRepost, externalUrl ?? ""]
        );
      }

      await client.query(
        `INSERT INTO repost_logs (tenant_id, listing_id, action, mode, status, note)
         VALUES ($1, $2, $3, $4, 'SUCCESS', $5)`,
        [tenantId, row.id, action, mode, note ?? null]
      );

      const full = await client.query<ListingJoinedRow>(
        `SELECT l.*,
                p.project_name, p.unit_no,
                c.display_name AS channel_name, c.portal_url,
                c.default_expiry_days, c.recommended_repost_days
         FROM listings l
         JOIN properties p ON p.id = l.property_id
         JOIN platform_channels c ON c.code = l.channel_code
         WHERE l.id = $1`,
        [row.id]
      );
      return mapListing(full.rows[0]);
    });

    if (!updated) return reply.code(404).send({ error: "Listing not found" });
    return { listing: updated };
  });

  // Repost audit logs for a listing
  app.get("/api/v1/listings/:id/logs", { preHandler: requireAuth }, async (request, reply) => {
    const paramParsed = IdParamSchema.safeParse(request.params);
    if (!paramParsed.success) return reply.code(400).send({ error: "Invalid listing ID" });

    const { tenantId } = request.auth!;
    const logs = await withTenant(tenantId, async (client) => {
      const res = await client.query(
        `SELECT id, action, mode, status, note, executed_at
         FROM repost_logs
         WHERE listing_id = $1 AND tenant_id = $2
         ORDER BY executed_at DESC
         LIMIT 50`,
        [paramParsed.data.id, tenantId]
      );
      return res.rows;
    });

    return { logs };
  });

  // Delete listing
  app.delete("/api/v1/listings/:id", { preHandler: requireAuth }, async (request, reply) => {
    const paramParsed = IdParamSchema.safeParse(request.params);
    if (!paramParsed.success) return reply.code(400).send({ error: "Invalid listing ID" });

    const { tenantId } = request.auth!;
    const deleted = await withTenant(tenantId, async (client) => {
      const res = await client.query(
        "DELETE FROM listings WHERE id = $1 AND tenant_id = $2 RETURNING id",
        [paramParsed.data.id, tenantId]
      );
      return res.rowCount ?? 0;
    });

    if (deleted === 0) return reply.code(404).send({ error: "Listing not found" });
    return { deleted: true };
  });
}
