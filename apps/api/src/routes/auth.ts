import type { FastifyInstance } from "fastify";
import {
  ChangePasswordSchema,
  LoginSchema,
  RegisterSchema,
  UpdateProfileSchema,
  generateCondoCaptions,
} from "@mycondos/shared";
import { getPool, withTenant } from "../db.js";
import { hashPassword, requireAuth, signJwt, verifyPassword } from "../auth.js";
import { sendLinePushMessage } from "../services/notifier.js";
import { getStorageMode } from "../services/storage.js";

export async function authRoutes(app: FastifyInstance): Promise<void> {
  // Register new workspace (tenant) + owner account
  app.post("/api/v1/auth/register", async (request, reply) => {
    const pool = getPool();
    if (!pool) return reply.code(503).send({ error: "Database not configured" });

    const parsed = RegisterSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Validation failed", details: parsed.error.flatten() });
    }

    const { email, password, displayName, workspaceName } = parsed.data;
    const normalizedEmail = email.toLowerCase();
    const passwordHash = await hashPassword(password);

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      const existing = await client.query("SELECT id FROM users WHERE email = $1", [normalizedEmail]);
      if (existing.rows.length > 0) {
        await client.query("ROLLBACK");
        return reply.code(409).send({ error: "อีเมลนี้ถูกใช้งานแล้ว" });
      }

      const tenantRes = await client.query<{
        id: string;
        name: string;
        plan_tier: string;
        max_properties: number;
      }>(
        `INSERT INTO tenants (name, plan_tier, max_properties)
         VALUES ($1, 'FREE', 10)
         RETURNING id, name, plan_tier, max_properties`,
        [workspaceName || `${displayName}'s Workspace`]
      );
      const tenant = tenantRes.rows[0];

      const userRes = await client.query<{
        id: string;
        tenant_id: string;
        email: string;
        display_name: string;
        role: string;
        line_user_id: string | null;
      }>(
        `INSERT INTO users (tenant_id, email, password_hash, display_name, role)
         VALUES ($1, $2, $3, $4, 'OWNER')
         RETURNING id, tenant_id, email, display_name, role, line_user_id`,
        [tenant.id, normalizedEmail, passwordHash, displayName]
      );
      const user = userRes.rows[0];

      await client.query("COMMIT");

      const token = signJwt({
        userId: user.id,
        tenantId: tenant.id,
        email: user.email,
        role: user.role,
      });

      return reply.code(201).send({
        token,
        user: {
          id: user.id,
          email: user.email,
          displayName: user.display_name,
          role: user.role,
          lineUserId: user.line_user_id,
        },
        tenant: {
          id: tenant.id,
          name: tenant.name,
          planTier: tenant.plan_tier,
          maxProperties: tenant.max_properties,
        },
      });
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  });

  // Login
  app.post("/api/v1/auth/login", async (request, reply) => {
    const pool = getPool();
    if (!pool) return reply.code(503).send({ error: "Database not configured" });

    const parsed = LoginSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Validation failed", details: parsed.error.flatten() });
    }

    const normalizedEmail = parsed.data.email.toLowerCase();
    const { rows } = await pool.query<{
      id: string;
      tenant_id: string;
      email: string;
      password_hash: string;
      display_name: string;
      role: string;
      line_user_id: string | null;
      tenant_name: string;
      plan_tier: string;
      max_properties: number;
    }>(
      `SELECT u.id, u.tenant_id, u.email, u.password_hash, u.display_name, u.role, u.line_user_id,
              t.name AS tenant_name, t.plan_tier, t.max_properties
       FROM users u
       JOIN tenants t ON t.id = u.tenant_id
       WHERE u.email = $1`,
      [normalizedEmail]
    );

    const row = rows[0];
    if (!row || !(await verifyPassword(parsed.data.password, row.password_hash))) {
      return reply.code(401).send({ error: "อีเมลหรือรหัสผ่านไม่ถูกต้อง" });
    }

    const token = signJwt({
      userId: row.id,
      tenantId: row.tenant_id,
      email: row.email,
      role: row.role,
    });

    return {
      token,
      user: {
        id: row.id,
        email: row.email,
        displayName: row.display_name,
        role: row.role,
        lineUserId: row.line_user_id,
      },
      tenant: {
        id: row.tenant_id,
        name: row.tenant_name,
        planTier: row.plan_tier,
        maxProperties: row.max_properties,
      },
    };
  });

  // Current user & workspace
  app.get("/api/v1/auth/me", { preHandler: requireAuth }, async (request, reply) => {
    const pool = getPool();
    if (!pool) return reply.code(503).send({ error: "Database not configured" });

    const { userId } = request.auth!;
    const { rows } = await pool.query<{
      id: string;
      tenant_id: string;
      email: string;
      display_name: string;
      role: string;
      line_user_id: string | null;
      tenant_name: string;
      plan_tier: string;
      max_properties: number;
    }>(
      `SELECT u.id, u.tenant_id, u.email, u.display_name, u.role, u.line_user_id,
              t.name AS tenant_name, t.plan_tier, t.max_properties
       FROM users u
       JOIN tenants t ON t.id = u.tenant_id
       WHERE u.id = $1`,
      [userId]
    );

    const row = rows[0];
    if (!row) return reply.code(404).send({ error: "User not found" });

    return {
      user: {
        id: row.id,
        email: row.email,
        displayName: row.display_name,
        role: row.role,
        lineUserId: row.line_user_id,
      },
      tenant: {
        id: row.tenant_id,
        name: row.tenant_name,
        planTier: row.plan_tier,
        maxProperties: row.max_properties,
      },
      lineConfigured: Boolean(process.env.LINE_CHANNEL_ACCESS_TOKEN?.trim()),
      storage: getStorageMode(),
    };
  });

  // Change password
  app.post("/api/v1/auth/change-password", { preHandler: requireAuth }, async (request, reply) => {
    const pool = getPool();
    if (!pool) return reply.code(503).send({ error: "Database not configured" });

    const parsed = ChangePasswordSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "รหัสผ่านใหม่ต้องมีอย่างน้อย 8 ตัวอักษร" });
    }

    const { userId } = request.auth!;
    const { rows } = await pool.query<{ password_hash: string }>(
      "SELECT password_hash FROM users WHERE id = $1",
      [userId]
    );
    const current = rows[0];
    if (!current || !(await verifyPassword(parsed.data.currentPassword, current.password_hash))) {
      return reply.code(401).send({ error: "รหัสผ่านปัจจุบันไม่ถูกต้อง" });
    }

    const nextHash = await hashPassword(parsed.data.newPassword);
    await pool.query("UPDATE users SET password_hash = $1 WHERE id = $2", [nextHash, userId]);
    return { changed: true };
  });

  // Update profile (displayName, lineUserId)
  app.patch("/api/v1/auth/profile", { preHandler: requireAuth }, async (request, reply) => {
    const pool = getPool();
    if (!pool) return reply.code(503).send({ error: "Database not configured" });

    const parsed = UpdateProfileSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Validation failed", details: parsed.error.flatten() });
    }

    const { userId } = request.auth!;
    const updates: string[] = [];
    const values: unknown[] = [];

    if (parsed.data.displayName !== undefined) {
      values.push(parsed.data.displayName);
      updates.push(`display_name = $${values.length}`);
    }
    if (parsed.data.lineUserId !== undefined) {
      values.push(parsed.data.lineUserId?.trim() || null);
      updates.push(`line_user_id = $${values.length}`);
    }

    if (updates.length === 0) {
      return reply.code(400).send({ error: "No fields to update" });
    }

    values.push(userId);
    const { rows } = await pool.query<{
      id: string;
      email: string;
      display_name: string;
      role: string;
      line_user_id: string | null;
    }>(
      `UPDATE users SET ${updates.join(", ")} WHERE id = $${values.length}
       RETURNING id, email, display_name, role, line_user_id`,
      values
    );

    const row = rows[0];
    return {
      user: {
        id: row.id,
        email: row.email,
        displayName: row.display_name,
        role: row.role,
        lineUserId: row.line_user_id,
      },
    };
  });

  // Test LINE alert
  app.post("/api/v1/auth/test-line", { preHandler: requireAuth }, async (request, reply) => {
    const pool = getPool();
    if (!pool) return reply.code(503).send({ error: "Database not configured" });

    const { rows } = await pool.query<{ line_user_id: string | null; display_name: string }>(
      "SELECT line_user_id, display_name FROM users WHERE id = $1",
      [request.auth!.userId]
    );
    const user = rows[0];
    const result = await sendLinePushMessage(
      user?.line_user_id,
      `🔔 [MyCondos] ทดสอบการแจ้งเตือนสำเร็จ!\nสวัสดีคุณ ${user?.display_name || "Owner"} ระบบพร้อมแจ้งเตือนเมื่อมี Lead ใหม่หรือโพสต์ใกล้หมดอายุแล้วครับ`
    );
    return result;
  });

  // Seed sample condo portfolio into the authenticated user's own workspace
  app.post("/api/v1/workspace/seed-sample", { preHandler: requireAuth }, async (request, reply) => {
    const { tenantId } = request.auth!;

    const result = await withTenant(tenantId, async (client) => {
      const existing = await client.query<{ count: string }>(
        "SELECT COUNT(*)::text AS count FROM properties WHERE tenant_id = $1",
        [tenantId]
      );
      if (Number(existing.rows[0]?.count ?? 0) > 0) {
        return { seeded: false, message: "Workspace already has properties" };
      }

      const samples = [
        {
          projectName: "Life Asoke Hype",
          building: "A",
          floor: "24",
          unitNo: "2408",
          sizeSqm: 35.5,
          bedrooms: 1,
          bathrooms: 1,
          direction: "เหนือ (วิวเมืองโล่ง)",
          dealType: "BOTH" as const,
          salePrice: 4650000,
          rentPrice: 19500,
          transferFeeTerms: "ค่าโอนคนละครึ่ง / สัญญาเช่าขั้นต่ำ 1 ปี",
          amenities: {
            digitalLock: true,
            washingMachine: true,
            aircon: true,
            nearBtsMrt: true,
            fullyFurnished: true,
          },
        },
        {
          projectName: "Rhythm Ekkamai",
          building: "Main",
          floor: "18",
          unitNo: "1812",
          sizeSqm: 38.0,
          bedrooms: 1,
          bathrooms: 1,
          direction: "ตะวันออก",
          dealType: "RENT" as const,
          salePrice: null,
          rentPrice: 24000,
          transferFeeTerms: "มัดจำ 2 เดือน ล่วงหน้า 1 เดือน",
          amenities: {
            digitalLock: true,
            washingMachine: true,
            aircon: true,
            nearBtsMrt: true,
            parking: true,
            riverOrCityView: true,
          },
        },
      ];

      const insertedIds: string[] = [];
      for (const item of samples) {
        const captions = generateCondoCaptions(item);
        const res = await client.query<{ id: string }>(
          `INSERT INTO properties (
             tenant_id, project_name, building, floor, unit_no, size_sqm,
             bedrooms, bathrooms, direction, deal_type, sale_price, rent_price,
             transfer_fee_terms, status, amenities_json, captions_json
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'ACTIVE',$14,$15)
           RETURNING id`,
          [
            tenantId,
            item.projectName,
            item.building,
            item.floor,
            item.unitNo,
            item.sizeSqm,
            item.bedrooms,
            item.bathrooms,
            item.direction,
            item.dealType,
            item.salePrice,
            item.rentPrice,
            item.transferFeeTerms,
            JSON.stringify(item.amenities),
            JSON.stringify(captions),
          ]
        );
        insertedIds.push(res.rows[0].id);
      }

      // Create sample listings across channels (one active, one expiring soon, one due for repost)
      const listing1 = await client.query<{ id: string }>(
        `INSERT INTO listings (
           tenant_id, property_id, channel_code, external_url, status,
           published_at, expires_at, next_repost_at, last_views_count, repost_count
         ) VALUES (
           $1, $2, 'propertyhub', 'https://propertyhub.in.th/', 'ACTIVE',
           NOW() - INTERVAL '10 days', NOW() + INTERVAL '80 days', NOW() - INTERVAL '1 day', 184, 1
         ) RETURNING id`,
        [tenantId, insertedIds[0]]
      );

      await client.query(
        `INSERT INTO listings (
           tenant_id, property_id, channel_code, external_url, status,
           published_at, expires_at, next_repost_at, last_views_count, repost_count
         ) VALUES (
           $1, $2, 'fb_marketplace', 'https://www.facebook.com/marketplace/', 'EXPIRING_SOON',
           NOW() - INTERVAL '6 days', NOW() + INTERVAL '1 day', NOW(), 342, 2
         )`,
        [tenantId, insertedIds[0]]
      );

      await client.query(
        `INSERT INTO listings (
           tenant_id, property_id, channel_code, external_url, status,
           published_at, expires_at, next_repost_at, last_views_count, repost_count
         ) VALUES (
           $1, $2, 'ddproperty', 'https://www.ddproperty.com/', 'ACTIVE',
           NOW() - INTERVAL '5 days', NOW() + INTERVAL '25 days', NOW() + INTERVAL '2 days', 96, 0
         )`,
        [tenantId, insertedIds[1]]
      );

      // Sample leads
      await client.query(
        `INSERT INTO leads (
           tenant_id, property_id, listing_id, source_channel,
           contact_name, contact_phone, contact_line, message, stage
         ) VALUES
         ($1, $2, $3, 'propertyhub', 'คุณนัท (สนใจเช่า)', '089-555-1234', '@nut_bkk', 'สนใจนัดดูห้องวันเสาร์ช่วงบ่ายครับ ห้องยังว่างไหมครับ', 'NEW'),
         ($1, $4, NULL, 'fb_marketplace', 'คุณแอน', '081-222-9876', '@ann_ekkamai', 'ขอทราบรายละเอียดสัญญาเช่าและสิทธิ์จอดรถค่ะ', 'CONTACTED')`,
        [tenantId, insertedIds[0], listing1.rows[0].id, insertedIds[1]]
      );

      return { seeded: true, propertiesCreated: insertedIds.length };
    });

    return reply.code(201).send(result);
  });
}
