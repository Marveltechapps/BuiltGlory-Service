import { createService } from "../../services/service.factory.js";
import { repository } from "./visits.repository.js";
import { Visit } from "./visits.model.js";
import { Property } from "../properties/properties.model.js";
import { User } from "../users/users.model.js";
import { BuyEnquiry } from "../buyEnquiries/buyEnquiries.model.js";
import { Acquisition } from "../acquisitions/acquisitions.model.js";
import { SellRequest } from "../sellRequests/sellRequests.model.js";
import { domainError } from "./visits.error.js";
import { visitDateTime } from "../../utils/visitTime.js";
import { getPagination, paginationMeta } from "../../utils/pagination.js";
import { advisorSummariesByIds } from "../../services/advisor.service.js";
const SELLER_DISPLAY_NAME = "Builtglory";
const baseService = createService({ collection: "visits", repository, workflowField: "status", workflowMap: "visitStatus", ownerField: "buyerId" });
const ACTIVE_SLOT_STATUSES = ["scheduled", "confirmed", "rescheduled"];
const SLOT_CAPACITY = 1;
const DEFAULT_SLOTS = {
  physical: ["9:00 AM", "10:00 AM", "11:00 AM", "12:00 PM", "2:00 PM", "3:00 PM", "4:00 PM", "5:00 PM", "6:00 PM"],
  virtual: ["9:00 AM", "10:30 AM", "2:00 PM", "4:30 PM", "6:00 PM"]
};
const dateKey = (value) => {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value || "").slice(0, 10);
};
const dayStart = (value) => new Date(`${dateKey(value)}T00:00:00.000Z`);
const addDays = (date, days) => new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
const normalizeSlot = (value) => String(value || "").trim().replace(/\s+/g, " ").toUpperCase();
const ensureSchedulableProperty = async (propertyId, visitType) => {
  const property = await Property.findOne({ _id: propertyId, status: { $in: ["available", "reserved", "under_construction"] }, isDeleted: { $ne: true } });
  if (!property || property.status === "sold") throw domainError("Visit requires a visible unsold property.");
  if (visitType === "physical" && !property.address?.locality) throw domainError("Physical visits require property location.");
  return property;
};
const slotCountMap = async ({ propertyId, visitType, from, to, excludeVisitId }) => {
  const query = {
    propertyId,
    visitType,
    status: { $in: ACTIVE_SLOT_STATUSES },
    isDeleted: { $ne: true },
    visitDate: { $gte: from, $lt: to }
  };
  if (excludeVisitId) query._id = { $ne: excludeVisitId };
  const visits = await Visit.find(query).select("visitDate visitTime").lean();
  return visits.reduce((map, visit) => {
    const key = `${dateKey(visit.visitDate)}|${normalizeSlot(visit.visitTime)}`;
    map.set(key, (map.get(key) || 0) + 1);
    return map;
  }, new Map());
};
const assertSlotAvailable = async (data, excludeVisitId) => {
  const from = dayStart(data.visitDate);
  const counts = await slotCountMap({ propertyId: data.propertyId, visitType: data.visitType, from, to: addDays(from, 1), excludeVisitId });
  const booked = counts.get(`${dateKey(data.visitDate)}|${normalizeSlot(data.visitTime)}`) || 0;
  if (booked >= SLOT_CAPACITY) throw domainError("Selected visit slot is no longer available. Please choose another time.");
};
const syncLinkedEnquiryStatus = async (visit, to) => {
  if (!visit.enquiryId) return;
  const targetStatus = to === "completed" ? "negotiating" : ["scheduled", "confirmed", "rescheduled"].includes(to) ? "visit_scheduled" : null;
  if (!targetStatus) return;
  const allowedFrom = targetStatus === "visit_scheduled" ? ["new", "responded"] : ["new", "responded", "visit_scheduled"];
  await BuyEnquiry.findOneAndUpdate(
    { _id: visit.enquiryId, status: { $in: allowedFrom }, isDeleted: { $ne: true } },
    { status: targetStatus }
  );
};
const VISIT_LANGUAGES = { english: "English", en: "English", tamil: "Tamil", ta: "Tamil", hindi: "Hindi", hi: "Hindi", kannada: "Kannada", kn: "Kannada" };
const normalizeVisitLanguage = (value) => {
  if (!value) return null;
  const raw = String(value).trim();
  return VISIT_LANGUAGES[raw.toLowerCase()] || (["English", "Tamil", "Hindi", "Kannada"].includes(raw) ? raw : null);
};
const propertyLocation = (property) => [property?.address?.locality || property?.address?.line1, property?.address?.city].filter(Boolean).join(", ");
const buyerSnapshotOf = (buyer) => ({ name: buyer?.name, phone: buyer?.phone, email: buyer?.email, userType: buyer?.userType });
const propertySnapshotOf = (property) => ({
  title: property?.title,
  price: property?.price,
  type: property?.type,
  location: propertyLocation(property),
  city: property?.address?.city,
  coverPhoto: property?.media?.coverPhoto || property?.media?.photos?.[0] || undefined
});
/** Visits booked from the apps before snapshots were stored have no buyer/property names; fill them for the dashboard. */
const withSnapshots = async (visits) => {
  const rows = visits.map((visit) => (typeof visit?.toObject === "function" ? visit.toObject() : visit));
  const missingBuyers = rows.filter((row) => !row.buyerSnapshot?.name).map((row) => row.buyerId);
  const missingProperties = rows.filter((row) => !row.propertySnapshot?.title).map((row) => row.propertyId);
  if (!missingBuyers.length && !missingProperties.length) return rows;
  const [buyers, properties] = await Promise.all([
    missingBuyers.length ? User.find({ _id: { $in: missingBuyers } }).select("name phone email userType").lean() : [],
    missingProperties.length ? Property.find({ _id: { $in: missingProperties } }).select("title price type address media.coverPhoto media.photos").lean() : []
  ]);
  const buyerById = new Map(buyers.map((buyer) => [String(buyer._id), buyer]));
  const propertyById = new Map(properties.map((property) => [String(property._id), property]));
  return rows.map((row) => {
    const buyer = buyerById.get(String(row.buyerId));
    const property = propertyById.get(String(row.propertyId));
    return {
      ...row,
      ...(buyer ? { buyerSnapshot: { ...buyerSnapshotOf(buyer), ...(row.buyerSnapshot || {}), name: buyer.name } } : {}),
      ...(property ? { propertySnapshot: { ...propertySnapshotOf(property), ...(row.propertySnapshot || {}), title: property.title } } : {})
    };
  });
};
export const service = {
  ...baseService,
  async list(query, actor) {
    const result = await baseService.list(query, actor);
    return { ...result, data: await withSnapshots(result.data) };
  },
  async get(id, actor) {
    const [visit] = await withSnapshots([await baseService.get(id, actor)]);
    return visit;
  },
  async listMine(actor, query = {}) {
    const { page, limit, skip } = getPagination(query);
    const filter = { buyerId: actor.id, isDeleted: { $ne: true } };
    if (query.status) filter.status = query.status;
    if (query.visitType) filter.visitType = query.visitType;
    const sort = query.sort === "oldest" ? { visitDate: 1 } : { visitDate: -1 };
    const [visits, total] = await Promise.all([
      Visit.find(filter).sort(sort).skip(skip).limit(limit).lean(),
      Visit.countDocuments(filter)
    ]);
    const properties = visits.length
      ? await Property.find({ _id: { $in: visits.map((visit) => visit.propertyId) } }).select("title price address media.coverPhoto media.photos assignedTo").lean()
      : [];
    const byId = new Map(properties.map((property) => [String(property._id), property]));
    const advisorIdFor = (visit) => visit.assignedAdmin || byId.get(String(visit.propertyId))?.assignedTo;
    const advisors = await advisorSummariesByIds(visits.map(advisorIdFor));
    return {
      data: visits.map((visit) => {
        const property = byId.get(String(visit.propertyId));
        return {
          ...visit,
          propertySnapshot: {
            title: property?.title || "",
            location: propertyLocation(property),
            price: property?.price ?? null,
            coverPhoto: property?.media?.coverPhoto || property?.media?.photos?.[0] || null
          },
          // Buyers only ever transact with Builtglory; the original owner is never exposed.
          sellerDisplayName: SELLER_DISPLAY_NAME,
          assignedAdvisor: advisors.get(String(advisorIdFor(visit) || "")) || null
        };
      }),
      meta: paginationMeta(page, limit, total)
    };
  },
  async availability(query) {
    const visitType = query.visitType || "physical";
    await ensureSchedulableProperty(query.propertyId, visitType);
    const from = dayStart(query.from || addDays(dayStart(new Date()), 1));
    const days = Math.min(Math.max(Number(query.days || 7), 1), 30);
    const to = addDays(from, days);
    const slots = DEFAULT_SLOTS[visitType] || DEFAULT_SLOTS.physical;
    const counts = await slotCountMap({ propertyId: query.propertyId, visitType, from, to });
    return {
      propertyId: query.propertyId,
      visitType,
      timezone: "Asia/Kolkata",
      from: dateKey(from),
      to: dateKey(addDays(to, -1)),
      days: Array.from({ length: days }).map((_, index) => {
        const date = dateKey(addDays(from, index));
        return {
          date,
          slots: slots.map((time) => {
            const bookedCount = counts.get(`${date}|${normalizeSlot(time)}`) || 0;
            const remainingCapacity = Math.max(SLOT_CAPACITY - bookedCount, 0);
            return {
              time,
              available: remainingCapacity > 0,
              status: remainingCapacity > 0 ? "available" : "booked",
              remainingCapacity,
              bookedCount
            };
          })
        };
      })
    };
  },
  async create(data, actor) {
    const buyerId = actor?.type === "admin" ? data.buyerId : actor?.id;
    if (actor?.type === "admin" && !buyerId) throw domainError("buyerId is required to schedule a visit.");
    const buyer = await User.findById(buyerId);
    if (!buyer || buyer.isBlocked || buyer.isActive === false) throw domainError("Blocked or inactive customers cannot schedule visits.");
    const property = await ensureSchedulableProperty(data.propertyId, data.visitType);
    if (visitDateTime(data) <= new Date()) throw domainError("Visit date and time must be in the future.");
    await assertSlotAvailable(data);
    const preferredLanguage = normalizeVisitLanguage(data.language || data.preferredLanguage);
    if ((data.language || data.preferredLanguage) && !preferredLanguage) throw domainError("Choose English, Tamil, Hindi, or Kannada for the video call.");
    const visitBody = { ...data };
    delete visitBody.language;
    const visit = await baseService.create({
      ...visitBody,
      preferredLanguage,
      buyerId: buyer._id,
      buyerSnapshot: buyerSnapshotOf(buyer),
      propertySnapshot: propertySnapshotOf(property),
      ...(actor?.type === "admin" ? { assignedAdmin: data.assignedAdmin || actor.id } : {})
    }, actor);
    await Property.updateOne({ _id: data.propertyId }, { $inc: { "metrics.visits": 1 } });
    if (property?.acquisitionId) {
      const acquisition = await Acquisition.findById(property.acquisitionId).select("sellRequestId").lean();
      if (acquisition?.sellRequestId) await SellRequest.updateOne({ _id: acquisition.sellRequestId }, { $inc: { "metrics.visitCount": 1 } });
    }
    try {
      const { incrementPropertyDailyStat } = await import("../properties/properties.dailyStats.service.js");
      await incrementPropertyDailyStat(data.propertyId, "visits");
    } catch { /* metrics side-effect */ }
    await syncLinkedEnquiryStatus(visit, visit.status);
    return visit;
  },
  async transition(id, to, actor, req, extra = {}) {
    const before = await repository.findById(id);
    const statusUnchanged = before.status === to;
    if (extra.callLog) {
      extra.$push = { ...(extra.$push || {}), callLogs: { ...extra.callLog, calledAt: extra.callLog.calledAt || new Date(), calledBy: actor?.id } };
      delete extra.callLog;
    }
    if (extra.note) {
      extra.$push = { ...(extra.$push || {}), notes: { text: extra.note.text, createdAt: new Date(), createdBy: actor?.id } };
      delete extra.note;
    }
    if (extra.visitNotes) {
      extra.notes = extra.visitNotes.map((note) => ({ text: note.text, createdAt: note.createdAt || new Date(), createdBy: actor?.id }));
      delete extra.visitNotes;
    }
    if (!statusUnchanged && to === "rescheduled") {
      if (!extra.visitDate || !extra.visitTime || visitDateTime(extra) <= new Date()) throw domainError("Reschedule requires a future visit date and time.");
      await assertSlotAvailable({ propertyId: before.propertyId, visitType: before.visitType, ...extra }, id);
      extra.$push = { ...(extra.$push || {}), rescheduleHistory: { previousDate: before.visitDate, previousTime: before.visitTime, newDate: extra.visitDate, newTime: extra.visitTime, reason: extra.reason, actorType: actor?.type, actorId: actor?.id, changedAt: new Date() } };
      extra.$inc = { rescheduleCount: 1 };
    }
    if (!statusUnchanged && to === "cancelled") {
      if (!extra.reason && !extra.cancelReason) throw domainError("Cancellation requires a reason.");
      extra.cancelReason = extra.cancelReason || extra.reason;
    }
    if (!statusUnchanged && to === "confirmed" && before.visitType === "virtual" && !(before.meetingLink || extra.meetingLink)) throw domainError("Virtual visits require a meeting link before confirmation.");
    if (!statusUnchanged && to === "completed") {
      const saved = before.feedback?.toObject?.() || before.feedback || {};
      const feedback = extra.feedback?.buyerInterest ? extra.feedback : saved;
      if (!feedback.buyerInterest || !feedback.notes || !feedback.nextAction) throw domainError("Completed visits require feedback.");
      extra.feedback = { ...feedback, completedAt: feedback.completedAt || new Date() };
    }
    const visit = await baseService.transition(id, to, actor, req, extra);
    await syncLinkedEnquiryStatus(visit, to);
    return visit;
  }
};