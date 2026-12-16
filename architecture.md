# เอกสารสถาปัตยกรรมทางเทคนิคและฐานข้อมูล (Technical Architecture & Schema)
**โปรเจค:** **MyCondos** (Multi-Tenant SaaS · Mobile App + Web App)  
**เป้าหมายช่วงเริ่มต้น:** ต้นทุน **0 บาท/เดือน** บน Google Cloud & Free-Tier Services และพร้อมขยายเป็น Public SaaS โดยไม่ต้องเปลี่ยนโครงสร้างโค้ด

---

## 1. สรุป Tech Stack ที่ยืนยันแล้ว (Confirmed Stack)

| Layer | เทคโนโลยีที่เลือกใช้ | Hosting / Service (Free Tier) | หมายเหตุการขยายเป็น SaaS |
| :--- | :--- | :--- | :--- |
| **Mobile App** | **React Native (Expo · TypeScript)** | Expo EAS Build + **Firebase Cloud Messaging (FCM ฟรี 100%)** | แชร์ Types & Zod Schemas กับ Web และ Backend ได้ |
| **Web App** | **React + Vite + TypeScript + Tailwind CSS** | **Firebase Hosting** (Always Free) | Dashboard, Post Matrix, Reports |
| **Backend API** | **Node.js (LTS · TypeScript) + Fastify + Prisma/Drizzle** | **Google Cloud Run** (Always Free: 2M req/เดือน) | Stateless Container Scale อัตโนมัติ |
| **Database** | **PostgreSQL 16+** (พร้อม Row-Level Security) | **Supabase Free** (หรือ Neon) | โตแล้วสลับไป **GCP Cloud SQL** แค่เปลี่ยน `DATABASE_URL` |
| **Scheduler / Cron** | Node.js Internal Endpoints | **Google Cloud Scheduler** (Always Free: 3 Jobs) | จับวันหมดอายุ, รอบรีโพสต์, ดึง Lead อีเมล |
| **Media Storage** | S3-Compatible Object Storage | **Cloudflare R2** (ฟรี 10 GB + ฟรี Egress) / Supabase Storage | เก็บรูปคอนโด + Thumbnail แยกแบบมี/ไม่มีลายน้ำ |
| **Alert & Notification** | **FCM Push Notification** + **LINE Messaging API** | ฟรี | เด้งแจ้งเตือนมือถือทันทีเมื่อมีคนสนใจ หรือโพสต์ใกล้หมดอายุ |

---

## 2. แผนผังสถาปัตยกรรมระบบ (System Architecture Diagram)

```mermaid
flowchart TB
    subgraph Clients["Client Applications (Shared TypeScript Types)"]
        Mobile["📱 Mobile App\nReact Native (Expo)\nPush Alerts · Quick Repost · Mini-CRM"]
        Web["💻 Web App\nReact (Vite) on Firebase Hosting\nDashboard · Post Matrix · Reports"]
    end

    subgraph GCP["Google Cloud Platform (Free Tier Core)"]
        CR["⚡ Cloud Run\nNode.js (TypeScript) + Fastify API"]
        CS["⏰ Cloud Scheduler\nExpiry Check · Repost Trigger · Lead Sync"]
        FCM["🔔 Firebase Cloud Messaging\nReal-Time Push Notifications"]
    end

    subgraph Data["Data & Media Layer"]
        PG[("🐘 PostgreSQL (RLS Multi-Tenant)\nSupabase / Neon Free ➔ GCP Cloud SQL")]
        R2[("🖼️ Object Storage\nCloudflare R2 / Supabase Storage")]
    end

    subgraph External["External Channels & Lead Sources"]
        Email["📧 Gmail / IMAP Inbox\nPortal Lead & Expiry Emails"]
        Portals["🏢 Property Portals & Social\nPropertyHub · DDproperty · FB · Kaidee"]
    end

    Mobile <--> CR
    Web <--> CR
    CS --> CR
    CR <--> PG
    CR <--> R2
    CR --> FCM --> Mobile
    Email --> CR
    CR <--> Portals
```

---

## 3. โครงสร้างฐานข้อมูล PostgreSQL (Multi-Tenant SaaS Schema)

ทุกตารางหลักมี `tenant_id (UUID)` และเปิด **Row-Level Security (RLS)** เพื่อแยกข้อมูลของเจ้าของห้อง/เอเจนต์แต่ละรายอย่างเด็ดขาด:

1. **`tenants`** (รองรับ SaaS Multi-Tenant):
   - `id (UUIDv7)`, `name`, `plan_tier (FREE | PRO | AGENCY)`, `max_properties`, `status`, `created_at`
2. **`users`**:
   - `id (UUIDv7)`, `tenant_id`, `email`, `password_hash (Argon2id)`, `role (OWNER | AGENT | MEMBER | ADMIN)`, `fcm_device_tokens (TEXT[])`, `line_user_id`
3. **`properties`** (Single Source of Truth ของแต่ละห้อง):
   - `id (UUIDv7)`, `tenant_id`, `project_name`, `building`, `floor`, `unit_no`, `size_sqm`, `bedrooms`, `bathrooms`, `direction`
   - `deal_type (SALE | RENT | BOTH)`, `sale_price`, `rent_price`, `transfer_fee_terms`, `status (ACTIVE | SOLD | RENTED | DRAFT)`
   - `amenities_json (JSONB)` *(Digital Lock, เครื่องซักผ้า, แอร์, วิว, สิทธิ์จอดรถ ฯลฯ)*
   - `captions_json (JSONB)` *(เก็บแคปชันหลายเวอร์ชัน: `portal_th`, `portal_en`, `fb_marketplace`, `fb_group`, `agent_brief`)*
4. **`property_media`** (คลังรูปภาพ/วิดีโอ):
   - `id (UUIDv7)`, `tenant_id`, `property_id`, `object_key`, `media_type (IMAGE | VIDEO)`, `room_zone`, `is_cover`, `has_watermark`, `sort_order`, `created_at`
5. **`platform_channels`** (ตาราง Master ของแต่ละเว็บ/โซเชียล):
   - `code (propertyhub | ddproperty | fb_marketplace | fb_group | kaidee | dotproperty | thaihometown | tooktee)`
   - `default_expiry_days (INT)`, `recommended_repost_days (INT)`, `integration_mode (OFFICIAL_API | ASSISTED)`
6. **`listings`** (โพสต์จริงที่กระจายอยู่แต่ละแพลตฟอร์ม):
   - `id (UUIDv7)`, `tenant_id`, `property_id`, `channel_code`, `external_url`, `external_listing_id`
   - `status (DRAFT | SCHEDULED | ACTIVE | EXPIRING_SOON | EXPIRED | REPOST_PENDING | PAUSED | CLOSED)`
   - `published_at`, `expires_at`, `next_repost_at`, `last_views_count`, `repost_count`
7. **`repost_logs`** (ประวัติการโพสต์/ต่ออายุ/รีโพสต์):
   - `id`, `tenant_id`, `listing_id`, `action (PUBLISH | RENEW | REPOST | CLOSE)`, `mode (AUTO | ASSISTED)`, `status`, `executed_at`, `note`
8. **`leads`** (ผู้สนใจทักมาจากทุกช่องทาง — Unified Inbox & Mini-CRM):
   - `id (UUIDv7)`, `tenant_id`, `property_id`, `listing_id`, `source_channel`
   - `contact_name`, `contact_phone`, `contact_line`, `contact_email`, `message`
   - `stage (NEW | CONTACTED | VIEWING_SCHEDULED | NEGOTIATING | WON | LOST)`
   - `viewing_at`, `alert_sent_at`, `created_at`
9. **`listing_metrics_daily`** (เก็บสถิติรายวันสำหรับกราฟ Dashboard & รายงานผล):
   - `id`, `tenant_id`, `listing_id`, `metric_date`, `views_count`, `inquiries_count`, `clicks_count`

---

## 4. โครงสร้าง Monorepo ที่แนะนำ (`D:\06_Project\04_MyCondo`)

```text
D:\06_Project\04_MyCondo\
├── packages/
│   └── shared/                 # Zod Schemas, Types, Platform Rules, Caption Templates
├── apps/
│   ├── api/                    # Node.js (TypeScript) + Fastify + Prisma/Drizzle
│   │   ├── src/
│   │   │   ├── modules/
│   │   │   │   ├── auth/       # JWT + Tenant Context
│   │   │   │   ├── properties/ # จัดการห้อง + Multi-Caption + Media
│   │   │   │   ├── listings/   # Post Management + Repost Scheduler
│   │   │   │   ├── connectors/ # Adapter แยกตามแพลตฟอร์ม (API / Assisted)
│   │   │   │   ├── leads/      # Email/Webhook Lead Parser + FCM/LINE Alerts
│   │   │   │   └── analytics/  # Dashboard KPIs & Performance Reports
│   │   └── prisma/             # PostgreSQL Schema & Migrations
│   ├── web/                    # React + Vite + Tailwind (Firebase Hosting)
│   └── mobile/                 # React Native (Expo) + FCM Push
├── docker-compose.yml          # PostgreSQL 16 สำหรับ Local Dev
├── requirement.md              # Product & Functional Requirements
├── architecture.md             # เอกสารสถาปัตยกรรมฉบับนี้
└── selling_channels.md         # ช่องทางลงประกาศจริงในไทย
```
