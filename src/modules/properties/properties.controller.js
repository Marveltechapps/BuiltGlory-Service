import { createController } from "../../utils/controller.factory.js";
import { service } from "./properties.service.js";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { service as documentService } from "../documents/documents.service.js";
import { badRequest, forbidden, notFound } from "./properties.error.js";
import { PropertyImportJob } from "./properties.importJob.model.js";
import { Property } from "./properties.model.js";
import { bulkTemplateFields, FEATURED_LIMIT, importJobQuery, importJobPopulate, parseBulkRows, validateBulkRows, mapBulkRowToProperty, propertyToTemplateRow, mapPropertyQuery } from "./properties.bulkImport.js";
import { hasCoordinates, resolveAddressCoordinates } from "../geo/geo.coordinates.js";
import { advisorSummaryById } from "../../services/advisor.service.js";

// Reserved and sold units are not offered as available catalogue results.
const PUBLIC_STATUSES = ["available", "under_construction"];
/** Public detail may also open sold listings (recently-sold / sold-out deep links). Save still excludes sold. */
const PUBLIC_DETAIL_STATUSES = [...PUBLIC_STATUSES, "sold"];
const publicPropertySelect = "-savedByUsers -assignedTo -sourceSheet -acquisitionId -deletedBy";
/** Detail loads assignedTo only to build assignedAdvisor; toPublicProperty strips the raw id. */
const publicDetailSelect = "-savedByUsers -sourceSheet -acquisitionId -deletedBy";
const toPublicProperty = (doc) => {
  if (!doc) return doc;
  const plain = typeof doc.toObject === "function" ? doc.toObject() : { ...doc };
  delete plain.savedByUsers;
  delete plain.assignedTo;
  delete plain.sourceSheet;
  delete plain.acquisitionId;
  delete plain.deletedBy;
  if (plain.verification) {
    const { verifiedBy: _verifiedBy, ...verification } = plain.verification;
    for (const key of ["title", "legal", "site"]) {
      if (verification[key]) {
        const { checkedBy: _checkedBy, ...check } = verification[key];
        verification[key] = check;
      }
    }
    plain.verification = verification;
  }
  plain.isVerified = Boolean(plain.verification?.isVerified);
  if (!plain.offer?.label || (plain.offer.expiresAt && new Date(plain.offer.expiresAt) <= new Date())) plain.offer = null;
  return plain;
};

/** One listing: look the address up and store the point so every client map can pin it. */
const withMapPoint = async (doc) => {
  const plain = toPublicProperty(doc);
  if (!plain?.address) return plain;
  const resolved = await resolveAddressCoordinates(plain.address, { refine: true });
  if (!hasCoordinates(resolved)) return plain;
  const unchanged = Number(plain.address.latitude) === resolved.latitude && Number(plain.address.longitude) === resolved.longitude && plain.address.location?.coordinates?.[0] === resolved.longitude;
  plain.address = { ...plain.address, latitude: resolved.latitude, longitude: resolved.longitude, location: resolved.location };
  if (plain._id && !unchanged) {
    Property.updateOne(
      { _id: plain._id },
      { $set: { "address.latitude": resolved.latitude, "address.longitude": resolved.longitude, "address.location": resolved.location } }
    ).catch(() => {});
  }
  return plain;
};

export const controller = {
  ...createController(service, { idParam: "propertyId" }),
  getProperties: asyncHandler(async (req, res) => {
    const recentlySold = req.query.recentlySold === true || req.query.recentlySold === "true";
    const query = {
      ...req.query,
      status: recentlySold ? "sold" : PUBLIC_STATUSES,
      isVisibleOnApp: true,
      includeDeleted: false,
      deletedOnly: false
    };
    delete query.assignedTo;
    const result = await service.list(mapPropertyQuery(query), req.actor);
    res.json({ data: (result.data || []).map(toPublicProperty), meta: { ...result.meta, requestId: res.locals.requestId } });
  }),
  getPropertiesById: asyncHandler(async (req, res) => {
    const { Property } = await import("./properties.model.js");
    const data = await Property.findOne({ _id: req.params.propertyId, status: { $in: PUBLIC_DETAIL_STATUSES }, isVisibleOnApp: { $ne: false }, isDeleted: { $ne: true } }).select(publicDetailSelect);
    if (!data) throw notFound("Property not found.");
    const { incrementPropertyDailyStat } = await import("./properties.dailyStats.service.js");
    await incrementPropertyDailyStat(data._id, "views");
    const assignedAdvisor = await advisorSummaryById(data.assignedTo);
    res.json({ data: { ...(await withMapPoint(data)), assignedAdvisor }, meta: { requestId: res.locals.requestId } });
  }),
  createPropertiesSave: asyncHandler(async (req, res) => {
    const { Property } = await import("./properties.model.js");
    const { Favorite } = await import("./properties.favorite.model.js");
    const property = await Property.findOne({ _id: req.params.propertyId, status: { $in: ["available", "reserved", "under_construction"] }, isDeleted: { $ne: true } });
    if (!property) throw notFound("Property not found.");
    const alreadySaved = property.savedByUsers?.some((id) => String(id) === String(req.actor.id));
    if (!alreadySaved) {
      property.savedByUsers.push(req.actor.id);
      property.metrics.savedCount += 1;
      await property.save();
    }
    try {
      await Favorite.create({
        userId: req.actor.id,
        propertyId: property._id,
        priceAtSave: property.price ?? 0,
        notifyOnPriceDrop: true
      });
    } catch (error) {
      if (error?.code !== 11000) throw error;
    }
    if (!alreadySaved) {
      const { incrementPropertyDailyStat } = await import("./properties.dailyStats.service.js");
      await incrementPropertyDailyStat(property._id, "saves");
    }
    res.json({ data: toPublicProperty(property), meta: { requestId: res.locals.requestId } });
  }),
  removePropertiesSave: asyncHandler(async (req, res) => {
    const { Property } = await import("./properties.model.js");
    const { Favorite } = await import("./properties.favorite.model.js");
    const property = await Property.findOne({ _id: req.params.propertyId, savedByUsers: req.actor.id, isDeleted: { $ne: true } });
    if (property) {
      property.savedByUsers = property.savedByUsers.filter((id) => String(id) !== String(req.actor.id));
      property.metrics.savedCount = Math.max(0, property.metrics.savedCount - 1);
      await property.save();
    }
    await Favorite.deleteOne({ userId: req.actor.id, propertyId: req.params.propertyId });
    res.status(204).send();
  }),
  getMeFavorites: asyncHandler(async (req, res) => {
    const { Property } = await import("./properties.model.js");
    const { Favorite } = await import("./properties.favorite.model.js");
    const favorites = await Favorite.find({ userId: req.actor.id }).sort({ createdAt: -1 }).select("propertyId").lean();
    let propertyIds = favorites.map((item) => item.propertyId);
    if (!propertyIds.length) {
      const legacy = await Property.find({ savedByUsers: req.actor.id, status: { $in: PUBLIC_STATUSES }, isDeleted: { $ne: true } }).select("_id");
      propertyIds = legacy.map((item) => item._id);
    }
    const data = propertyIds.length
      ? await Property.find({ _id: { $in: propertyIds }, status: { $in: PUBLIC_STATUSES }, isDeleted: { $ne: true } }).select(publicPropertySelect)
      : [];
    const order = new Map(propertyIds.map((id, index) => [String(id), index]));
    data.sort((a, b) => (order.get(String(a._id)) ?? 0) - (order.get(String(b._id)) ?? 0));
    res.json({ data, meta: { requestId: res.locals.requestId } });
  }),
  getAdminProperties: asyncHandler(async (req, res) => { const result = await service.list(mapPropertyQuery(req.query), req.actor); res.json({ data: result.data, meta: { ...result.meta, requestId: res.locals.requestId } }); }),
  getAdminPropertiesImportJobs: asyncHandler(async (req, res) => {
    const page = Math.max(Number(req.query.page) || 1, 1);
    const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 100);
    const skip = (page - 1) * limit;
    const [data, total] = await Promise.all([
      importJobPopulate(PropertyImportJob.find({}).sort({ createdAt: -1 }).skip(skip).limit(limit)),
      PropertyImportJob.countDocuments({})
    ]);
    res.json({ data, meta: { requestId: res.locals.requestId, page, limit, total, totalPages: Math.ceil(total / limit) || 0 } });
  }),
  getAdminImportJobs: asyncHandler(async (req, res) => {
    const page = Math.max(Number(req.query.page) || 1, 1);
    const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 100);
    const skip = (page - 1) * limit;
    const [data, total] = await Promise.all([
      importJobPopulate(PropertyImportJob.find({}).sort({ createdAt: -1 }).skip(skip).limit(limit)),
      PropertyImportJob.countDocuments({})
    ]);
    res.json({ data, meta: { requestId: res.locals.requestId, page, limit, total, totalPages: Math.ceil(total / limit) || 0 } });
  }),
  getAdminImportJobsById: asyncHandler(async (req, res) => {
    const data = await importJobPopulate(PropertyImportJob.findOne(importJobQuery(req.params.id)));
    if (!data) throw notFound("Import job not found.");
    res.json({ data, meta: { requestId: res.locals.requestId } });
  }),
  getAdminPropertiesBulkTemplate: asyncHandler(async (req, res) => {
    const mode = req.query.mode === "valued" ? "valued" : "empty";
    const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);
    const total = mode === "valued" ? await Property.countDocuments({ isDeleted: { $ne: true } }) : 0;
    const rows = mode === "valued"
      ? (await Property.find({ isDeleted: { $ne: true } }).sort({ updatedAt: -1, createdAt: -1 }).limit(limit).lean()).map(propertyToTemplateRow)
      : [];
    res.json({ data: { mode, fields: bulkTemplateFields, rows }, meta: { requestId: res.locals.requestId, total, limit } });
  }),
  createAdminImportJobsUndo: asyncHandler(async (req, res) => {
    const job = await PropertyImportJob.findOne(importJobQuery(req.params.id));
    if (!job) throw notFound("Import job not found.");
    if (job.status === "reverted") throw badRequest("Import job has already been reverted.");
    if (!job.importedProperties?.length) throw badRequest("This import job did not create any properties.");
    const now = new Date();
    const result = await Property.updateMany(
      { _id: { $in: job.importedProperties }, source: "bulk_upload", isDeleted: { $ne: true } },
      { $set: { isDeleted: true, deletedAt: now, deletedBy: req.actor.id } }
    );
    job.status = "reverted";
    job.revertedAt = now;
    job.revertedBy = req.actor.id;
    await job.save();
    const data = await importJobPopulate(PropertyImportJob.findById(job._id));
    res.json({ data: { job: data, revertedCount: result.modifiedCount || 0 }, meta: { requestId: res.locals.requestId } });
  }),
  updateAdminPropertiesById: asyncHandler(async (req, res, next) => {
    if ((req.body.isFeatured !== undefined || req.body.isUpcoming !== undefined) && req.actor.role !== "super_admin" && !req.actor.permissions?.includes("properties.publish")) return next(forbidden("Publishing and editorial flags require properties.publish."));
    if (req.body.isFeatured === true) {
      const featuredCount = await Property.countDocuments({ _id: { $ne: req.params.propertyId }, isFeatured: true, isDeleted: { $ne: true } });
      if (featuredCount >= FEATURED_LIMIT) throw badRequest(`Only ${FEATURED_LIMIT} properties can be featured at a time.`);
    }
    const data = await service.update(req.params.propertyId, req.body, req.actor, req);
    import("../../realtime/chatSocket.js")
      .then((mod) => mod.publishCatalogChanged(["properties"], { propertyId: String(req.params.propertyId), action: "update" }))
      .catch(() => {});
    res.json({ data, meta: { requestId: res.locals.requestId } });
  }),
  removeAdminPropertiesById: asyncHandler(async (req, res) => {
    const data = await service.remove(req.params.propertyId, req.actor, req);
    import("../../realtime/chatSocket.js")
      .then((mod) => mod.publishCatalogChanged(["properties"], { propertyId: String(req.params.propertyId), action: "remove" }))
      .catch(() => {});
    res.json({ data, meta: { requestId: res.locals.requestId } });
  }),
  updateAdminPropertiesRestore: asyncHandler(async (req, res) => {
    const data = await Property.findOneAndUpdate(
      { _id: req.params.propertyId, isDeleted: true },
      { $set: { isDeleted: false }, $unset: { deletedAt: "", deletedBy: "" } },
      { new: true, runValidators: true }
    );
    if (!data) throw notFound("Property not found in trash.");
    import("../../realtime/chatSocket.js")
      .then((mod) => mod.publishCatalogChanged(["properties"], { propertyId: String(req.params.propertyId), action: "restore" }))
      .catch(() => {});
    res.json({ data, meta: { requestId: res.locals.requestId } });
  }),
  removeAdminPropertiesPermanent: asyncHandler(async (req, res) => {
    const data = await Property.findOneAndDelete({ _id: req.params.propertyId, isDeleted: true });
    if (!data) throw notFound("Property not found in trash.");
    import("../../realtime/chatSocket.js")
      .then((mod) => mod.publishCatalogChanged(["properties"], { propertyId: String(req.params.propertyId), action: "purge" }))
      .catch(() => {});
    res.json({ data, meta: { requestId: res.locals.requestId } });
  }),
  createAdminPropertiesMedia: asyncHandler(async (req, res) => {
    const { Property } = await import("./properties.model.js");
    const property = await Property.findOne({ _id: req.params.propertyId, isDeleted: { $ne: true } });
    if (!property) return res.status(404).json({ error: { code: "NOT_FOUND", message: "Property not found.", details: [] }, meta: { requestId: res.locals.requestId } });
    const kind = String(req.body.documentType || "photo");
    const documents = [];
    for (const file of req.files || []) {
      documents.push(await documentService.createFromMultipart({ file, body: { ownerType: "property", ownerId: property._id, purpose: "property_media", documentType: kind } }, req.actor));
    }
    // A clean multipart upload is stored as status "uploaded", not "verified".
    const usable = documents.filter((doc) => doc.url && doc.scanStatus === "clean" && ["uploaded", "verified"].includes(doc.status));
    const urls = usable.map((doc) => doc.url);
    if (urls.length) {
      property.media = property.media || {};
      if (kind === "drone_image") property.media.droneImageUrl = urls[0];
      else if (kind === "floor_plan") property.media.floorPlanUrl = urls[0];
      else {
        property.media.photos = [...(property.media.photos || []), ...urls];
        property.media.photoDocumentIds = [...(property.media.photoDocumentIds || []), ...usable.map((doc) => doc._id)];
        if (!property.media.coverPhoto) property.media.coverPhoto = urls[0];
      }
      property.markModified("media");
      await property.save();
      import("../../realtime/chatSocket.js")
        .then((mod) => mod.publishCatalogChanged(["properties"], { propertyId: String(property._id), action: "media" }))
        .catch(() => {});
    }
    const pendingReview = documents.filter((doc) => !(doc.url && doc.scanStatus === "clean" && ["uploaded", "verified"].includes(doc.status))).length;
    res.status(201).json({ data: { property, documents, pendingReview }, meta: { requestId: res.locals.requestId } });
  }),
  createAdminPropertiesBulkUpload: asyncHandler(async (req, res) => {
    const rows = await parseBulkRows(req.file);
    const errors = validateBulkRows(rows);
    const rejectedRows = new Set(errors.map((error) => error.row));
    const rowsAccepted = rows.length - rejectedRows.size;
    const rowsRejected = rejectedRows.size;
    const referenceId = `IMPORT-${new Date().getUTCFullYear()}-${Date.now()}`;
    const createdProperties = [];
    const job = await PropertyImportJob.create({
      referenceId,
      fileName: req.file?.originalname || "upload",
      status: errors.length === 0 ? "processing" : "rejected",
      rowsTotal: rows.length,
      rowsAccepted: 0,
      rowsRejected,
      errors,
      importedProperties: [],
      requestedBy: req.actor.id
    });
    if (!errors.length) {
      try {
        createdProperties.push(
          ...await Property.insertMany(
            rows.map((row, index) => mapBulkRowToProperty(row, referenceId, index, job._id)),
            { ordered: true }
          )
        );
        job.status = "completed";
        job.rowsAccepted = createdProperties.length;
        job.importedProperties = createdProperties.map((property) => property._id);
        job.completedAt = new Date();
        await job.save();
        import("../../realtime/chatSocket.js")
          .then((mod) => mod.publishCatalogChanged(["properties"], {
            importJobId: String(job._id),
            referenceId: job.referenceId,
            count: createdProperties.length
          }))
          .catch(() => {});
      } catch (error) {
        job.status = "rejected";
        job.rowsRejected = rows.length;
        job.errors = [...(job.errors || []), { row: 0, field: "file", message: error.message }];
        job.completedAt = new Date();
        await job.save();
        if (createdProperties.length) {
          await Property.updateMany(
            { _id: { $in: createdProperties.map((property) => property._id) } },
            { $set: { isDeleted: true, deletedAt: new Date(), deletedBy: req.actor.id } }
          ).catch(() => {});
        }
        throw badRequest("Could not import properties. Check for duplicate property IDs or invalid row values.", [{ field: "file", message: error.message }]);
      }
    } else {
      job.completedAt = new Date();
      await job.save();
    }
    const data = await importJobPopulate(PropertyImportJob.findById(job._id));
    res.status(201).json({ data: { valid: errors.length === 0 && job.status === "completed", rowsAccepted: job.rowsAccepted, rowsRejected: job.rowsRejected, errors, job: data }, meta: { requestId: res.locals.requestId } });
  })
};
