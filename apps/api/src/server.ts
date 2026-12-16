import "dotenv/config";
import Fastify from "fastify";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";

const app = Fastify({ logger: true });

await app.register(helmet);
await app.register(cors, { origin: true });

// Health Check (Cloud Run readiness)
app.get("/health", async () => ({
  status: "ok",
  service: "mycondos-api",
  timestamp: new Date().toISOString(),
}));

// Starter Dashboard KPI Summary (Phase 1 stub -> wire to PostgreSQL next)
app.get("/api/v1/dashboard/summary", async () => ({
  totalProperties: 0,
  activeListings: 0,
  expiringSoonListings: 0,
  newLeadsCount: 0,
  message: "MyCondos API ready — connect DATABASE_URL to enable live data",
}));

// Cloud Scheduler Cron Hook: Check Expiring Listings & Repost Queue
app.post("/api/v1/cron/check-expiry", async (request, reply) => {
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret && request.headers["x-cron-secret"] !== cronSecret) {
    return reply.code(401).send({ error: "Unauthorized cron trigger" });
  }
  return {
    checkedAt: new Date().toISOString(),
    expiringSoonDetected: 0,
    repostNotificationsQueued: 0,
  };
});

const port = Number(process.env.PORT || 8080);
await app.listen({ port, host: "0.0.0.0" });
