-- ============================================================================
-- MyCondos Multi-Tenant SaaS PostgreSQL Schema (Phase 1)
-- Compatible with PostgreSQL 16+ (Local Docker, Supabase Free, Neon, GCP Cloud SQL)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Tenants (SaaS Workspace Isolation)
CREATE TABLE IF NOT EXISTS tenants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(150) NOT NULL,
  plan_tier VARCHAR(20) NOT NULL DEFAULT 'FREE' CHECK (plan_tier IN ('FREE', 'PRO', 'AGENCY')),
  max_properties INT NOT NULL DEFAULT 10,
  status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Users
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name VARCHAR(120) NOT NULL,
  role VARCHAR(20) NOT NULL DEFAULT 'OWNER' CHECK (role IN ('OWNER', 'AGENT', 'MEMBER', 'ADMIN')),
  fcm_device_tokens TEXT[] NOT NULL DEFAULT '{}',
  line_user_id VARCHAR(100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Properties (Single Source of Truth per Condo Unit)
CREATE TABLE IF NOT EXISTS properties (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_name VARCHAR(200) NOT NULL,
  building VARCHAR(50),
  floor VARCHAR(20),
  unit_no VARCHAR(50),
  size_sqm NUMERIC(8,2) NOT NULL,
  bedrooms INT NOT NULL DEFAULT 1,
  bathrooms INT NOT NULL DEFAULT 1,
  direction VARCHAR(50),
  deal_type VARCHAR(10) NOT NULL DEFAULT 'SALE' CHECK (deal_type IN ('SALE', 'RENT', 'BOTH')),
  sale_price NUMERIC(14,2),
  rent_price NUMERIC(12,2),
  transfer_fee_terms VARCHAR(200),
  drive_folder_url TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('DRAFT', 'ACTIVE', 'SOLD', 'RENTED', 'ARCHIVED')),
  amenities_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  captions_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Property Media (Images & Videos)
CREATE TABLE IF NOT EXISTS property_media (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  property_id UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  object_key TEXT NOT NULL,
  media_type VARCHAR(10) NOT NULL DEFAULT 'IMAGE' CHECK (media_type IN ('IMAGE', 'VIDEO')),
  room_zone VARCHAR(40),
  is_cover BOOLEAN NOT NULL DEFAULT FALSE,
  has_watermark BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Platform Channels (Master Reference Table)
CREATE TABLE IF NOT EXISTS platform_channels (
  code VARCHAR(40) PRIMARY KEY,
  display_name VARCHAR(100) NOT NULL,
  portal_url TEXT NOT NULL,
  default_expiry_days INT,
  recommended_repost_days INT NOT NULL DEFAULT 7,
  integration_mode VARCHAR(20) NOT NULL DEFAULT 'ASSISTED' CHECK (integration_mode IN ('OFFICIAL_API', 'ASSISTED'))
);

INSERT INTO platform_channels (code, display_name, portal_url, default_expiry_days, recommended_repost_days, integration_mode) VALUES
  ('propertyhub',    'PropertyHub',          'https://propertyhub.in.th/',                      90,  7, 'ASSISTED'),
  ('ddproperty',     'DDproperty',           'https://www.ddproperty.com/',                     30,  7, 'ASSISTED'),
  ('livinginsider',  'LivingInsider',        'https://www.livinginsider.com/',                  60,  7, 'ASSISTED'),
  ('fb_marketplace', 'Facebook Marketplace', 'https://www.facebook.com/marketplace/',            7,  7, 'ASSISTED'),
  ('fb_group',       'Facebook Groups',      'https://www.facebook.com/groups/',                 7,  5, 'ASSISTED'),
  ('kaidee',         'Kaidee Property',      'https://property.kaidee.com/',                    30,  7, 'ASSISTED'),
  ('dotproperty',    'DotProperty',          'https://www.dotproperty.co.th/',                  60, 14, 'ASSISTED'),
  ('thaihometown',   'Thaihometown',         'https://www.thaihometown.com/',                  NULL, 14, 'ASSISTED'),
  ('tooktee',        'Tooktee',              'https://www.tooktee.com/',                       NULL, 14, 'ASSISTED'),
  ('hipflat',        'Hipflat',              'https://www.hipflat.co.th/',                      60, 14, 'ASSISTED')
ON CONFLICT (code) DO NOTHING;

-- 6. Listings (Cross-Posted Ads per Channel)
CREATE TABLE IF NOT EXISTS listings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  property_id UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  channel_code VARCHAR(40) NOT NULL REFERENCES platform_channels(code),
  external_url TEXT,
  external_listing_id VARCHAR(120),
  status VARCHAR(20) NOT NULL DEFAULT 'DRAFT' CHECK (
    status IN ('DRAFT', 'SCHEDULED', 'ACTIVE', 'EXPIRING_SOON', 'EXPIRED', 'REPOST_PENDING', 'PAUSED', 'CLOSED')
  ),
  published_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  next_repost_at TIMESTAMPTZ,
  last_views_count INT NOT NULL DEFAULT 0,
  repost_count INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Repost & Renewal Logs
CREATE TABLE IF NOT EXISTS repost_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  listing_id UUID NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  action VARCHAR(20) NOT NULL CHECK (action IN ('PUBLISH', 'RENEW', 'REPOST', 'CLOSE')),
  mode VARCHAR(20) NOT NULL DEFAULT 'ASSISTED' CHECK (mode IN ('AUTO', 'ASSISTED')),
  status VARCHAR(20) NOT NULL DEFAULT 'SUCCESS',
  note TEXT,
  executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. Leads (Unified Inquiry Inbox & Mini-CRM)
CREATE TABLE IF NOT EXISTS leads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  property_id UUID REFERENCES properties(id) ON DELETE SET NULL,
  listing_id UUID REFERENCES listings(id) ON DELETE SET NULL,
  source_channel VARCHAR(60) NOT NULL,
  contact_name VARCHAR(120),
  contact_phone VARCHAR(40),
  contact_line VARCHAR(80),
  contact_email VARCHAR(255),
  message TEXT,
  stage VARCHAR(25) NOT NULL DEFAULT 'NEW' CHECK (
    stage IN ('NEW', 'CONTACTED', 'VIEWING_SCHEDULED', 'NEGOTIATING', 'WON', 'LOST')
  ),
  viewing_at TIMESTAMPTZ,
  alert_sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. Daily Listing Metrics (For Dashboard & Reports)
CREATE TABLE IF NOT EXISTS listing_metrics_daily (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  listing_id UUID NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  metric_date DATE NOT NULL,
  views_count INT NOT NULL DEFAULT 0,
  inquiries_count INT NOT NULL DEFAULT 0,
  clicks_count INT NOT NULL DEFAULT 0,
  UNIQUE (listing_id, metric_date)
);

-- Indexes for fast Dashboard & Scheduler queries
CREATE INDEX IF NOT EXISTS idx_properties_tenant ON properties(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_listings_tenant_status ON listings(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_listings_expiry ON listings(expires_at) WHERE status IN ('ACTIVE', 'EXPIRING_SOON');
CREATE INDEX IF NOT EXISTS idx_listings_next_repost ON listings(next_repost_at) WHERE status = 'ACTIVE';
CREATE INDEX IF NOT EXISTS idx_leads_tenant_stage ON leads(tenant_id, stage, created_at DESC);

-- Enable Row-Level Security (RLS) for Multi-Tenant SaaS isolation
ALTER TABLE properties ENABLE ROW LEVEL SECURITY;
ALTER TABLE property_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE listings ENABLE ROW LEVEL SECURITY;
ALTER TABLE repost_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE listing_metrics_daily ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation_properties ON properties;
CREATE POLICY tenant_isolation_properties ON properties
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS tenant_isolation_media ON property_media;
CREATE POLICY tenant_isolation_media ON property_media
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS tenant_isolation_listings ON listings;
CREATE POLICY tenant_isolation_listings ON listings
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS tenant_isolation_repost_logs ON repost_logs;
CREATE POLICY tenant_isolation_repost_logs ON repost_logs
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS tenant_isolation_leads ON leads;
CREATE POLICY tenant_isolation_leads ON leads
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS tenant_isolation_metrics ON listing_metrics_daily;
CREATE POLICY tenant_isolation_metrics ON listing_metrics_daily
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);
