import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { CreateLeadSchema, UpdateLeadSchema } from "@mycondos/shared";
import { withTenant } from "../db.js";
import { requireAuth } from "../auth.js";
import { sendLinePushMessage } from "../services/notifier.js";

const IdParamSchema = z.object({ id: z.string().uuid() });

interface LeadRow {
  id: string;
  property_id: string | null;
  project_name: string | null;
  unit_no: string | null;
  listing_id: string | null;
  source_channel: string;
  contact_name: string | null;
  contact_phone: string | null;
  contact_line: string | null;
  contact_email: string | null;
  message: string | null;
  stage: string;
  viewing_at: string | null;
  alert_sent_at: string | null;
  created_at: string;
  updated_at: string;
}

function mapLead(row: LeadRow) {
  return {
    id: row.id,
    propertyId: row.property_id,
    projectName: row.project_name,
    unitNo: row.unit_no,
    listingId: row.listing_id,
    sourceChannel: row.source_channel,
    contactName: row.contact_name,
    contactPhone: row.contact_phone,
    contactLine: row.contact_line,
    contactEmail: row.contact_email,
    message: row.message,
    stage: row.stage,
    viewingAt: row.viewing_at,
    alertSentAt: row.alert_sent_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function leadRoutes(app: FastifyInstance): Promise<void> {
  // List leads
  app.get("/api/v1/leads", { preHandler: requireAuth }, async (request) => {
    const { tenantId } = request.auth!;
    const query = request.query as { stage?: string; propertyId?: string };

    const filters = ["ld.tenant_id = $1"];
    const params: unknown[] = [tenantId];

    if (query.stage) {
      params.push(query.stage);
      filters.push(`ld.stage = $${params.length}`);
    }
    if (query.propertyId && z.string().uuid().safeParse(query.propertyId).success) {
      params.push(query.propertyId);
      filters.push(`ld.property_id = $${params.length}`);
    }

    const rows = await withTenant(tenantId, async (client) => {
      const res = await client.query<LeadRow>(
        `SELECT ld.*, p.project_name, p.unit_no
         FROM leads ld
         LEFT JOIN properties p ON p.id = ld.property_id
         WHERE ${filters.join(" AND ")}
         ORDER BY
           CASE ld.stage
             WHEN 'NEW' THEN 1
             WHEN 'VIEWING_SCHEDULED' THEN 2
             WHEN 'NEGOTIATING' THEN 3
             WHEN 'CONTACTED' THEN 4
             ELSE 5
           END,
           ld.created_at DESC`,
        params
      );
      return res.rows;
    });

    return { leads: rows.map(mapLead) };
  });

  // Create lead + fire LINE alert if configured
  app.post("/api/v1/leads", { preHandler: requireAuth }, async (request, reply) => {
    const parsed = CreateLeadSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Validation failed", details: parsed.error.flatten() });
    }

    const { tenantId, userId } = request.auth!;
    const input = parsed.data;

    const created = await withTenant(tenantId, async (client) => {
      let projectName: string | null = null;
      if (input.propertyId) {
        const pRes = await client.query<{ project_name: string }>(
          "SELECT project_name FROM properties WHERE id = $1 AND tenant_id = $2",
          [input.propertyId, tenantId]
        );
        if (pRes.rows.length === 0) {
          return { error: "Property not found" as const };
        }
        projectName = pRes.rows[0].project_name;
      }

      const ins = await client.query<{ id: string }>(
        `INSERT INTO leads (
           tenant_id, property_id, listing_id, source_channel,
           contact_name, contact_phone, contact_line, contact_email,
           message, viewing_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         RETURNING id`,
        [
          tenantId,
          input.propertyId ?? null,
          input.listingId ?? null,
          input.sourceChannel,
          input.contactName ?? null,
          input.contactPhone ?? null,
          input.contactLine ?? null,
          input.contactEmail || null,
          input.message ?? null,
          input.viewingAt ?? null,
        ]
      );
      const leadId = ins.rows[0].id;

      // Check owner LINE ID for instant notification
      const userRes = await client.query<{ line_user_id: string | null }>(
        "SELECT line_user_id FROM users WHERE id = $1",
        [userId]
      );
      const lineId = userRes.rows[0]?.line_user_id;

      const alertText = [
        "🔥 [MyCondos] มีผู้สนใจทักมาใหม่!",
        projectName ? `🏢 โครงการ: ${projectName}` : null,
        `📣 ช่องทาง: ${input.sourceChannel}`,
        input.contactName ? `👤 ชื่อ: ${input.contactName}` : null,
        input.contactPhone ? `📞 โทร: ${input.contactPhone}` : null,
        input.contactLine ? `💬 LINE: ${input.contactLine}` : null,
        input.message ? `📝 ข้อความ: ${input.message}` : null,
      ]
        .filter(Boolean)
        .join("\n");

      const notify = await sendLinePushMessage(lineId, alertText);
      if (notify.sent) {
        await client.query("UPDATE leads SET alert_sent_at = NOW() WHERE id = $1", [leadId]);
      }

      const full = await client.query<LeadRow>(
        `SELECT ld.*, p.project_name, p.unit_no
         FROM leads ld
         LEFT JOIN properties p ON p.id = ld.property_id
         WHERE ld.id = $1`,
        [leadId]
      );
      return { lead: mapLead(full.rows[0]), notification: notify };
    });

    if ("error" in created) {
      return reply.code(404).send({ error: created.error });
    }
    return reply.code(201).send(created);
  });

  // Update lead stage / details / viewing schedule
  app.patch("/api/v1/leads/:id", { preHandler: requireAuth }, async (request, reply) => {
    const paramParsed = IdParamSchema.safeParse(request.params);
    if (!paramParsed.success) return reply.code(400).send({ error: "Invalid lead ID" });

    const parsed = UpdateLeadSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Validation failed", details: parsed.error.flatten() });
    }

    const { tenantId } = request.auth!;
    const input = parsed.data;
    const map: Record<string, string> = {
      stage: "stage",
      propertyId: "property_id",
      listingId: "listing_id",
      contactName: "contact_name",
      contactPhone: "contact_phone",
      contactLine: "contact_line",
      contactEmail: "contact_email",
      message: "message",
      viewingAt: "viewing_at",
    };

    const sets: string[] = [];
    const values: unknown[] = [];

    for (const [k, v] of Object.entries(input)) {
      if (v === undefined) continue;
      const col = map[k];
      if (!col) continue;
      values.push(v === "" ? null : v);
      sets.push(`${col} = $${values.length}`);
    }

    if (sets.length === 0) return reply.code(400).send({ error: "No fields to update" });

    const updated = await withTenant(tenantId, async (client) => {
      sets.push("updated_at = NOW()");
      values.push(paramParsed.data.id, tenantId);
      const res = await client.query<{ id: string }>(
        `UPDATE leads SET ${sets.join(", ")}
         WHERE id = $${values.length - 1} AND tenant_id = $${values.length}
         RETURNING id`,
        values
      );
      if (res.rows.length === 0) return null;

      const full = await client.query<LeadRow>(
        `SELECT ld.*, p.project_name, p.unit_no
         FROM leads ld
         LEFT JOIN properties p ON p.id = ld.property_id
         WHERE ld.id = $1`,
        [paramParsed.data.id]
      );
      return mapLead(full.rows[0]);
    });

    if (!updated) return reply.code(404).send({ error: "Lead not found" });
    return { lead: updated };
  });

  // Delete lead
  app.delete("/api/v1/leads/:id", { preHandler: requireAuth }, async (request, reply) => {
    const paramParsed = IdParamSchema.safeParse(request.params);
    if (!paramParsed.success) return reply.code(400).send({ error: "Invalid lead ID" });

    const { tenantId } = request.auth!;
    const deleted = await withTenant(tenantId, async (client) => {
      const res = await client.query(
        "DELETE FROM leads WHERE id = $1 AND tenant_id = $2 RETURNING id",
        [paramParsed.data.id, tenantId]
      );
      return res.rowCount ?? 0;
    });

    if (deleted === 0) return reply.code(404).send({ error: "Lead not found" });
    return { deleted: true };
  });
}
