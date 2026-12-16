# MyCondos

Multi-tenant SaaS platform (**Mobile App + Web App**) that helps condo owners (5–10+ units) and agents cross-post listings, track views & expiry dates, auto-schedule reposts, and get real-time lead alerts.

## Tech Stack (Free-Tier Ready ➔ Public SaaS)
- **Backend API:** Node.js (TypeScript) + Fastify on **Google Cloud Run** + **Cloud Scheduler**
- **Database:** **PostgreSQL 16+** with Row-Level Security (Supabase/Neon Free ➔ GCP Cloud SQL)
- **Web App:** React + Vite + TypeScript on **Firebase Hosting**
- **Mobile App:** React Native (**Expo**) + **Firebase Cloud Messaging (FCM)**
- **Shared Package:** Zod schemas & TypeScript types (`packages/shared`)

## Documentation
- Product & Functional Requirements: [requirement.md](./requirement.md)
- Technical Architecture & PostgreSQL Schema: [architecture.md](./architecture.md)
- Thai Condo Selling Channels Tracker: [selling_channels.md](./selling_channels.md)

## Quick Start (Local Development)
```bash
# 1. Start local PostgreSQL 16 (auto-loads apps/api/db/schema.sql)
npm run db:up

# 2. Install workspace dependencies
npm install

# 3. Copy API environment template
cp apps/api/.env.example apps/api/.env

# 4. Run services
npm run dev:api     # http://localhost:8080/health
npm run dev:web     # http://localhost:5173
npm run dev:mobile  # Expo Dev Server
```
