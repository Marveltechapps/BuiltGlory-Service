import { OrganicPage } from "./organic.page.model.js";
import { OrganicBytes } from "./organic.bytes.model.js";
import { OrganicLeadTag } from "./organic.leadTag.model.js";
import { createRepository } from "../../database/repository.factory.js";

/** The organic collections are singleton-style (no soft delete), so the service mostly uses the models directly. */
export const repository = {
  page: createRepository(OrganicPage),
  bytes: createRepository(OrganicBytes),
  leadTags: createRepository(OrganicLeadTag),
  OrganicPage,
  OrganicBytes,
  OrganicLeadTag
};
