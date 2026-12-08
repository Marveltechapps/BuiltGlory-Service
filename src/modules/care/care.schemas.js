import { z } from "zod";
import {
  ALERT_FREQUENCIES,
  BANNER_AUDIENCES,
  BANNER_LINK_TYPES,
  BANNER_PLACEMENTS,
  BANNER_PRESETS,
  BANNER_TEXT_TONES,
  CALLBACK_CARE_SOURCES,
  CALLBACK_OUTCOMES,
  CARE_ENTITY_TYPES,
  CARE_STAFF_ROLES,
  CARE_VISIT_TYPES,
  ESCALATION_CHANNELS,
  LISTING_STATUSES,
  MANAGEMENT_CHOICES,
  NRI_BILLING_CYCLES,
  NRI_INVOICE_STATUSES,
  NRI_REPAIR_STATUSES,
  NRI_SCHEDULE_STATUSES,
  NRI_SERVICE_KEYS,
  NRI_STATUSES,
  PICKUP_STATUSES,
  SELL_JOURNEY_STATUSES,
  SELL_PROPERTY_TYPES,
  SELL_REVIEW_STEPS,
  TASK_STATUSES
} from "./care.constants.js";

const objectId = z.string().regex(/^[a-fA-F0-9]{24}$/, "Must be a 24 character id");
const nullableObjectId = objectId.nullable();
const looseId = z.string().trim().min(1).max(64);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}/, "Expected a YYYY-MM-DD date").transform((s) => s.slice(0, 10));
const money = z.number().int().min(0).max(5_000_000_000);
const anyRecord = z.record(z.string(), z.any());
const emptyBodyRefine = (b) => Object.keys(b).length > 0;
const atLeastOne = { message: "At least one field is required" };

// ---------------------------------------------------------------- shared params
export const idParam = z.object({ params: z.object({ id: objectId }).passthrough() }).passthrough();
export const looseIdParam = z.object({ params: z.object({ id: looseId }).passthrough() }).passthrough();

// ---------------------------------------------------------------- staff
export const createStaffSchema = z.object({
  body: z.object({
    name: z.string().trim().min(1).max(120),
    role: z.enum(CARE_STAFF_ROLES),
    phone: z.string().trim().max(30).optional(),
    vehicle: z.string().trim().max(120).optional(),
    trade: z.string().trim().max(120).optional(),
    active: z.boolean().optional()
  })
}).passthrough();

export const updateStaffSchema = z.object({
  params: z.object({ id: looseId }).passthrough(),
  body: z.object({
    name: z.string().trim().min(1).max(120).optional(),
    role: z.enum(CARE_STAFF_ROLES).optional(),
    phone: z.string().trim().max(30).optional(),
    vehicle: z.string().trim().max(120).nullable().optional(),
    trade: z.string().trim().max(120).nullable().optional(),
    active: z.boolean().optional()
  }).refine(emptyBodyRefine, atLeastOne)
}).passthrough();

// ---------------------------------------------------------------- extensions
const isoDateTime = z.string().max(40);

const extTypeSchemas = {
  callbacks: z.object({
    source: z.enum(CALLBACK_CARE_SOURCES).nullable().optional(),
    slaStartAt: isoDateTime.optional(),
    respondedAt: isoDateTime.nullable().optional(),
    advisorId: z.string().max(64).nullable().optional(),
    outcomes: z.array(z.object({
      id: z.string().max(64),
      outcome: z.enum(CALLBACK_OUTCOMES),
      note: z.string().max(2000).optional().default(""),
      at: isoDateTime,
      by: z.string().max(120).optional().default("")
    }).passthrough()).max(200).optional(),
    docHelp: z.object({
      assigneeId: z.string().max(64).nullable(),
      date: z.string().max(40),
      status: z.enum(TASK_STATUSES),
      address: z.string().max(500)
    }).passthrough().nullable().optional()
  }).passthrough(),
  visits: z.object({
    type: z.enum(CARE_VISIT_TYPES).optional(),
    advisorId: z.string().max(64).nullable().optional(),
    videoTour: z.object({ platform: z.string().max(60), link: z.string().max(1000) }).passthrough().nullable().optional(),
    pickup: z.object({
      address: z.string().max(500),
      time: z.string().max(40),
      dropTime: z.string().max(40),
      driverId: z.string().max(64).nullable(),
      vehicle: z.string().max(120),
      status: z.enum(PICKUP_STATUSES),
      note: z.string().max(1000)
    }).passthrough().nullable().optional()
  }).passthrough(),
  buyEnquiries: z.object({
    nri: z.boolean().optional(),
    management: z.enum(MANAGEMENT_CHOICES).optional(),
    country: z.string().max(80).optional(),
    dialCode: z.string().max(10).optional(),
    phone: z.string().max(30).optional(),
    services: z.array(z.enum(NRI_SERVICE_KEYS)).max(20).optional(),
    rmId: z.string().max(64).nullable().optional(),
    videoTour: z.object({
      date: z.string().max(40),
      time: z.string().max(40),
      platform: z.string().max(60),
      link: z.string().max(1000),
      status: z.enum(["scheduled", "done", "cancelled"])
    }).passthrough().nullable().optional(),
    contractId: z.string().max(64).nullable().optional(),
    history: z.array(z.object({
      id: z.string().max(64),
      text: z.string().max(2000),
      at: isoDateTime,
      by: z.string().max(120)
    }).passthrough()).max(500).optional()
  }).passthrough(),
  sellRequests: z.object({
    senior: z.boolean().optional(),
    priority: z.enum(["normal", "high", "urgent"]).optional(),
    propertyType: z.enum(SELL_PROPERTY_TYPES).optional(),
    journey: z.object({
      status: z.enum(SELL_JOURNEY_STATUSES),
      reviewStep: z.enum(SELL_REVIEW_STEPS).optional(),
      offerAmount: money.nullable().optional(),
      salePrice: money.nullable().optional()
    }).passthrough().optional(),
    cardCallback: z.object({
      requestedAt: isoDateTime,
      respondedAt: isoDateTime.nullable()
    }).passthrough().nullable().optional(),
    tracker: z.object({ startAt: isoDateTime, done: anyRecord.optional() }).passthrough().optional(),
    pickup: z.object({
      slotDate: z.string().max(40),
      slotWindow: z.string().max(80),
      address: z.string().max(500),
      executiveId: z.string().max(64).nullable(),
      status: z.enum(["scheduled", "on_the_way", "collected", "missed"]),
      collected: z.array(z.string().max(200)).max(100)
    }).passthrough().nullable().optional(),
    photoVisit: z.object({
      photographerId: z.string().max(64).nullable(),
      scheduledAt: isoDateTime,
      status: z.enum(["scheduled", "done", "cancelled"]),
      uploaded: z.number().int().min(0)
    }).passthrough().nullable().optional(),
    followUps: z.array(z.object({ at: isoDateTime, by: z.string().max(120), note: z.string().max(2000) }).passthrough()).max(200).optional()
  }).passthrough(),
  properties: z.object({
    listingStatus: z.enum(LISTING_STATUSES).optional(),
    verified: z.boolean().optional(),
    negotiable: z.boolean().optional(),
    seniorFriendly: z.boolean().optional(),
    accessNote: z.string().max(1000).optional(),
    lister: z.object({
      name: z.string().max(120),
      type: z.enum(["owner", "builder", "developer", "agent"]),
      phone: z.string().max(30),
      note: z.string().max(1000)
    }).passthrough().optional(),
    gallery: anyRecord.optional()
  }).passthrough(),
  users: z.object({
    senior: z.boolean().optional(),
    nri: z.boolean().optional(),
    signupRole: z.enum(["buyer", "seller", "nri"]).optional(),
    country: z.string().max(80).optional(),
    advisorId: z.string().max(64).nullable().optional()
  }).passthrough()
};

export const extTypeParam = z.object({
  params: z.object({ type: z.enum(CARE_ENTITY_TYPES) }).passthrough()
}).passthrough();

export const saveExtSchema = z.object({
  params: z.object({ type: z.enum(CARE_ENTITY_TYPES), id: objectId }).passthrough(),
  body: anyRecord
}).passthrough().superRefine((value, ctx) => {
  const typed = extTypeSchemas[value.params?.type];
  if (!typed) return;
  const result = typed.safeParse(value.body);
  if (result.success) return;
  for (const issue of result.error.issues) {
    ctx.addIssue({ code: "custom", message: issue.message, path: ["body", ...issue.path] });
  }
});

// ---------------------------------------------------------------- categories / filters / settings / home
const categoryItem = z.object({
  id: z.string().trim().min(1).max(64),
  slug: z.string().trim().min(1).max(100),
  label: z.string().trim().min(1).max(120),
  image: z.string().max(2_000_000).optional().default(""),
  order: z.number().int(),
  visible: z.boolean(),
  imageAndOrderOnly: z.boolean().optional(),
  isNew: z.boolean().optional()
});

export const saveCategoriesSchema = z.object({
  body: z.object({
    items: z.array(categoryItem).max(200)
  }).superRefine((body, ctx) => {
    const seen = new Set();
    body.items.forEach((item, index) => {
      const key = item.slug.toLowerCase();
      if (seen.has(key)) ctx.addIssue({ code: "custom", message: "Category slug must be unique.", path: ["items", index, "slug"] });
      seen.add(key);
    });
  })
}).passthrough();

export const saveFiltersSchema = z.object({
  body: z.object({
    budget: z.object({
      min: z.number().min(0).optional(),
      max: z.number().min(0).optional(),
      maxLabel: z.string().max(40).optional()
    }).optional(),
    trust: z.array(z.object({
      key: z.string().trim().min(1).max(64),
      label: z.string().trim().min(1).max(120),
      enabled: z.boolean(),
      isNew: z.boolean().optional()
    })).max(100).optional()
  }).refine(emptyBodyRefine, atLeastOne)
    .refine((b) => b.budget?.min == null || b.budget?.max == null || b.budget.min <= b.budget.max, { message: "budget.min must not exceed budget.max", path: ["budget"] })
}).passthrough();

export const saveSettingsSchema = z.object({
  body: z.object({
    sla: z.object({
      seniorResponseMins: z.number().int().min(0).optional(),
      enquiryResponseMins: z.number().int().min(0).optional(),
      sellCallbackMins: z.number().int().min(0).optional(),
      offerDueHours: z.number().int().min(0).optional(),
      advisorCallHours: z.number().int().min(0).optional(),
      docPickupHours: z.number().int().min(0).optional(),
      inspectionDays: z.number().int().min(0).optional(),
      legalDays: z.number().int().min(0).optional()
    }).optional(),
    escalation: z.object({
      managerId: z.string().max(64).nullable().optional(),
      channels: z.array(z.enum(ESCALATION_CHANNELS)).max(10).optional(),
      autoEscalate: z.boolean().optional(),
      graceMins: z.number().int().min(0).optional()
    }).optional()
  }).refine(emptyBodyRefine, atLeastOne)
}).passthrough();

const labelItem = z.object({ id: z.string().max(64), label: z.string().max(200) }).passthrough();

export const saveHomeSchema = z.object({
  body: z.object({
    hero: z.object({
      videoName: z.string().max(300).optional(),
      videoUrl: z.string().max(2000).optional(),
      posterUrl: z.string().max(2_000_000).optional(),
      headline: z.string().max(300).optional(),
      searchPlaceholder: z.string().max(200).optional(),
      searchButton: z.string().max(80).optional(),
      chips: z.array(labelItem).max(50).optional()
    }).optional(),
    cards: z.array(z.object({
      key: z.enum(["buy", "sell", "nri"]),
      image: z.string().max(2_000_000).optional().default(""),
      title: z.string().max(200),
      text: z.string().max(1000),
      button: z.string().max(80)
    })).max(10).optional(),
    footer: z.object({
      popularLocalities: z.array(labelItem).max(100).optional(),
      links: z.array(z.object({ id: z.string().max(64), label: z.string().max(200), url: z.string().max(2000) })).max(100).optional()
    }).optional()
  }).refine(emptyBodyRefine, atLeastOne)
}).passthrough();

// ---------------------------------------------------------------- NRI contracts
const quoteSchema = z.object({
  lines: z.array(z.object({ service: z.enum(NRI_SERVICE_KEYS), amount: money }).passthrough()).max(20).optional(),
  gstPct: z.number().min(0).max(28).optional(),
  billingCycle: z.enum(NRI_BILLING_CYCLES).optional()
}).passthrough();

const handoverSchema = z.object({
  date: z.string().max(40).optional(),
  rooms: z.array(z.object({ id: z.string().max(64).optional(), room: z.string().max(120).optional() }).passthrough()).max(100).optional()
}).passthrough();

const opsSchema = z.object({
  keys: z.array(anyRecord).max(500).optional(),
  schedule: z.array(z.object({
    id: z.string().max(64),
    status: z.enum(NRI_SCHEDULE_STATUSES)
  }).passthrough()).max(1000).optional(),
  repairs: z.array(z.object({
    id: z.string().max(64),
    status: z.enum(NRI_REPAIR_STATUSES),
    materialCost: money.optional(),
    billedAmount: money.optional()
  }).passthrough()).max(1000).optional(),
  bills: z.array(z.object({ id: z.string().max(64), amount: money, status: z.enum(NRI_INVOICE_STATUSES) }).passthrough()).max(1000).optional(),
  tenant: anyRecord.nullable().optional(),
  documents: z.array(anyRecord).max(1000).optional(),
  reports: z.array(anyRecord).max(1000).optional()
}).passthrough();

const billingSchema = z.object({
  startDate: z.string().max(40).optional(),
  invoices: z.array(z.object({
    id: z.string().max(64),
    amount: money,
    gst: money.optional(),
    status: z.enum(NRI_INVOICE_STATUSES)
  }).passthrough()).max(1000).optional(),
  payments: z.array(z.object({
    id: z.string().max(64),
    amount: money,
    invoiceId: z.string().max(64).optional()
  }).passthrough()).max(2000).optional()
}).passthrough();

const contractFields = {
  ownerName: z.string().trim().min(1).max(120),
  ownerUserId: nullableObjectId,
  enquiryId: nullableObjectId,
  country: z.string().trim().max(80),
  dialCode: z.string().trim().max(10),
  phone: z.string().trim().min(3).max(30),
  email: z.string().trim().max(200),
  property: z.object({
    id: nullableObjectId.optional(),
    title: z.string().trim().min(1).max(200),
    city: z.string().trim().min(1).max(100),
    sizeSqft: z.number().min(0).max(1_000_000).optional()
  }),
  services: z.array(z.enum(NRI_SERVICE_KEYS)).min(1).max(20),
  rmId: z.string().max(64).nullable(),
  coordinatorId: z.string().max(64).nullable(),
  quote: quoteSchema.nullable(),
  handover: handoverSchema.nullable(),
  ops: opsSchema,
  billing: billingSchema
};

export const createContractSchema = z.object({
  body: z.object({
    ownerName: contractFields.ownerName,
    ownerUserId: contractFields.ownerUserId.optional(),
    enquiryId: contractFields.enquiryId.optional(),
    country: contractFields.country.optional(),
    dialCode: contractFields.dialCode.optional(),
    phone: contractFields.phone,
    email: contractFields.email.optional(),
    property: contractFields.property,
    services: contractFields.services,
    rmId: contractFields.rmId.optional(),
    coordinatorId: contractFields.coordinatorId.optional(),
    status: z.enum(NRI_STATUSES).optional(),
    quote: contractFields.quote.optional(),
    handover: contractFields.handover.optional(),
    ops: contractFields.ops.optional(),
    billing: contractFields.billing.optional()
  })
}).passthrough();

export const updateContractSchema = z.object({
  params: z.object({ id: objectId }).passthrough(),
  body: z.object({
    ownerName: contractFields.ownerName.optional(),
    ownerUserId: contractFields.ownerUserId.optional(),
    enquiryId: contractFields.enquiryId.optional(),
    country: contractFields.country.optional(),
    dialCode: contractFields.dialCode.optional(),
    phone: contractFields.phone.optional(),
    email: contractFields.email.optional(),
    property: contractFields.property.partial().optional(),
    services: contractFields.services.optional(),
    rmId: contractFields.rmId.optional(),
    coordinatorId: contractFields.coordinatorId.optional(),
    status: z.enum(NRI_STATUSES).optional(),
    statusNote: z.string().max(1000).optional(),
    quote: contractFields.quote.optional(),
    handover: contractFields.handover.optional(),
    ops: contractFields.ops.optional(),
    billing: contractFields.billing.optional()
  }).refine(emptyBodyRefine, atLeastOne)
}).passthrough();

// ---------------------------------------------------------------- sell drafts
export const saveDraftSchema = z.object({
  params: z.object({ id: objectId }).passthrough(),
  body: z.object({
    followUps: z.array(z.object({
      at: isoDateTime,
      by: z.string().max(120),
      note: z.string().max(2000)
    })).max(200)
  })
}).passthrough();

// ---------------------------------------------------------------- banners
const bannerBase = {
  name: z.string().trim().min(1).max(200),
  tag: z.string().trim().max(80),
  title: z.string().trim().min(1).max(200),
  subtitle: z.string().trim().max(400),
  cta: z.string().trim().max(80),
  image: z.string().max(5_000_000),
  preset: z.enum(BANNER_PRESETS),
  textTone: z.enum(BANNER_TEXT_TONES),
  link: z.object({ type: z.enum(BANNER_LINK_TYPES), target: z.string().trim().max(1000).optional().default("") }),
  placements: z.array(z.enum(BANNER_PLACEMENTS)).max(BANNER_PLACEMENTS.length),
  audience: z.enum(BANNER_AUDIENCES),
  startAt: isoDate,
  endAt: isoDate.nullable(),
  enabled: z.boolean(),
  order: z.number().int().min(0),
  terms: z.string().max(5000)
};

const endAfterStart = (b) => !b.startAt || !b.endAt || b.endAt >= b.startAt;
const endAfterStartIssue = { message: "endAt must not be before startAt", path: ["endAt"] };

export const createBannerSchema = z.object({
  body: z.object({
    name: bannerBase.name,
    tag: bannerBase.tag.optional(),
    title: bannerBase.title,
    subtitle: bannerBase.subtitle.optional(),
    cta: bannerBase.cta.optional(),
    image: bannerBase.image.optional(),
    preset: bannerBase.preset.optional(),
    textTone: bannerBase.textTone.optional(),
    link: bannerBase.link.optional(),
    placements: bannerBase.placements.optional(),
    audience: bannerBase.audience.optional(),
    startAt: bannerBase.startAt,
    endAt: bannerBase.endAt.optional(),
    enabled: bannerBase.enabled.optional(),
    order: bannerBase.order.optional(),
    terms: bannerBase.terms.optional()
  }).refine(endAfterStart, endAfterStartIssue)
}).passthrough();

export const updateBannerSchema = z.object({
  params: z.object({ id: objectId }).passthrough(),
  body: z.object({
    name: bannerBase.name.optional(),
    tag: bannerBase.tag.optional(),
    title: bannerBase.title.optional(),
    subtitle: bannerBase.subtitle.optional(),
    cta: bannerBase.cta.optional(),
    image: bannerBase.image.optional(),
    preset: bannerBase.preset.optional(),
    textTone: bannerBase.textTone.optional(),
    link: bannerBase.link.optional(),
    placements: bannerBase.placements.optional(),
    audience: bannerBase.audience.optional(),
    startAt: bannerBase.startAt.optional(),
    endAt: bannerBase.endAt.optional(),
    enabled: bannerBase.enabled.optional(),
    order: bannerBase.order.optional(),
    terms: bannerBase.terms.optional()
  }).refine(emptyBodyRefine, atLeastOne).refine(endAfterStart, endAfterStartIssue)
}).passthrough();

export const reorderBannersSchema = z.object({
  body: z.object({
    ids: z.array(objectId).min(1).max(500).refine((ids) => new Set(ids).size === ids.length, { message: "ids must be unique" })
  })
}).passthrough();

// ---------------------------------------------------------------- saved searches
export const saveSavedSearchSchema = z.object({
  params: z.object({ id: objectId }).passthrough(),
  body: z.object({
    alerts: z.object({
      enabled: z.boolean().optional(),
      frequency: z.enum(ALERT_FREQUENCIES).optional(),
      channels: z.array(z.string().trim().min(1).max(30)).max(10).optional()
    }).refine(emptyBodyRefine, atLeastOne)
  })
}).passthrough();

// ---------------------------------------------------------------- notification templates
export const saveTemplateSchema = z.object({
  // The event is validated in the service so an unknown event is a 422 domain error, not a 400.
  params: z.object({ event: z.string().trim().min(1).max(60) }).passthrough(),
  body: z.object({
    name: z.string().trim().min(1).max(200).optional(),
    audience: z.string().trim().max(100).optional(),
    active: z.boolean().optional(),
    channels: z.object({
      push: z.boolean().optional(),
      email: z.boolean().optional(),
      whatsapp: z.boolean().optional()
    }).optional(),
    title: z.string().trim().max(200).optional(),
    body: z.string().max(2000).optional(),
    variables: z.array(z.string().trim().min(1).max(40)).max(20).optional()
  }).refine(emptyBodyRefine, atLeastOne)
}).passthrough();

// ---------------------------------------------------------------- alerts
export const escalateSchema = z.object({
  params: z.object({ id: z.string().trim().min(3).max(120) }).passthrough(),
  body: z.object({
    to: z.string().trim().min(1).max(64).optional(),
    note: z.string().trim().max(1000).optional()
  }).optional().default({})
}).passthrough();
