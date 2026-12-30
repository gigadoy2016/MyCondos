import { z } from "zod";

export const DealTypeSchema = z.enum(["SALE", "RENT", "BOTH"]);
export const PropertyStatusSchema = z.enum(["DRAFT", "ACTIVE", "SOLD", "RENTED", "ARCHIVED"]);
export const ListingStatusSchema = z.enum([
  "DRAFT",
  "SCHEDULED",
  "ACTIVE",
  "EXPIRING_SOON",
  "EXPIRED",
  "REPOST_PENDING",
  "PAUSED",
  "CLOSED",
]);
export const LeadStageSchema = z.enum([
  "NEW",
  "CONTACTED",
  "VIEWING_SCHEDULED",
  "NEGOTIATING",
  "WON",
  "LOST",
]);

export const PlatformCodeSchema = z.enum([
  "propertyhub",
  "ddproperty",
  "livinginsider",
  "fb_marketplace",
  "fb_group",
  "kaidee",
  "dotproperty",
  "thaihometown",
  "tooktee",
  "hipflat",
]);

export const RegisterSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(8).max(128),
  displayName: z.string().trim().min(1).max(120),
  workspaceName: z.string().trim().min(1).max(150).optional(),
}).strict();

export const LoginSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(1).max(128),
}).strict();

export const UpdateProfileSchema = z.object({
  displayName: z.string().trim().min(1).max(120).optional(),
  lineUserId: z.string().trim().max(100).nullable().optional(),
}).strict();

export const CreatePropertySchema = z.object({
  projectName: z.string().trim().min(2).max(200),
  building: z.string().trim().max(50).optional(),
  floor: z.string().trim().max(20).optional(),
  unitNo: z.string().trim().max(50).optional(),
  sizeSqm: z.number().positive().max(2000),
  bedrooms: z.number().int().min(0).max(20).default(1),
  bathrooms: z.number().int().min(1).max(20).default(1),
  direction: z.string().trim().max(50).optional(),
  dealType: DealTypeSchema.default("SALE"),
  salePrice: z.number().nonnegative().optional(),
  rentPrice: z.number().nonnegative().optional(),
  transferFeeTerms: z.string().trim().max(200).optional(),
  status: PropertyStatusSchema.default("ACTIVE"),
  amenities: z.record(z.boolean()).default({}),
  captions: z.record(z.string()).default({}),
}).strict();

export const UpdatePropertySchema = CreatePropertySchema.partial().extend({
  closeActiveListings: z.boolean().optional(),
}).strict();

export const CreateListingSchema = z.object({
  propertyId: z.string().uuid(),
  channelCode: PlatformCodeSchema,
  externalUrl: z.string().trim().url().optional().or(z.literal("")),
  externalListingId: z.string().trim().max(120).optional(),
  status: ListingStatusSchema.default("ACTIVE"),
  expiresAt: z.string().datetime().optional(),
  nextRepostAt: z.string().datetime().optional(),
  lastViewsCount: z.number().int().nonnegative().optional(),
}).strict();

export const UpdateListingSchema = z.object({
  externalUrl: z.string().trim().url().nullable().optional().or(z.literal("")),
  externalListingId: z.string().trim().max(120).nullable().optional(),
  status: ListingStatusSchema.optional(),
  expiresAt: z.string().datetime().nullable().optional(),
  nextRepostAt: z.string().datetime().nullable().optional(),
  lastViewsCount: z.number().int().nonnegative().optional(),
}).strict();

export const RepostListingSchema = z.object({
  action: z.enum(["PUBLISH", "RENEW", "REPOST", "CLOSE"]).default("REPOST"),
  mode: z.enum(["AUTO", "ASSISTED"]).default("ASSISTED"),
  note: z.string().trim().max(500).optional(),
  externalUrl: z.string().trim().url().optional().or(z.literal("")),
}).strict();

export const CreateLeadSchema = z.object({
  propertyId: z.string().uuid().optional(),
  listingId: z.string().uuid().optional(),
  sourceChannel: z.string().trim().min(1).max(60),
  contactName: z.string().trim().max(120).optional(),
  contactPhone: z.string().trim().max(40).optional(),
  contactLine: z.string().trim().max(80).optional(),
  contactEmail: z.string().trim().email().optional().or(z.literal("")),
  message: z.string().trim().max(2000).optional(),
  viewingAt: z.string().datetime().optional(),
}).strict();

export const UpdateLeadSchema = z.object({
  stage: LeadStageSchema.optional(),
  propertyId: z.string().uuid().nullable().optional(),
  listingId: z.string().uuid().nullable().optional(),
  contactName: z.string().trim().max(120).nullable().optional(),
  contactPhone: z.string().trim().max(40).nullable().optional(),
  contactLine: z.string().trim().max(80).nullable().optional(),
  contactEmail: z.string().trim().email().nullable().optional().or(z.literal("")),
  message: z.string().trim().max(2000).nullable().optional(),
  viewingAt: z.string().datetime().nullable().optional(),
}).strict();

export type RegisterInput = z.infer<typeof RegisterSchema>;
export type LoginInput = z.infer<typeof LoginSchema>;
export type UpdateProfileInput = z.infer<typeof UpdateProfileSchema>;
export type CreatePropertyInput = z.infer<typeof CreatePropertySchema>;
export type UpdatePropertyInput = z.infer<typeof UpdatePropertySchema>;
export type CreateListingInput = z.infer<typeof CreateListingSchema>;
export type UpdateListingInput = z.infer<typeof UpdateListingSchema>;
export type RepostListingInput = z.infer<typeof RepostListingSchema>;
export type CreateLeadInput = z.infer<typeof CreateLeadSchema>;
export type UpdateLeadInput = z.infer<typeof UpdateLeadSchema>;
export type PropertyStatus = z.infer<typeof PropertyStatusSchema>;
export type ListingStatus = z.infer<typeof ListingStatusSchema>;
export type LeadStage = z.infer<typeof LeadStageSchema>;
export type PlatformCode = z.infer<typeof PlatformCodeSchema>;
export type DealType = z.infer<typeof DealTypeSchema>;
