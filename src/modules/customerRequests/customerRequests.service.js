import { CustomerRequest } from "./customerRequests.model.js";
import { SalesDeal } from "../salesDeals/salesDeals.model.js";
import { SellRequest } from "../sellRequests/sellRequests.model.js";
import { Document } from "../documents/documents.model.js";
import { conflict, domainError, notFound } from "./customerRequests.error.js";
import { writeAuditLog } from "../../services/audit.service.js";
import { enqueueInAppAndPush } from "../../services/notification.service.js";
import { publishRecordChange } from "../../services/service.factory.js";
import { makeReferenceId } from "../../utils/id.js";
import { getPagination, paginationMeta } from "../../utils/pagination.js";

const clean = { isDeleted: { $ne: true } };
const FILE_KINDS = ["document", "media"];
const OPEN_ITEM_STATUSES = ["pending", "rejected"];

const ENTITY_OWNERS = {
  sales_deal: { Model: SalesDeal, ownerField: "buyerId", title: (doc) => doc.propertySnapshot?.title },
  sell_request: { Model: SellRequest, ownerField: "sellerId", title: (doc) => doc.propertyTitle }
};

const slug = (value) => String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "item";
const text = (value) => String(value ?? "").trim();
const plain = (doc) => doc?.toObject?.() || doc;

/**
 * Request-level status: what the customer still owes, or whether the admin has signed everything off.
 * Optional items the customer left empty do not hold the request open.
 */
export const aggregateStatus = (items = []) => {
  const counted = items.filter((item) => item.required !== false || item.status !== "pending");
  if (!counted.length) return "pending";
  if (counted.every((item) => item.status === "verified")) return "verified";
  if (counted.some((item) => item.status === "rejected")) return "rejected";
  if (counted.some((item) => item.status === "pending")) return "pending";
  return "submitted";
};

const resolveEntity = async (entityType, entityId) => {
  const owner = ENTITY_OWNERS[entityType];
  if (!owner) throw domainError("Requests can be raised only on a sales deal or a sell request.");
  const entity = await owner.Model.findOne({ _id: entityId, ...clean }).lean();
  if (!entity) throw notFound("The deal or sell request was not found.");
  const customerId = entity[owner.ownerField];
  if (!customerId) throw domainError("This record has no customer to send the request to.");
  return { entity, customerId, entityTitle: owner.title(entity) || null };
};

const notifyCustomer = async (request, { event, title, message }) => {
  try {
    await enqueueInAppAndPush({
      userId: request.customerId,
      event,
      recipient: String(request.customerId),
      templateId: event,
      title,
      message,
      notificationType: "customer_request",
      entityType: request.entityType,
      entityId: String(request.entityId),
      ...(request.entityType === "sales_deal" ? { dealId: String(request.entityId) } : {}),
      dedupeKey: `${event}:${request._id}:${new Date(request.lastActivityAt || Date.now()).getTime()}`,
      payload: { title, message, requestId: String(request._id), entityType: request.entityType, entityId: String(request.entityId) }
    });
  } catch {
    // The request itself is the source of truth; the customer also sees it on the deal screen.
  }
};

/** Shape a customer sees: no admin ids, no internal history actors. */
export const customerView = (request) => {
  const doc = plain(request);
  return {
    _id: String(doc._id),
    referenceId: doc.referenceId,
    entityType: doc.entityType,
    entityId: String(doc.entityId),
    title: doc.title,
    message: doc.message || "",
    status: doc.status,
    dueAt: doc.dueAt || null,
    items: (doc.items || []).map((item) => ({
      key: item.key,
      label: item.label,
      kind: item.kind,
      required: item.required !== false,
      helpText: item.helpText || "",
      documentPurpose: item.documentPurpose || null,
      status: item.status,
      value: item.value ?? null,
      documentIds: (item.documentIds || []).map(String),
      submittedAt: item.submittedAt || null,
      reviewedAt: item.reviewedAt || null,
      reviewNote: item.reviewNote || null
    })),
    createdAt: doc.createdAt || null,
    updatedAt: doc.updatedAt || null
  };
};

const normalizeItems = (items = []) => {
  const used = new Set();
  return items.map((item) => {
    const kind = item.kind;
    let key = slug(item.key || item.label);
    for (let n = 2; used.has(key); n += 1) key = `${slug(item.key || item.label)}_${n}`;
    used.add(key);
    return {
      key,
      label: text(item.label),
      kind,
      required: item.required !== false,
      helpText: text(item.helpText) || undefined,
      documentPurpose: FILE_KINDS.includes(kind) ? (item.documentPurpose || (kind === "media" ? "property_media" : "deal_document")) : undefined,
      status: "pending"
    };
  });
};

const validateValue = (item, value) => {
  const raw = text(value);
  if (!raw) return null;
  if (item.kind === "number" && !Number.isFinite(Number(raw))) throw domainError(`${item.label} must be a number.`);
  if (item.kind === "date" && Number.isNaN(new Date(raw).getTime())) throw domainError(`${item.label} must be a valid date.`);
  return raw;
};

/** Files must have been uploaded by this customer against the same deal or sell request. */
const validateDocuments = async (request, item, documentIds, actor) => {
  const ids = [...new Set((documentIds || []).map(String))];
  if (!ids.length) return [];
  const docs = await Document.find({ _id: { $in: ids }, ownerType: request.entityType, ownerId: request.entityId, ...clean }).select("_id uploadedBy mimeType").lean();
  if (docs.length !== ids.length) throw domainError(`Upload the files for ${item.label} to this request before submitting.`);
  for (const doc of docs) {
    if (doc.uploadedBy && String(doc.uploadedBy) !== String(actor.id)) throw domainError(`Files for ${item.label} must be uploaded from your account.`);
    if (item.kind === "media" && !/^(image|video)\//.test(String(doc.mimeType || ""))) throw domainError(`${item.label} accepts only photos or videos.`);
  }
  return ids;
};

/** Compare-and-set on updatedAt so two tabs or a double tap cannot overwrite each other. */
const saveIfUnchanged = async (before, $set, history) => {
  const updated = await CustomerRequest.findOneAndUpdate(
    { _id: before._id, updatedAt: before.updatedAt, ...clean },
    { $set: { ...$set, lastActivityAt: new Date() }, $push: { history: { $each: history } } },
    { returnDocument: "after", runValidators: true }
  );
  if (!updated) throw conflict("This request changed while you were working on it. Refresh and try again.");
  return updated;
};

export const service = {
  async adminList(query = {}) {
    const filter = { ...clean };
    if (query.entityType) filter.entityType = query.entityType;
    if (query.entityId) filter.entityId = query.entityId;
    if (query.status) filter.status = query.status;
    const { page, limit, skip } = getPagination(query);
    const [data, total] = await Promise.all([
      CustomerRequest.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      CustomerRequest.countDocuments(filter)
    ]);
    return { data, meta: paginationMeta(page, limit, total) };
  },

  async adminCreate(data, actor, req) {
    const { entity, customerId, entityTitle } = await resolveEntity(data.entityType, data.entityId);
    const items = normalizeItems(data.items);
    if (!items.length) throw domainError("Add at least one field or document to request.");
    const now = new Date();
    const created = await CustomerRequest.create({
      referenceId: makeReferenceId("customerRequests"),
      entityType: data.entityType,
      entityId: entity._id,
      customerId,
      title: text(data.title),
      message: text(data.message) || undefined,
      status: "pending",
      items,
      dueAt: data.dueAt ? new Date(data.dueAt) : undefined,
      createdBy: actor?.id,
      history: [{ at: now, action: "created", actorType: "admin", actorId: actor?.id }],
      lastActivityAt: now
    });
    await writeAuditLog({ actor, action: "customerRequests.created", resourceType: "customerRequests", resourceId: created._id, resourceReferenceId: created.referenceId, after: created.toObject(), req });
    publishRecordChange("customerRequests", created);
    await notifyCustomer(created, {
      event: "customer_request_created",
      title: "Builtglory needs a few details",
      message: `${created.title}${entityTitle ? ` for ${entityTitle}` : ""}. Open your deal to respond.`
    });
    return created;
  },

  async adminReview(id, data, actor, req) {
    const before = await CustomerRequest.findOne({ _id: id, ...clean });
    if (!before) throw notFound("Request not found.");
    if (before.status === "cancelled") throw domainError("This request was cancelled.");
    const decisions = new Map((data.items || []).map((entry) => [entry.key, entry]));
    if (!decisions.size) throw domainError("Choose at least one item to verify or reject.");
    const now = new Date();
    const history = [];
    const items = plain(before).items.map((item) => {
      const entry = decisions.get(item.key);
      if (!entry) return item;
      if (item.status !== "submitted") throw domainError(`${item.label} has nothing new to review.`);
      const note = text(entry.note);
      if (entry.decision === "rejected" && !note) throw domainError(`Tell the customer why ${item.label} was rejected.`);
      decisions.delete(item.key);
      history.push({ at: now, action: entry.decision, itemKey: item.key, note: note || undefined, actorType: "admin", actorId: actor?.id });
      const submissions = [...(item.submissions || [])];
      if (submissions.length) submissions[submissions.length - 1] = { ...submissions[submissions.length - 1], reviewStatus: entry.decision, reviewNote: note || undefined, reviewedAt: now };
      return { ...item, status: entry.decision, reviewedAt: now, reviewNote: note || undefined, submissions };
    });
    if (decisions.size) throw domainError(`Unknown request item: ${[...decisions.keys()].join(", ")}.`);
    const updated = await saveIfUnchanged(before, { items, status: aggregateStatus(items) }, history);
    await writeAuditLog({ actor, action: "customerRequests.reviewed", resourceType: "customerRequests", resourceId: updated._id, resourceReferenceId: updated.referenceId, before: before.toObject(), after: updated.toObject(), req });
    publishRecordChange("customerRequests", updated);
    const rejected = history.filter((entry) => entry.action === "rejected");
    if (rejected.length) {
      await notifyCustomer(updated, {
        event: "customer_request_rejected",
        title: "Please resubmit some details",
        message: `${updated.title}: ${rejected.length} item${rejected.length === 1 ? "" : "s"} need${rejected.length === 1 ? "s" : ""} your attention.`
      });
    }
    return updated;
  },

  async adminCancel(id, data, actor, req) {
    const before = await CustomerRequest.findOne({ _id: id, ...clean });
    if (!before) throw notFound("Request not found.");
    if (before.status === "cancelled") return before;
    if (before.status === "verified") throw domainError("A fully verified request cannot be cancelled.");
    const updated = await saveIfUnchanged(before, { status: "cancelled" }, [{ at: new Date(), action: "cancelled", note: text(data?.reason) || undefined, actorType: "admin", actorId: actor?.id }]);
    await writeAuditLog({ actor, action: "customerRequests.cancelled", resourceType: "customerRequests", resourceId: updated._id, resourceReferenceId: updated.referenceId, before: before.toObject(), after: updated.toObject(), req });
    publishRecordChange("customerRequests", updated);
    return updated;
  },

  async customerList(query = {}, actor) {
    const filter = { customerId: actor.id, ...clean };
    if (query.entityType) filter.entityType = query.entityType;
    if (query.entityId) filter.entityId = query.entityId;
    filter.status = query.status ? query.status : { $ne: "cancelled" };
    const { page, limit, skip } = getPagination(query);
    const [rows, total] = await Promise.all([
      CustomerRequest.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      CustomerRequest.countDocuments(filter)
    ]);
    return { data: rows.map(customerView), meta: paginationMeta(page, limit, total) };
  },

  async customerSubmit(id, data, actor, req) {
    const before = await CustomerRequest.findOne({ _id: id, customerId: actor.id, ...clean });
    if (!before) throw notFound("Request not found.");
    if (before.status === "cancelled") throw domainError("This request was cancelled by Builtglory.");
    if (before.status === "verified") throw domainError("This request is already complete.");
    const answers = new Map((data.items || []).map((entry) => [entry.key, entry]));
    const now = new Date();
    const history = [];
    const items = [];
    for (const item of plain(before).items) {
      const answer = answers.get(item.key);
      answers.delete(item.key);
      if (!OPEN_ITEM_STATUSES.includes(item.status)) {
        if (answer) throw domainError(`${item.label} is already ${item.status === "verified" ? "verified" : "submitted"}.`);
        items.push(item);
        continue;
      }
      const isFile = FILE_KINDS.includes(item.kind);
      const value = !isFile && answer ? validateValue(item, answer.value) : null;
      const documentIds = isFile && answer ? await validateDocuments(before, item, answer.documentIds, actor) : [];
      const provided = isFile ? documentIds.length > 0 : value !== null;
      if (!provided) {
        if (item.required) throw domainError(`${item.label} is required.`);
        items.push(item);
        continue;
      }
      history.push({ at: now, action: "submitted", itemKey: item.key, actorType: "customer", actorId: actor.id });
      const submission = isFile ? { documentIds, submittedAt: now } : { value, submittedAt: now };
      items.push({
        ...item,
        status: "submitted",
        value: isFile ? undefined : value,
        documentIds: isFile ? documentIds : undefined,
        submittedAt: now,
        reviewNote: undefined,
        reviewedAt: undefined,
        submissions: [...(item.submissions || []), submission].slice(-20)
      });
    }
    if (answers.size) throw domainError(`Unknown request item: ${[...answers.keys()].join(", ")}.`);
    if (!history.length) throw domainError("Fill in at least one item before submitting.");
    const updated = await saveIfUnchanged(before, { items, status: aggregateStatus(items) }, history);
    await writeAuditLog({ actor, action: "customerRequests.submitted", resourceType: "customerRequests", resourceId: updated._id, resourceReferenceId: updated.referenceId, before: before.toObject(), after: updated.toObject(), req });
    publishRecordChange("customerRequests", updated);
    return customerView(updated);
  }
};
