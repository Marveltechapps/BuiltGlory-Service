export const CARE_SETTINGS_KEY = "care";

export const CARE_ENTITY_TYPES = ["callbacks", "visits", "sellRequests", "properties", "users", "buyEnquiries"];

export const CARE_STAFF_ROLES = [
  "advisor",
  "senior_advisor",
  "nri_rm",
  "field_executive",
  "driver",
  "maintenance_coordinator",
  "technician",
  "vendor",
  "manager"
];

/** Login admin role -> care staff role (staff pickers also list active admins). */
export const ADMIN_ROLE_TO_STAFF_ROLE = {
  senior_advisor: "senior_advisor",
  nri_rm: "nri_rm",
  maintenance_coordinator: "maintenance_coordinator",
  technician_vendor: "technician",
  sales_executive: "advisor",
  sales_manager: "advisor",
  relationship_manager: "nri_rm"
};

export const CALLBACK_CARE_SOURCES = ["senior_buying", "senior_selling", "property_advisor", "nri_enquiry"];
export const CARE_VISIT_TYPES = ["site_visit", "nri_video_tour", "senior_pickup"];
export const MANAGEMENT_CHOICES = ["buy_only", "buy_maintenance"];
export const CALLBACK_OUTCOMES = ["connected", "visit_booked", "call_back_later", "no_answer", "not_interested", "wrong_number"];
export const TASK_STATUSES = ["not_started", "scheduled", "in_progress", "done"];
export const PICKUP_STATUSES = ["pending", "assigned", "en_route", "picked_up", "dropped"];
export const SELL_JOURNEY_STATUSES = ["draft", "in_review", "offer_due", "offer_sent", "sold", "withdrawn"];
export const SELL_REVIEW_STEPS = ["submitted", "verification_call", "document_verification", "site_inspection"];
export const SELL_PROPERTY_TYPES = ["apartment", "villa", "independent_house", "plot", "commercial"];
export const SELL_STAGE_KEYS = ["advisor_call", "doc_pickup", "site_inspection", "legal", "offer"];
export const LISTING_STATUSES = ["for_sale", "upcoming"];

// NRI
export const NRI_SERVICE_KEYS = [
  "key_custody",
  "inspection",
  "cleaning",
  "pest_control",
  "repairs",
  "bills_dues",
  "tenant_rent",
  "document_custody"
];
export const NRI_STATUSES = ["quote_pending", "quote_sent", "accepted", "keys_handed_over", "active", "paused", "ended"];
export const NRI_BILLING_CYCLES = ["monthly", "quarterly", "annual"];
export const NRI_SCHEDULE_STATUSES = ["scheduled", "done", "missed"];
export const NRI_SCHEDULE_KINDS = ["inspection", "cleaning", "pest_control"];
export const NRI_REPAIR_STATUSES = ["awaiting_approval", "approved", "rejected", "in_progress", "done", "billed"];
export const NRI_INVOICE_STATUSES = ["due", "paid"];

/** Allowed forward transitions. `ended` is reachable from every non-ended status (see canTransition). */
export const NRI_FORWARD_TRANSITIONS = {
  quote_pending: ["quote_sent"],
  quote_sent: ["accepted"],
  accepted: ["keys_handed_over"],
  keys_handed_over: ["active"],
  active: ["paused"],
  paused: ["active"],
  ended: []
};

export const NRI_MONITOR_STATUSES = ["keys_handed_over", "active"];

// Banners
export const BANNER_PLACEMENTS = ["web_home", "app_home", "buy", "sell", "nri"];
export const BANNER_AUDIENCES = ["all", "buyers", "sellers", "nri", "senior"];
export const BANNER_LINK_TYPES = ["none", "category", "property", "screen", "url"];
export const BANNER_PRESETS = ["sunset", "ocean", "lavender", "emerald", "midnight", "amber"];
export const BANNER_TEXT_TONES = ["light", "dark"];
export const BANNER_LIVE_PLACEMENTS = ["web_home", "app_home"];
export const BANNER_CONTENT_LINK_TYPES = ["url", "screen", "category"];
export const BANNER_SLUG_PREFIX = "care-banner-";

// Saved searches
export const ALERT_FREQUENCIES = ["instant", "daily", "weekly"];

// Notification templates
export const NOTIFICATION_EVENTS = ["enquiry_submitted", "maintenance_added", "quote_sent", "offer_sent", "sold"];

// SLA
export const SLA_KINDS = [
  "senior_callback",
  "enquiry_callback",
  "sell_callback",
  "offer_due",
  "doc_pickup",
  "site_inspection",
  "legal"
];

export const ESCALATION_CHANNELS = ["in_app", "email", "whatsapp", "sms", "push"];

export const DEFAULT_CARE_SETTINGS = {
  sla: {
    seniorResponseMins: 30,
    enquiryResponseMins: 60,
    sellCallbackMins: 30,
    offerDueHours: 48,
    advisorCallHours: 24,
    docPickupHours: 48,
    inspectionDays: 3,
    legalDays: 7
  },
  escalation: {
    autoEscalate: false,
    graceMins: 15,
    channels: ["in_app"],
    managerId: null
  }
};

export const DEFAULT_CARE_FILTERS = {
  budget: { min: 0, max: 50000000, maxLabel: "5 Cr+" },
  trust: []
};

export const DEFAULT_HOME_CONTENT = {
  hero: {
    videoName: "",
    videoUrl: "",
    posterUrl: "",
    headline: "",
    searchPlaceholder: "",
    searchButton: "",
    chips: []
  },
  cards: [],
  footer: {
    popularLocalities: [],
    links: []
  }
};

const emptyTemplate = (event, name, audience, variables) => ({
  event,
  name,
  audience,
  active: false,
  channels: { push: false, email: false, whatsapp: false },
  title: "",
  body: "",
  variables
});

export const DEFAULT_NOTIFICATION_TEMPLATES = [
  emptyTemplate("enquiry_submitted", "Enquiry submitted", "Buyers", ["name", "property"]),
  emptyTemplate("maintenance_added", "Maintenance job added", "NRI customers", ["name", "property"]),
  emptyTemplate("quote_sent", "Maintenance quote sent", "NRI customers", ["name", "property", "amount"]),
  emptyTemplate("offer_sent", "Offer sent to seller", "Sellers", ["name", "property", "amount"]),
  emptyTemplate("sold", "Property sold", "Sellers", ["name", "property", "amount"])
];
