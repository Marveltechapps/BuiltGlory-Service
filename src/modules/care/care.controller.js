import { asyncHandler } from "../../utils/asyncHandler.js";
import { created, ok } from "../../utils/response.js";
import { service } from "./care.service.js";

const route = (fn) => asyncHandler(async (req, res) => ok(res, await fn(req)));
const routeCreated = (fn) => asyncHandler(async (req, res) => created(res, await fn(req)));

export const controller = {
  staff: route(() => service.staff()),
  createStaff: routeCreated((req) => service.createStaff(req.body, req.actor)),
  updateStaff: route((req) => service.updateStaff(req.params.id, req.body, req.actor)),
  deleteStaff: route((req) => service.deleteStaff(req.params.id, req.actor)),

  extMap: route((req) => service.extMap(req.params.type)),
  saveExt: route((req) => service.saveExt(req.params.type, req.params.id, req.body, req.actor)),

  categories: route(() => service.categories()),
  saveCategories: route((req) => service.saveCategories(req.body.items, req.actor)),
  filters: route(() => service.filters()),
  saveFilters: route((req) => service.saveFilters(req.body, req.actor)),
  settings: route(() => service.settings()),
  saveSettings: route((req) => service.saveSettings(req.body, req.actor)),
  home: route(() => service.home()),
  saveHome: route((req) => service.saveHome(req.body, req.actor)),

  contracts: route(() => service.contracts()),
  contract: route((req) => service.contract(req.params.id)),
  createContract: routeCreated((req) => service.createContract(req.body, req.actor)),
  saveContract: route((req) => service.saveContract(req.params.id, req.body, req.actor)),

  drafts: route(() => service.drafts()),
  saveDraft: route((req) => service.saveDraft(req.params.id, req.body, req.actor)),

  banners: route(() => service.listBanners()),
  createBanner: routeCreated((req) => service.createBanner(req.body, req.actor)),
  saveBanner: route((req) => service.saveBanner(req.params.id, req.body, req.actor)),
  deleteBanner: route((req) => service.deleteBanner(req.params.id, req.actor)),
  reorderBanners: route((req) => service.reorderBanners(req.body.ids, req.actor)),

  savedSearches: route(() => service.savedSearches()),
  saveSavedSearch: route((req) => service.saveSavedSearch(req.params.id, req.body, req.actor)),

  templates: route(() => service.templates()),
  saveTemplate: route((req) => service.saveTemplate(req.params.event, req.body, req.actor)),

  alerts: route(() => service.alerts()),
  escalate: route((req) => service.escalate(req.params.id, req.body, req.actor)),
  overview: route(() => service.overview())
};
