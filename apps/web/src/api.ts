const API_BASE = (import.meta.env.VITE_API_URL || "http://localhost:8080").replace(/\/+$/, "");
const TOKEN_KEY = "mycondos_auth_token";

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export function getApiBaseUrl(): string {
  return API_BASE;
}

export function resolveFullMediaUrl(url: string | null | undefined): string {
  if (!url) return "";
  if (url.startsWith("http://") || url.startsWith("https://")) return url;
  return `${API_BASE}${url.startsWith("/") ? "" : "/"}${url}`;
}

export interface UserInfo {
  id: string;
  email: string;
  displayName: string;
  role: string;
  lineUserId: string | null;
}

export interface TenantInfo {
  id: string;
  name: string;
  planTier: string;
  maxProperties: number;
}

export interface HealthResponse {
  status: string;
  service: string;
  db: {
    configured: boolean;
    connected: boolean;
    database?: string;
    latencyMs?: number;
    error?: string;
  };
  storage?: {
    mode: "supabase" | "local";
    bucket?: string;
  };
  timestamp: string;
}

export interface MediaItem {
  id: string;
  propertyId: string;
  objectKey: string;
  url: string;
  mediaType: string;
  roomZone: string;
  isCover: boolean;
  hasWatermark: boolean;
  sortOrder: number;
  createdAt: string;
}

export interface ChannelItem {
  code: string;
  display_name: string;
  portal_url: string;
  default_expiry_days: number | null;
  recommended_repost_days: number;
  integration_mode: string;
}

export interface PropertyItem {
  id: string;
  projectName: string;
  building: string | null;
  floor: string | null;
  unitNo: string | null;
  sizeSqm: number;
  bedrooms: number;
  bathrooms: number;
  direction: string | null;
  dealType: "SALE" | "RENT" | "BOTH";
  salePrice: number | null;
  rentPrice: number | null;
  transferFeeTerms: string | null;
  driveFolderUrl: string | null;
  status: "DRAFT" | "ACTIVE" | "SOLD" | "RENTED" | "ARCHIVED";
  amenities: Record<string, boolean>;
  captions: Record<string, string>;
  activeListingsCount: number;
  totalListingsCount: number;
  totalViews: number;
  leadsCount: number;
  mediaCount: number;
  coverUrl: string | null;
  createdAt: string;
}

export interface ListingItem {
  id: string;
  propertyId: string;
  projectName: string;
  unitNo: string | null;
  channelCode: string;
  channelName: string;
  portalUrl: string;
  defaultExpiryDays: number | null;
  recommendedRepostDays: number;
  externalUrl: string | null;
  externalListingId: string | null;
  status: string;
  publishedAt: string | null;
  expiresAt: string | null;
  nextRepostAt: string | null;
  lastViewsCount: number;
  repostCount: number;
}

export interface LeadItem {
  id: string;
  propertyId: string | null;
  projectName: string | null;
  unitNo: string | null;
  listingId: string | null;
  sourceChannel: string;
  contactName: string | null;
  contactPhone: string | null;
  contactLine: string | null;
  contactEmail: string | null;
  message: string | null;
  stage: "NEW" | "CONTACTED" | "VIEWING_SCHEDULED" | "NEGOTIATING" | "WON" | "LOST";
  viewingAt: string | null;
  alertSentAt: string | null;
  createdAt: string;
}

export interface DashboardSummary {
  totalProperties: number;
  activeProperties: number;
  closedProperties: number;
  activeListings: number;
  expiringSoonListings: number;
  totalViews: number;
  newLeadsCount: number;
  totalLeadsCount: number;
  viewingScheduledCount: number;
  actionQueue: {
    listings: Array<{
      id: string;
      projectName: string;
      channelCode: string;
      channelName: string;
      portalUrl: string;
      externalUrl: string | null;
      status: string;
      expiresAt: string | null;
      nextRepostAt: string | null;
    }>;
    newLeads: Array<{
      id: string;
      projectName: string | null;
      sourceChannel: string;
      contactName: string | null;
      contactPhone: string | null;
      contactLine: string | null;
      message: string | null;
      createdAt: string;
    }>;
  };
  channelPerformance: Array<{
    channelCode: string;
    channelName: string;
    listingsCount: number;
    totalViews: number;
    leadsCount: number;
  }>;
  dbConnected: boolean;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    ...(options.body ? { "Content-Type": "application/json" } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers as Record<string, string> | undefined),
  };

  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};

  if (!res.ok) {
    if (res.status === 401 && token && !path.startsWith("/api/v1/auth/login")) {
      setStoredToken(null);
    }
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data as T;
}

export const api = {
  health: () => request<HealthResponse>("/health"),
  channels: () => request<{ channels: ChannelItem[] }>("/api/v1/channels"),

  register: (body: { email: string; password: string; displayName: string; workspaceName?: string }) =>
    request<{ token: string; user: UserInfo; tenant: TenantInfo }>("/api/v1/auth/register", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  login: (body: { email: string; password: string }) =>
    request<{ token: string; user: UserInfo; tenant: TenantInfo }>("/api/v1/auth/login", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  me: () =>
    request<{
      user: UserInfo;
      tenant: TenantInfo;
      lineConfigured: boolean;
      storage?: { mode: "supabase" | "local"; bucket?: string };
    }>("/api/v1/auth/me"),

  changePassword: (body: { currentPassword: string; newPassword: string }) =>
    request<{ changed: boolean }>("/api/v1/auth/change-password", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  updateProfile: (body: { displayName?: string; lineUserId?: string | null }) =>
    request<{ user: UserInfo }>("/api/v1/auth/profile", {
      method: "PATCH",
      body: JSON.stringify(body),
    }),

  testLine: () =>
    request<{ sent: boolean; channel: string; reason?: string }>("/api/v1/auth/test-line", {
      method: "POST",
    }),

  seedSample: () =>
    request<{ seeded: boolean; propertiesCreated?: number; message?: string }>(
      "/api/v1/workspace/seed-sample",
      { method: "POST" }
    ),

  dashboardSummary: () => request<DashboardSummary>("/api/v1/dashboard/summary"),

  listProperties: () => request<{ properties: PropertyItem[] }>("/api/v1/properties"),
  createProperty: (body: Record<string, unknown>) =>
    request<{ property: PropertyItem }>("/api/v1/properties", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateProperty: (id: string, body: Record<string, unknown>) =>
    request<{ property: PropertyItem; closedListingsCount: number }>(`/api/v1/properties/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  deleteProperty: (id: string) =>
    request<{ deleted: boolean }>(`/api/v1/properties/${id}`, { method: "DELETE" }),

  listMedia: (propertyId: string) =>
    request<{ media: MediaItem[]; storage: { mode: "supabase" | "local"; bucket?: string } }>(
      `/api/v1/properties/${propertyId}/media`
    ),
  uploadMedia: (
    propertyId: string,
    body: {
      filename: string;
      contentType: "image/jpeg" | "image/png" | "image/webp";
      dataBase64: string;
      roomZone?: string;
      isCover?: boolean;
      hasWatermark?: boolean;
    }
  ) =>
    request<{ media: MediaItem }>(`/api/v1/properties/${propertyId}/media`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateMedia: (
    propertyId: string,
    mediaId: string,
    body: { roomZone?: string; isCover?: boolean; hasWatermark?: boolean }
  ) =>
    request<{ media: MediaItem }>(`/api/v1/properties/${propertyId}/media/${mediaId}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  reorderMedia: (propertyId: string, orderedIds: string[]) =>
    request<{ media: MediaItem[] }>(`/api/v1/properties/${propertyId}/media/reorder`, {
      method: "PUT",
      body: JSON.stringify({ orderedIds }),
    }),
  deleteMedia: (propertyId: string, mediaId: string) =>
    request<{ deleted: boolean }>(`/api/v1/properties/${propertyId}/media/${mediaId}`, {
      method: "DELETE",
    }),

  listListings: () => request<{ listings: ListingItem[] }>("/api/v1/listings"),
  createListing: (body: Record<string, unknown>) =>
    request<{ listing: ListingItem }>("/api/v1/listings", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateListing: (id: string, body: Record<string, unknown>) =>
    request<{ listing: ListingItem }>(`/api/v1/listings/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  repostListing: (id: string, body: Record<string, unknown> = {}) =>
    request<{ listing: ListingItem }>(`/api/v1/listings/${id}/repost`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  deleteListing: (id: string) =>
    request<{ deleted: boolean }>(`/api/v1/listings/${id}`, { method: "DELETE" }),

  listLeads: () => request<{ leads: LeadItem[] }>("/api/v1/leads"),
  createLead: (body: Record<string, unknown>) =>
    request<{ lead: LeadItem; notification: { sent: boolean; reason?: string } }>("/api/v1/leads", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateLead: (id: string, body: Record<string, unknown>) =>
    request<{ lead: LeadItem }>(`/api/v1/leads/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  deleteLead: (id: string) =>
    request<{ deleted: boolean }>(`/api/v1/leads/${id}`, { method: "DELETE" }),
};
