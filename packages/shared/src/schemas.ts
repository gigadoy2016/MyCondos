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

export const CreatePropertySchema = z.object({
  projectName: z.string().min(2).max(200),
  building: z.string().max(50).optional(),
  floor: z.string().max(20).optional(),
  unitNo: z.string().max(50).optional(),
  sizeSqm: z.number().positive().max(2000),
  bedrooms: z.number().int().min(0).max(20).default(1),
  bathrooms: z.number().int().min(1).max(20).default(1),
  direction: z.string().max(50).optional(),
  dealType: DealTypeSchema.default("SALE"),
  salePrice: z.number().nonnegative().optional(),
  rentPrice: z.number().nonnegative().optional(),
  transferFeeTerms: z.string().max(200).optional(),
  amenities: z.record(z.boolean()).default({}),
  captions: z.record(z.string()).default({}),
}).strict();

export const CreateListingSchema = z.object({
  propertyId: z.string().uuid(),
  channelCode: PlatformCodeSchema,
  externalUrl: z.string().url().optional(),
  externalListingId: z.string().max(120).optional(),
  status: ListingStatusSchema.default("DRAFT"),
  expiresAt: z.string().datetime().optional(),
  nextRepostAt: z.string().datetime().optional(),
}).strict();

export const CreateLeadSchema = z.object({
  propertyId: z.string().uuid().optional(),
  listingId: z.string().uuid().optional(),
  sourceChannel: z.string().min(1).max(60),
  contactName: z.string().max(120).optional(),
  contactPhone: z.string().max(40).optional(),
  contactLine: z.string().max(80).optional(),
  contactEmail: z.string().email().optional(),
  message: z.string().max(2000).optional(),
}).strict();

export type CreatePropertyInput = z.infer<typeof CreatePropertySchema>;
export type CreateListingInput = z.infer<typeof CreateListingSchema>;
export type CreateLeadInput = z.infer<typeof CreateLeadSchema>;
export type ListingStatus = z.infer<typeof ListingStatusSchema>;
export type LeadStage = z.infer<typeof LeadStageSchema>;
export type PlatformCode = z.infer<typeof PlatformCodeSchema>;
