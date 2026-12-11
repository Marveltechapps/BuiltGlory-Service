import { z } from "zod";
import { DOCUMENT_PURPOSES } from "../../constants/enums.js";
import { REQUEST_ENTITY_TYPES, REQUEST_ITEM_KINDS, REQUEST_STATUSES } from "./customerRequests.schema.js";

const objectId = z.string().regex(/^[a-fA-F0-9]{24}$/);
const idParams = z.object({ requestId: objectId }).passthrough();
const paging = {
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional()
};

export const adminListSchema = z.object({
  query: z.object({
    entityType: z.enum(REQUEST_ENTITY_TYPES).optional(),
    entityId: objectId.optional(),
    status: z.enum(REQUEST_STATUSES).optional(),
    ...paging
  }).passthrough()
}).passthrough();

export const adminCreateSchema = z.object({
  body: z.object({
    entityType: z.enum(REQUEST_ENTITY_TYPES),
    entityId: objectId,
    title: z.string().trim().min(1).max(200),
    message: z.string().max(2000).optional(),
    dueAt: z.string().datetime({ offset: true }).optional(),
    items: z.array(z.object({
      key: z.string().trim().max(80).optional(),
      label: z.string().trim().min(1).max(200),
      kind: z.enum(REQUEST_ITEM_KINDS),
      required: z.boolean().optional(),
      helpText: z.string().max(500).optional(),
      documentPurpose: z.enum(DOCUMENT_PURPOSES).optional()
    }).strict()).min(1).max(20)
  }).strict()
}).passthrough();

export const adminReviewSchema = z.object({
  params: idParams,
  body: z.object({
    items: z.array(z.object({
      key: z.string().trim().min(1).max(80),
      decision: z.enum(["verified", "rejected"]),
      note: z.string().max(1000).optional()
    }).strict()).min(1).max(20)
  }).strict()
}).passthrough();

export const adminCancelSchema = z.object({
  params: idParams,
  body: z.object({ reason: z.string().max(1000).optional() }).strict().optional()
}).passthrough();

export const customerListSchema = z.object({
  query: z.object({
    entityType: z.enum(REQUEST_ENTITY_TYPES).optional(),
    entityId: objectId.optional(),
    status: z.enum(REQUEST_STATUSES).optional(),
    ...paging
  }).passthrough()
}).passthrough();

export const customerSubmitSchema = z.object({
  params: idParams,
  body: z.object({
    items: z.array(z.object({
      key: z.string().trim().min(1).max(80),
      value: z.union([z.string().max(2000), z.number()]).optional(),
      documentIds: z.array(objectId).max(10).optional()
    }).strict()).min(1).max(20)
  }).strict()
}).passthrough();
