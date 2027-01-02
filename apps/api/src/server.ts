import "dotenv/config";
import Fastify from "fastify";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import { checkDbHealth, closePool, ensureSchemaMigrations, getPool, withTenant } from "./db.js";
import { requireAuth } from "./auth.js";
import { authRoutes } from "./routes/auth.js";
import { propertyRoutes } from "./routes/properties.js";
import { listingRoutes } from "./routes/listings.js";
import { leadRoutes } from "./routes/leads.js";
import { mediaRoutes } from "./routes/media.js";
import { sendLinePushMessage } from "./services/notifier.js";
import { getStorageMode } from "./services/storage.js";

const app = Fastify({ logger: true, bodyLimit: 8 * 1024 * 1024 });

await app.register(helmet, { crossOriginResourcePolicy: { policy: "cross-origin" } });
await app.register(cors, { origin: true });
await ensureSchemaMigrations();

// Allow empty/form/octet-stream POST bodies (e.g. Google Cloud Scheduler HTTP triggers)
app.addContentTypeParser(
  ["application/x-www-form-urlencoded", "application/octet-stream"],
  { parseAs: "string" },
  (_req, body, done) => {
    done(null, body || undefined);
  }
);

// Health Check (Cloud Run readiness + PostgreSQL status)
app.get("/health", async () => {
  const db = await checkDbHealth();
  return {
    status: db.connected ? "ok" : "degraded",
    service: "mycondos-api",
    db,
    storage: getStorageMode(),
    timestamp: new Date().toISOString(),
  };
});

// Master Reference: Supported Thai Condo Selling Channels
app.get("/api/v1/channels", async (_request, reply) => {
  const pool = getPool();
  if (!pool) {
    return reply.code(503).send({ error: "Database not configured" });
  }

  const { rows } = await pool.query(
    `SELECT code, display_name, portal_url, default_expiry_days, recommended_repost_days, integration_mode
     FROM platform_channels
     ORDER BY code ASC`
  );
  return { channels: rows };
});

// Authenticated Dashboard KPIs, Action Queue & Channel Performance
app.get("/api/v1/dashboard/summary", { preHandler: requireAuth }, async (request) => {
  const { tenantId } = request.auth!;

  return withTenant(tenantId, async (client) => {
    const propRes = await client.query<{ total: string; active: string; closed: string }>(
      `SELECT
         COUNT(*) FILTER (WHERE status <> 'ARCHIVED')::text AS total,
         COUNT(*) FILTER (WHERE status = 'ACTIVE')::text AS active,
         COUNT(*) FILTER (WHERE status IN ('SOLD', 'RENTED'))::text AS closed
       FROM properties WHERE tenant_id = $1`,
      [tenantId]
    );
    const listingRes = await client.query<{
      active: string;
      expiring_soon: string;
      expired: string;
      repost_due: string;
      total_views: string;
    }>(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'ACTIVE')::text AS active,
         COUNT(*) FILTER (WHERE status IN ('EXPIRING_SOON', 'REPOST_PENDING'))::text AS expiring_soon,
         COUNT(*) FILTER (WHERE status = 'EXPIRED')::text AS expired,
         COUNT(*) FILTER (
           WHERE status IN ('ACTIVE', 'EXPIRING_SOON', 'REPOST_PENDING')
             AND next_repost_at IS NOT NULL
             AND next_repost_at <= NOW()
         )::text AS repost_due,
         COALESCE(SUM(last_views_count), 0)::text AS total_views
       FROM listings WHERE tenant_id = $1`,
      [tenantId]
    );
    const leadRes = await client.query<{ new_leads: string; total_leads: string; viewing: string }>(
      `SELECT
         COUNT(*) FILTER (WHERE stage = 'NEW')::text AS new_leads,
         COUNT(*)::text AS total_leads,
         COUNT(*) FILTER (WHERE stage = 'VIEWING_SCHEDULED')::text AS viewing
       FROM leads WHERE tenant_id = $1`,
      [tenantId]
    );
    const actionListingsRes = await client.query<{
      id: string;
      project_name: string;
      channel_code: string;
      channel_name: string;
      portal_url: string;
      external_url: string | null;
      status: string;
      expires_at: string | null;
      next_repost_at: string | null;
    }>(
      `SELECT l.id, p.project_name, l.channel_code, c.display_name AS channel_name,
              c.portal_url, l.external_url, l.status, l.expires_at, l.next_repost_at
       FROM listings l
       JOIN properties p ON p.id = l.property_id
       JOIN platform_channels c ON c.code = l.channel_code
       WHERE l.tenant_id = $1
         AND (
           l.status IN ('EXPIRING_SOON', 'EXPIRED', 'REPOST_PENDING')
           OR (l.status = 'ACTIVE' AND l.next_repost_at IS NOT NULL AND l.next_repost_at <= NOW())
         )
       ORDER BY l.expires_at ASC NULLS LAST
       LIMIT 10`,
      [tenantId]
    );
    const newLeadsRes = await client.query<{
      id: string;
      project_name: string | null;
      source_channel: string;
      contact_name: string | null;
      contact_phone: string | null;
      contact_line: string | null;
      message: string | null;
      created_at: string;
    }>(
      `SELECT ld.id, p.project_name, ld.source_channel, ld.contact_name,
              ld.contact_phone, ld.contact_line, ld.message, ld.created_at
       FROM leads ld
       LEFT JOIN properties p ON p.id = ld.property_id
       WHERE ld.tenant_id = $1 AND ld.stage = 'NEW'
       ORDER BY ld.created_at DESC
       LIMIT 10`,
      [tenantId]
    );
    const channelPerfRes = await client.query<{
      channel_code: string;
      channel_name: string;
      listings_count: string;
      total_views: string;
      leads_count: string;
    }>(
      `SELECT c.code AS channel_code,
              c.display_name AS channel_name,
              COUNT(DISTINCT l.id)::text AS listings_count,
              COALESCE(SUM(l.last_views_count), 0)::text AS total_views,
              (
                SELECT COUNT(*)::text
                FROM leads ld
                WHERE ld.tenant_id = $1 AND ld.source_channel = c.code
              ) AS leads_count
       FROM platform_channels c
       LEFT JOIN listings l ON l.channel_code = c.code AND l.tenant_id = $1
       GROUP BY c.code, c.display_name
       HAVING COUNT(DISTINCT l.id) > 0
       ORDER BY COALESCE(SUM(l.last_views_count), 0) DESC, c.display_name ASC`,
      [tenantId]
    );

    const expSoon = Number(listingRes.rows[0]?.expiring_soon ?? 0);
    const expired = Number(listingRes.rows[0]?.expired ?? 0);
    const repostDue = Number(listingRes.rows[0]?.repost_due ?? 0);

    return {
      totalProperties: Number(propRes.rows[0]?.total ?? 0),
      activeProperties: Number(propRes.rows[0]?.active ?? 0),
      closedProperties: Number(propRes.rows[0]?.closed ?? 0),
      activeListings: Number(listingRes.rows[0]?.active ?? 0),
      expiringSoonListings: expSoon + expired + repostDue,
      totalViews: Number(listingRes.rows[0]?.total_views ?? 0),
      newLeadsCount: Number(leadRes.rows[0]?.new_leads ?? 0),
      totalLeadsCount: Number(leadRes.rows[0]?.total_leads ?? 0),
      viewingScheduledCount: Number(leadRes.rows[0]?.viewing ?? 0),
      actionQueue: {
        listings: actionListingsRes.rows.map((r) => ({
          id: r.id,
          projectName: r.project_name,
          channelCode: r.channel_code,
          channelName: r.channel_name,
          portalUrl: r.portal_url,
          externalUrl: r.external_url,
          status: r.status,
          expiresAt: r.expires_at,
          nextRepostAt: r.next_repost_at,
        })),
        newLeads: newLeadsRes.rows.map((r) => ({
          id: r.id,
          projectName: r.project_name,
          sourceChannel: r.source_channel,
          contactName: r.contact_name,
          contactPhone: r.contact_phone,
          contactLine: r.contact_line,
          message: r.message,
          createdAt: r.created_at,
        })),
      },
      channelPerformance: channelPerfRes.rows.map((r) => ({
        channelCode: r.channel_code,
        channelName: r.channel_name,
        listingsCount: Number(r.listings_count),
        totalViews: Number(r.total_views),
        leadsCount: Number(r.leads_count),
      })),
      dbConnected: true,
    };
  });
});

// Cloud Scheduler Cron Hook: Check Expiring Listings & Repost Queue + LINE Digest
app.post("/api/v1/cron/check-expiry", async (request, reply) => {
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret && request.headers["x-cron-secret"] !== cronSecret) {
    return reply.code(401).send({ error: "Unauthorized cron trigger" });
  }

  const pool = getPool();
  if (!pool) {
    return reply.code(503).send({ error: "Database not configured" });
  }

  const expiredRes = await pool.query(
    `UPDATE listings
     SET status = 'EXPIRED', updated_at = NOW()
     WHERE status IN ('ACTIVE', 'EXPIRING_SOON')
       AND expires_at IS NOT NULL
       AND expires_at <= NOW()`
  );

  const expiringSoonRes = await pool.query(
    `UPDATE listings
     SET status = 'EXPIRING_SOON', updated_at = NOW()
     WHERE status = 'ACTIVE'
       AND expires_at IS NOT NULL
       AND expires_at > NOW()
       AND expires_at <= NOW() + INTERVAL '3 days'`
  );

  const repostDueRes = await pool.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count
     FROM listings
     WHERE status IN ('ACTIVE', 'EXPIRING_SOON')
       AND next_repost_at IS NOT NULL
       AND next_repost_at <= NOW()`
  );

  // Send daily digest via LINE to owners who configured line_user_id and have action items
  let alertsSent = 0;
  if (process.env.LINE_CHANNEL_ACCESS_TOKEN?.trim()) {
    const digests = await pool.query<{
      line_user_id: string;
      display_name: string;
      action_count: string;
    }>(
      `SELECT u.line_user_id, u.display_name, COUNT(l.id)::text AS action_count
       FROM users u
       JOIN listings l ON l.tenant_id = u.tenant_id
       WHERE u.line_user_id IS NOT NULL
         AND u.line_user_id <> ''
         AND (
           l.status IN ('EXPIRING_SOON', 'EXPIRED', 'REPOST_PENDING')
           OR (l.status = 'ACTIVE' AND l.next_repost_at <= NOW())
         )
       GROUP BY u.line_user_id, u.display_name`
    );

    for (const row of digests.rows) {
      const sent = await sendLinePushMessage(
        row.line_user_id,
        `⏰ [MyCondos] แจ้งเตือนประจำวัน\nคุณ ${row.display_name} มีประกาศที่ใกล้หมดอายุ/ถึงรอบรีโพสต์จำนวน ${row.action_count} รายการ เข้าไปกดต่ออายุใน Dashboard ได้เลยครับ`
      );
      if (sent.sent) alertsSent++;
    }
  }

  return {
    checkedAt: new Date().toISOString(),
    expiredMarked: expiredRes.rowCount ?? 0,
    expiringSoonDetected: expiringSoonRes.rowCount ?? 0,
    repostNotificationsQueued: Number(repostDueRes.rows[0]?.count ?? 0),
    alertsSent,
  };
});

// Register feature route modules
await app.register(authRoutes);
await app.register(propertyRoutes);
await app.register(listingRoutes);
await app.register(leadRoutes);
await app.register(mediaRoutes);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    await app.close();
    await closePool();
    process.exit(0);
  });
}

const port = Number(process.env.PORT || 8080);
await app.listen({ port, host: "0.0.0.0" });
