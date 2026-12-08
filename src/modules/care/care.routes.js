import { Router } from "express";
import { authenticate, requireAnyPermission } from "../../middleware/auth.js";
import { validateZod } from "../../middleware/validateZod.js";
import { controller } from "./care.controller.js";
import {
  createBannerSchema,
  createContractSchema,
  createStaffSchema,
  escalateSchema,
  extTypeParam,
  idParam,
  looseIdParam,
  reorderBannersSchema,
  saveCategoriesSchema,
  saveDraftSchema,
  saveExtSchema,
  saveFiltersSchema,
  saveHomeSchema,
  saveSavedSearchSchema,
  saveSettingsSchema,
  saveTemplateSchema,
  updateBannerSchema,
  updateContractSchema,
  updateStaffSchema
} from "./care.schemas.js";

const router = Router();

const admin = authenticate("admin");
const any = (permissions) => requireAnyPermission(permissions);

const staffWrite = ["nri.write", "maintenance.jobs"];
const nriRead = ["nri.read", "maintenance.jobs"];
const nriPatch = ["nri.write", "nri.quote", "maintenance.jobs"];
const catalogWrite = ["properties.write", "content.write"];
const filtersAccess = ["properties.write"];
const settingsRead = ["admin.access.manage", "audit.read"];
const settingsWrite = ["admin.access.manage"];
const homeAccess = ["properties.write", "admin.access.manage"];
const bannerAccess = ["properties.write", "admin.access.manage"];
const templateAccess = ["admin.access.manage", "properties.write"];
const alertsRead = ["admin.access.manage", "audit.read", "enquiries.read"];
const alertsEscalate = ["admin.access.manage", "enquiries.write"];
const draftsRead = ["acquisitions.read", "enquiries.read"];
const draftsWrite = ["enquiries.write", "acquisitions.write"];

const EXT_READ = {
  callbacks: ["enquiries.read", "nri.read"],
  buyEnquiries: ["enquiries.read", "nri.read"],
  visits: ["visits.read", "enquiries.read", "nri.read"],
  sellRequests: ["acquisitions.read", "enquiries.read"],
  properties: ["properties.read"],
  users: ["users.read"]
};
const EXT_WRITE = {
  callbacks: ["enquiries.write", "nri.write"],
  buyEnquiries: ["enquiries.write", "nri.write"],
  visits: ["visits.write", "enquiries.write", "nri.write"],
  sellRequests: ["acquisitions.write", "enquiries.write"],
  properties: ["properties.write"],
  users: ["users.write"]
};

/** Picks the permission list by `:type`; an unknown type falls through so validation answers with 400. */
const extPermission = (map) => (req, res, next) => {
  const permissions = map[req.params.type];
  if (!permissions) return next();
  return requireAnyPermission(permissions)(req, res, next);
};

// staff
router.get("/admin/care/staff", admin, controller.staff);
router.post("/admin/care/staff", admin, any(staffWrite), validateZod(createStaffSchema), controller.createStaff);
router.patch("/admin/care/staff/:id", admin, any(staffWrite), validateZod(updateStaffSchema), controller.updateStaff);
router.delete("/admin/care/staff/:id", admin, any(staffWrite), validateZod(looseIdParam), controller.deleteStaff);

// extensions
router.get("/admin/care/ext/:type", admin, extPermission(EXT_READ), validateZod(extTypeParam), controller.extMap);
router.patch("/admin/care/ext/:type/:id", admin, extPermission(EXT_WRITE), validateZod(saveExtSchema), controller.saveExt);

// categories / filters / settings / home
router.get("/admin/care/categories", admin, any(catalogWrite), controller.categories);
router.patch("/admin/care/categories", admin, any(catalogWrite), validateZod(saveCategoriesSchema), controller.saveCategories);
router.get("/admin/care/filters", admin, any(filtersAccess), controller.filters);
router.patch("/admin/care/filters", admin, any(filtersAccess), validateZod(saveFiltersSchema), controller.saveFilters);
router.get("/admin/care/settings", admin, any(settingsRead), controller.settings);
router.patch("/admin/care/settings", admin, any(settingsWrite), validateZod(saveSettingsSchema), controller.saveSettings);
router.get("/admin/care/home", admin, any(homeAccess), controller.home);
router.patch("/admin/care/home", admin, any(homeAccess), validateZod(saveHomeSchema), controller.saveHome);

// NRI contracts
router.get("/admin/care/nri", admin, any(nriRead), controller.contracts);
router.post("/admin/care/nri", admin, any(["nri.write"]), validateZod(createContractSchema), controller.createContract);
router.get("/admin/care/nri/:id", admin, any(nriRead), validateZod(idParam), controller.contract);
router.patch("/admin/care/nri/:id", admin, any(nriPatch), validateZod(updateContractSchema), controller.saveContract);

// sell drafts
router.get("/admin/care/sell-drafts", admin, any(draftsRead), controller.drafts);
router.patch("/admin/care/sell-drafts/:id", admin, any(draftsWrite), validateZod(saveDraftSchema), controller.saveDraft);

// banners (the static `order` route must be registered before `/:id`)
router.get("/admin/care/banners", admin, any(bannerAccess), controller.banners);
router.post("/admin/care/banners", admin, any(bannerAccess), validateZod(createBannerSchema), controller.createBanner);
router.patch("/admin/care/banners/order", admin, any(bannerAccess), validateZod(reorderBannersSchema), controller.reorderBanners);
router.patch("/admin/care/banners/:id", admin, any(bannerAccess), validateZod(updateBannerSchema), controller.saveBanner);
router.delete("/admin/care/banners/:id", admin, any(bannerAccess), validateZod(idParam), controller.deleteBanner);

// saved searches
router.get("/admin/care/saved-searches", admin, any(bannerAccess), controller.savedSearches);
router.patch("/admin/care/saved-searches/:id", admin, any(bannerAccess), validateZod(saveSavedSearchSchema), controller.saveSavedSearch);

// notification templates
router.get("/admin/care/notification-templates", admin, any(templateAccess), controller.templates);
router.patch("/admin/care/notification-templates/:event", admin, any(templateAccess), validateZod(saveTemplateSchema), controller.saveTemplate);

// SLA alerts and overview
router.get("/admin/care/alerts", admin, any(alertsRead), controller.alerts);
router.post("/admin/care/alerts/:id/escalate", admin, any(alertsEscalate), validateZod(escalateSchema), controller.escalate);
router.get("/admin/care/overview", admin, controller.overview);

export default router;
