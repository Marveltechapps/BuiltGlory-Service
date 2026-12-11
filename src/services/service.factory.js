import mongoose from "mongoose";
import { makeReferenceId } from "../utils/id.js";
import { assertTransition, requireSuperAdmin, validatePropertyPublication } from "./workflow.rules.js";
import { conflict, domainError, notFound } from "../modules/error/index.js";
import { writeAuditLog } from "./audit.service.js";
import { enqueueInAppAndPush } from "./notification.service.js";
import { buildWorkflowNotification } from "./workflowPush.service.js";

const notificationEventFor = (collection, action, to) => {
  if (action === "created") {
    return {
      buyEnquiries: "enquiry_created",
      visits: "visit_scheduled",
      sellRequests: "sell_request_submitted",
      callbacks: "callback_requested",
      supportTickets: "support_ticket_created",
      payments: "token_payment_created"
    }[collection];
  }
  return {
    visits: {
      confirmed: "visit_confirmed",
      rescheduled: "visit_rescheduled",
      cancelled: "visit_cancelled"
    },
    sellRequests: {
      approved: "sell_request_approved",
      rejected: "sell_request_rejected",
      changes_requested: "sell_request_change_requested",
      under_review: "sell_request_under_review",
      accepted: "sell_request_accepted",
      active: "sell_request_active",
      negotiating: "sell_request_negotiating",
      paused: "sell_request_paused",
      sold: "sell_request_sold"
    },
    payments: {
      paid: "token_payment_paid",
      failed: "token_payment_failed",
      rejected: "token_payment_failed",
      cancelled: "token_payment_failed"
    },
    callbacks: {
      overdue: "callback_overdue",
      resolved: "callback_resolved"
    },
    salesDeals: {
      active_leads: "deal_active_leads",
      site_visits: "deal_site_visits",
      negotiation: "deal_negotiation",
      token_payment: "deal_token_payment",
      full_payment: "deal_full_payment",
      stage_payment: "deal_stage_payment",
      interior_design: "deal_interior_design",
      documentation: "deal_documentation",
      closed: "deal_closed",
      lost: "deal_lost",
      re_engagement: "deal_re_engagement"
    },
    acquisitions: {
      pending_review: "acquisition_pending_review",
      site_inspection: "acquisition_site_inspection",
      valuation: "acquisition_valuation",
      negotiation: "acquisition_negotiation",
      token_to_seller: "acquisition_deal_confirmed",
      documentation: "acquisition_documentation",
      seller_payout: "acquisition_payment_schedule",
      acquired: "acquisition_completed",
      rejected: "acquisition_rejected",
      on_hold: "acquisition_on_hold"
    },
    buyEnquiries: {
      responded: "enquiry_responded",
      visit_scheduled: "enquiry_visit_scheduled",
      negotiating: "enquiry_negotiating",
      closed: "enquiry_closed"
    }
  }[collection]?.[to];
};

const ownerForNotification = (doc) => doc.userId || doc.buyerId || doc.sellerId;
const ownerIdOf = (doc, ownerField) => {
  const value = doc?.[ownerField];
  if (!value) return null;
  if (typeof value === "object" && (value._id || value.id)) return value._id || value.id;
  return value;
};
const assertOwner = (doc, actor, ownerField, missingMessage = "Resource not found.") => {
  if (actor?.type === "customer" && ownerField && String(ownerIdOf(doc, ownerField)) !== String(actor.id)) {
    throw notFound(missingMessage);
  }
};

export const notifyLifecycle = async ({ collection, action, doc, to }) => {
  const workflow = buildWorkflowNotification({ collection, action, doc, to });
  const event = notificationEventFor(collection, action, to) || workflow?.event;
  const userId = ownerForNotification(doc);
  if (!event || !userId) return;
  const variables = {
    name: doc.buyerSnapshot?.name || doc.sellerSnapshot?.name || doc.userSnapshot?.name || "",
    property: doc.propertySnapshot?.title || doc.propertyTitle || doc.title || "",
    amount: doc.builtgloryOffer || doc.agreedPrice || doc.amount || doc.price || "",
    referenceId: doc.referenceId || ""
  };
  let title = workflow?.title;
  let message = workflow?.message || workflow?.body;
  try {
    const { applyCareNotificationTemplate } = await import("./careNotification.service.js");
    const overlay = await applyCareNotificationTemplate(event, variables);
    if (overlay) {
      if (overlay.title) title = overlay.title;
      if (overlay.body) message = overlay.body;
    }
  } catch {
    /* care templates are optional; keep workflow copy */
  }
  const payload = {
    referenceId: doc.referenceId,
    status: to || doc.status || doc.stage,
    title,
    message,
    body: message,
    notificationType: workflow?.notificationType,
    type: workflow?.notificationType,
    screen: workflow?.screen,
    screenKey: workflow?.screenKey,
    listingId: workflow?.listingId || "",
    sellRequestId: workflow?.sellRequestId || workflow?.listingId || "",
    enquiryId: workflow?.enquiryId || "",
    dealId: workflow?.dealId || "",
    propertyId: workflow?.propertyId || "",
    deepLink: workflow?.deepLink || "",
    entityId: workflow?.entityId || "",
    entityType: workflow?.entityType || "",
    image: workflow?.image || "",
    createdAt: workflow?.createdAt || new Date().toISOString(),
    audience: workflow?.audience || "buyer"
  };

  await enqueueInAppAndPush({
    userId,
    event,
    recipient: String(userId),
    templateId: event,
    payload,
    dedupeKey: workflow?.dedupeKey,
    title,
    message,
    notificationType: workflow?.notificationType,
    listingId: workflow?.listingId,
    enquiryId: workflow?.enquiryId,
    dealId: workflow?.dealId,
    propertyId: workflow?.propertyId,
    screen: workflow?.screen,
    entityId: workflow?.entityId,
    entityType: workflow?.entityType,
    image: workflow?.image
  });
};

const RECORD_RESOURCES = {
  visits: ["visits"],
  buyEnquiries: ["enquiries", "deals"],
  salesDeals: ["deals"],
  sellRequests: ["deals", "listings"],
  acquisitions: ["deals", "listings"],
  payments: ["payments", "deals"],
  customerRequests: ["requests"]
};

const REF_TYPES = {
  visits: "visit",
  buyEnquiries: "buy_enquiry",
  salesDeals: "sales_deal",
  sellRequests: "sell_request",
  acquisitions: "acquisition",
  payments: "payment",
  customerRequests: "customer_request"
};

/** Record ids a change touches, so each screen refetches only when its own record changed. */
export const recordRefs = (collection, doc) => {
  if (!doc?._id) return [];
  const refs = [{ type: REF_TYPES[collection] || collection, id: doc._id }];
  if (doc.dealId) refs.push({ type: "sales_deal", id: doc.dealId });
  if (doc.sourceEnquiryId) refs.push({ type: "buy_enquiry", id: doc.sourceEnquiryId });
  if (doc.enquiryId) refs.push({ type: "buy_enquiry", id: doc.enquiryId });
  if (doc.sellRequestId) refs.push({ type: "sell_request", id: doc.sellRequestId });
  if (doc.acquisitionId) refs.push({ type: "acquisition", id: doc.acquisitionId });
  if (doc.entityType && doc.entityId) refs.push({ type: doc.entityType, id: doc.entityId });
  return refs;
};

export const publishRecordChange = (collection, doc) => {
  const resources = RECORD_RESOURCES[collection];
  const userId = doc?.buyerId || doc?.sellerId || doc?.customerId || doc?.userId;
  if (!resources || !userId) return;
  import("../realtime/chatSocket.js")
    .then((mod) => mod.publishCustomerRecords(userId, resources, recordRefs(collection, doc)))
    .catch(() => {});
};

export const createService = ({ collection, repository, workflowField, workflowMap, ownerField }) => ({
  async list(query, actor) {
    const forced = actor?.type === "customer" && ownerField ? { [ownerField]: actor.id } : {};
    return repository.list(query, forced);
  },
  async get(id, actor) {
    const doc = await repository.findById(id);
    assertOwner(doc, actor, ownerField, `${repository.Model.modelName} not found.`);
    return doc;
  },
  async create(data, actor) {
    const payload = { ...data };
    if (!payload.referenceId) payload.referenceId = makeReferenceId(collection);
    if (actor?.type === "customer" && ownerField && !payload[ownerField]) payload[ownerField] = actor.id;
    const doc = await repository.create(payload);
    await notifyLifecycle({ collection, action: "created", doc });
    publishRecordChange(collection, doc);
    return doc;
  },
  async update(id, data, actor, req) {
    const before = await repository.findById(id);
    assertOwner(before, actor, ownerField, `${repository.Model.modelName} not found.`);
    const doc = await repository.update(id, data);
    const after = typeof doc?.toObject === "function" ? doc.toObject() : doc;
    const beforeObj = typeof before?.toObject === "function" ? before.toObject() : before;
    await writeAuditLog({ actor, action: `${collection}.updated`, resourceType: collection, resourceId: id, before: beforeObj, after, req });
    publishRecordChange(collection, doc);
    return doc;
  },
  async transition(id, to, actor, req, extra = {}) {
    const { session, ...restExtra } = extra;
    const before = await repository.findById(id);
    assertOwner(before, actor, ownerField, `${repository.Model.modelName} not found.`);
    if (workflowField && workflowMap && before[workflowField] !== to) assertTransition(workflowMap, before[workflowField], to);
    if (collection === "properties" && to === "available") validatePropertyPublication({ ...before.toObject(), ...restExtra });
    if (collection === "properties" && to === "sold" && !restExtra.closedDealId) throw domainError("Sold status requires a closed sales deal.");
    if (collection === "properties" && before[workflowField] === "sold") requireSuperAdmin(actor, "Reopening a sold property requires super admin approval.");
    const operatorKeys = Object.keys(restExtra).filter((key) => key.startsWith("$"));
    // Transition bodies carry request-only keys (decision, reason, resolutionResponse, ...). Schemas use strict:"throw"
    // outside production, so drop keys that are not schema paths instead of failing the update.
    const schema = repository.Model.schema;
    const plainExtra = Object.fromEntries(Object.entries(restExtra).filter(([key]) => !key.startsWith("$") && key !== "session" && schema.pathType(key) !== "adhocOrUndefined"));
    const patch = operatorKeys.length ? { ...Object.fromEntries(operatorKeys.map((key) => [key, restExtra[key]])), $set: { ...plainExtra, [workflowField]: to } } : { ...plainExtra, [workflowField]: to };
    if (collection === "properties" && to === "sold") (patch.$set || patch).soldAt = new Date();
    if (["acquisitions", "salesDeals"].includes(collection)) patch.$push = { ...(patch.$push || {}), stageHistory: { from: before[workflowField], to, changedBy: actor?.id, changedAt: new Date(), notes: restExtra.notes } };
    // Compare-and-set on the workflow field so concurrent transitions cannot both succeed (QA-BUG-006).
    const filter = { _id: id, isDeleted: { $ne: true } };
    if (workflowField) filter[workflowField] = before[workflowField];
    const doc = await repository.Model.findOneAndUpdate(filter, patch, {
      returnDocument: "after",
      runValidators: true,
      ...(session ? { session } : {})
    });
    if (!doc) throw conflict("This resource was modified concurrently. Refresh and try again.");
    await writeAuditLog({ actor, action: `${collection}.${workflowField}_changed`, resourceType: collection, resourceId: id, before: before.toObject(), after: doc.toObject(), req }, session ? { session } : undefined);
    await notifyLifecycle({ collection, action: "transition", doc, to });
    publishRecordChange(collection, doc);
    return doc;
  },
  async remove(id, actor, req) {
    const before = await repository.findById(id);
    const doc = await repository.softDelete(id, actor?.id);
    await writeAuditLog({ actor, action: `${collection}.deleted`, resourceType: collection, resourceId: id, before: before.toObject(), after: doc.toObject(), req });
    return doc;
  }
});