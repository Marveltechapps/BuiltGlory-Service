import ExcelJS from "exceljs";
import { env } from "../../config/env.js";
import { badRequest } from "./properties.error.js";
/** Always required for a filled Master Sheet row. */
const requiredBulkFields = ["title", "type"];
/** Required only when that column exists in the uploaded sheet (blank Price/Pincode cells are allowed). */
const conditionalBulkFields = ["city", "locality"];
const isAbsoluteMediaUrl = (value) => /^(https?|data):/i.test(String(value || "").trim());
const stripTrailingSlash = (value) => String(value || "").replace(/\/+$/, "");
const mediaBaseUrl = () => stripTrailingSlash(env.APP_PUBLIC_URL || env.LOCAL_STORAGE_PUBLIC_URL || "");
/** Absolute http(s) URLs stay as-is; site-absolute paths use APP_PUBLIC_URL; storage keys use LOCAL_STORAGE_PUBLIC_URL. */
const resolveMediaUrl = (value) => {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  if (isAbsoluteMediaUrl(raw)) return raw;
  const appBase = stripTrailingSlash(env.APP_PUBLIC_URL || "");
  const storageBase = stripTrailingSlash(env.LOCAL_STORAGE_PUBLIC_URL || "");
  if (raw.startsWith("/")) {
    const base = appBase || storageBase;
    if (!base) return raw;
    return `${base}${raw}`;
  }
  const base = storageBase || appBase;
  if (!base) return raw;
  return `${base}/${raw}`;
};
const splitMediaValues = (value) => String(value ?? "").split(/[,;]/).map((item) => item.trim()).filter(Boolean);
const resolveMediaList = (value) => splitMediaValues(value).map(resolveMediaUrl).filter(Boolean);
const coreTemplateFields = [
  { key: "propertyId", label: "Property ID", required: false, editable: false, type: "text" },
  { key: "referenceId", label: "Reference ID", required: false, editable: false, type: "text" },
  { key: "title", label: "Title", required: true, editable: true, type: "text" },
  { key: "type", label: "Type", required: true, editable: true, type: "select" },
  { key: "city", label: "City", required: false, editable: true, type: "text" },
  { key: "locality", label: "Locality", required: false, editable: true, type: "text" },
  { key: "pincode", label: "Pincode", required: false, editable: true, type: "text" },
  { key: "price", label: "Price", required: false, editable: true, type: "number" },
  { key: "description", label: "Description", required: false, editable: true, type: "text" },
  { key: "status", label: "Status", required: false, editable: true, type: "select" },
  { key: "source", label: "Source", required: false, editable: true, type: "text" },
  { key: "address", label: "Address Line 1", required: false, editable: true, type: "text" },
  { key: "line2", label: "Address Line 2", required: false, editable: true, type: "text" },
  { key: "state", label: "State", required: false, editable: true, type: "text" },
  { key: "landmark", label: "Landmark", required: false, editable: true, type: "text" },
  { key: "latitude", label: "Latitude", required: false, editable: true, type: "number" },
  { key: "longitude", label: "Longitude", required: false, editable: true, type: "number" },
  { key: "isNegotiable", label: "Negotiable", required: false, editable: true, type: "boolean" },
  { key: "isFeatured", label: "Featured", required: false, editable: true, type: "boolean" },
  { key: "isUpcoming", label: "Upcoming", required: false, editable: true, type: "boolean" },
  { key: "isVisibleOnApp", label: "Visible On App", required: false, editable: true, type: "boolean" },
  { key: "launchDate", label: "Launch Date", required: false, editable: true, type: "text" },
  { key: "possessionDate", label: "Possession Date", required: false, editable: true, type: "text" },
  { key: "amenities", label: "Amenities", required: false, editable: true, type: "list" },
  { key: "highlights", label: "Highlights", required: false, editable: true, type: "list" },
  { key: "photos", label: "Photo URLs", required: false, editable: true, type: "list" },
  { key: "coverPhoto", label: "Cover Photo URL", required: false, editable: true, type: "text" },
  { key: "videoUrl", label: "Video URL", required: false, editable: true, type: "text" },
  { key: "droneImageUrl", label: "Drone Image URL", required: false, editable: true, type: "text" },
  { key: "tour3dUrl", label: "3D Tour URL", required: false, editable: true, type: "text" },
  { key: "floorPlanUrl", label: "Floor Plan URL", required: false, editable: true, type: "text" },
  { key: "advantagesInvestment", label: "Investment Advantages", required: false, editable: true, type: "list" },
  { key: "advantagesLocation", label: "Location Advantages", required: false, editable: true, type: "list" },
  { key: "advantagesConnectivity", label: "Connectivity Advantages", required: false, editable: true, type: "list" },
  { key: "nearbyPlaces", label: "Nearby Places JSON", required: false, editable: true, type: "text" }
];
const specTemplateKeys = [
  "transactionType", "possession", "bhk", "bhkConfig", "subType", "actualPropertyType", "propertyType",
  "builtUpArea", "builtUp", "superBuiltUp", "carpetArea", "plotArea", "landArea", "landAreaAcres", "totalArea", "totalLandArea", "mainHouseArea", "roomArea",
  "areaUnit", "plotType", "landType", "commercialType", "holidayHomeType", "underlyingPropertyType", "nriPropertyType", "nriSellerType",
  "layoutName", "plotNumber", "surveyNumber", "dimensions", "plotDimension", "totalPlotsInLayout", "roadWidth", "roadType", "roadAccess", "accessibility",
  "facing", "cornerPlot", "approvalType", "approval", "approvalNumber", "dtcpApproved", "cmdaApproved", "reraNumber", "pattaAvailable", "pattaNumber", "ecAvailable", "titleType", "boundaryMarked", "loanApproved", "legalIssues", "legalIssueDetails",
  "waterConnection", "waterSource", "ebConnection", "electricity", "powerLoad", "powerBackup", "solarPanels", "solarCapacity", "solarType", "rainwaterHarvesting", "evCharging",
  "floor", "floorNumber", "floors", "totalFloors", "flatsOnFloor", "unitNumber", "towerName", "builderName", "projectName", "societyName",
  "bedrooms", "bathrooms", "balcony", "balconies", "balconyTerrace", "washrooms", "washroomsCount", "cabins", "meetingRooms", "pantry", "servantRoom", "staffQuarters", "homeOffice", "homeTheatre", "gym", "wineCellar", "bar", "poojaRoom", "pujaRoom", "terrace", "terraceArea",
  "furnishing", "parking", "parkingType", "parkingSlots", "parkingCount", "parkingCapacity", "carParking", "dedicatedParking", "lift", "liftCount", "liftCapacity", "elevator", "loadingBay",
  "age", "propertyAge", "possessionStatus", "ocStatus", "ocReceived", "ocCcStatus", "maintenanceCharges", "maintenancePerMonth", "monthlyMaintenance", "saleLeasePrice", "pricePerSqft",
  "vastuCompliant", "compoundWall", "garden", "gardenArea", "swimmingPool", "privatePool", "poolType", "jacuzzi", "generator", "generatorBackup", "security", "securitySystem",
  "ownershipType", "khataType", "khataNumber", "loanOnProperty", "revenueVillage", "taluk", "naConversion", "naOrderNumber", "fencing", "soilType", "topography", "plantation", "plantationType", "govtAcquisitionThreat",
  "constructionMaterial", "greenCertification", "certificationNumber", "ventilationType", "naturalLighting", "organicGarden", "compostPit", "composting", "constructionYear", "printTechnology", "estimatedCompletion", "structuralWarranty", "seismicZone", "energyRating",
  "smartHome", "smartHomeSystem", "smartHomeBrand", "voiceControl", "autoLighting", "smartSecurity", "automationLevel",
  "suitableFor", "frontageWidth", "ceilingHeight", "floorType", "falseCeiling", "currentlyLeased", "tenantName", "rentalIncome", "monthlyRentalIncome", "leaseExpiry", "rentalYield",
  "propertyLocation", "totalPropertyValue", "fractionSize", "sharePercentage", "shareValue", "minInvestment", "minimumInvestment", "expectedReturns", "expectedROI", "rentalIncomeShare", "lockInPeriod", "exitOption", "buybackGuarantee", "propertyManager", "totalUnits", "unitsAvailable", "legalStructure",
  "viewType", "distanceBeachHills", "distanceFromBangalore", "distanceFromCity", "nearestCity", "nearestAirport", "rentalPlatform", "occupancyRate", "managedProperty", "managementFee",
  "mainHouseBHK", "numberOfBuildings", "borewell", "borewellDepth", "borewellYield", "farmLand", "fruitTrees", "cultivated", "cropType", "numberOfTrees", "annualCropIncome", "caretaker", "animalHusbandry",
  "countryOfResidence", "cityOfResidence", "femaCompliant", "femaCompliance", "nriFriendly", "powerOfAttorney", "poaHolderName", "poaHolderPhone", "poaRegistered", "tdsAcknowledged", "taxAdvisor", "nriLoanAvailable", "preferredContactTime", "timeZone", "inspectionMode", "virtualTourAvailable", "currencyPreference", "paymentMode", "docsInIndia",
  "expectedStartDate", "scopeOfWork", "designStyle", "style", "budgetRange", "colorPreference", "flooringRequired", "modularKitchen", "kitchenStyle", "timeline", "timelineWeeks", "existingFurniture", "brandPreferences", "specialRequirements"
];
const numberTemplateKeys = new Set([
  "price", "latitude", "longitude", "builtUpArea", "builtUp", "superBuiltUp", "carpetArea", "plotArea", "landArea", "landAreaAcres", "totalArea", "totalLandArea", "mainHouseArea", "roomArea", "roadWidth", "totalPlotsInLayout", "floorNumber", "floors", "totalFloors", "flatsOnFloor", "bedrooms", "bathrooms", "balcony", "balconies", "washrooms", "washroomsCount", "cabins", "meetingRooms", "parkingSlots", "parkingCount", "parkingCapacity", "liftCount", "liftCapacity", "maintenanceCharges", "maintenancePerMonth", "monthlyMaintenance", "saleLeasePrice", "pricePerSqft", "gardenArea", "terraceArea", "solarCapacity", "constructionYear", "frontageWidth", "ceilingHeight", "rentalIncome", "monthlyRentalIncome", "rentalYield", "totalPropertyValue", "sharePercentage", "shareValue", "minInvestment", "minimumInvestment", "expectedReturns", "expectedROI", "lockInPeriod", "totalUnits", "unitsAvailable", "occupancyRate", "managementFee", "distanceFromBangalore", "distanceFromCity", "numberOfBuildings", "borewellDepth", "borewellYield", "numberOfTrees", "annualCropIncome", "timelineWeeks"
]);
const listTemplateKeys = new Set(["amenities", "highlights", "photos", "advantagesInvestment", "advantagesLocation", "advantagesConnectivity"]);
const booleanTemplateKeys = new Set(["isNegotiable", "isFeatured", "isUpcoming", "isVisibleOnApp"]);
const uniqueKeys = (keys) => [...new Set(keys)];
const templateTypeFor = (key) => listTemplateKeys.has(key) ? "list" : booleanTemplateKeys.has(key) ? "boolean" : numberTemplateKeys.has(key) ? "number" : "text";
const labelForKey = (key) => key.replace(/([A-Z])/g, " $1").replace(/^./, (letter) => letter.toUpperCase()).trim();
const bulkTemplateFields = [
  ...coreTemplateFields,
  ...uniqueKeys(specTemplateKeys).map((key) => ({ key, label: labelForKey(key), required: false, editable: true, type: templateTypeFor(key) }))
];
const propertyTypes = new Set(["plot", "apartment", "residential", "commercial", "organic_home", "3d_printing", "fractional", "ceo_mansion", "holiday_home", "land", "farmhouse", "nri", "interior", "villa"]);
const FEATURED_LIMIT = 20;
const typeAliases = {
  flat: "apartment",
  flats: "apartment",
  apartments: "apartment",
  villa: "villa",
  villas: "villa",
  plot: "plot",
  plots: "plot",
  land: "land",
  land_and_landbank: "land",
  land_landbank: "land",
  commercial: "commercial",
  residential: "residential",
  house: "residential",
  interior: "interior",
  organic: "organic_home",
  organic_home: "organic_home",
  "organic-home": "organic_home",
  "3d": "3d_printing",
  "3d_printing": "3d_printing",
  "3d_print": "3d_printing",
  "3d-print": "3d_printing",
  "3d-printing-home": "3d_printing",
  "3d_printing_home": "3d_printing",
  fractional: "fractional",
  "fractional-ownership": "fractional",
  fractional_ownership: "fractional",
  ceo: "ceo_mansion",
  ceo_mansion: "ceo_mansion",
  "ceo-mansion": "ceo_mansion",
  luxury_mansion: "ceo_mansion",
  holiday: "holiday_home",
  holiday_home: "holiday_home",
  "holiday-home": "holiday_home",
  farmhouse: "farmhouse",
  farm: "farmhouse",
  "farm-house": "farmhouse",
  farm_house: "farmhouse",
  nri: "nri",
  "nri-services": "nri",
  nri_services: "nri"
};
const sheetTypeAliases = {
  Plot: "plot",
  Apartment: "apartment",
  Residential: "residential",
  Commercial: "commercial",
  "Organic Home": "organic_home",
  "3D Printing Home": "3d_printing",
  "Fractional Ownership": "fractional",
  "Luxury Mansion": "ceo_mansion",
  "CEO Mansion": "ceo_mansion",
  "Holiday Home": "holiday_home",
  "Land & Landbank": "land",
  "Land Asset": "land",
  "Farm House": "farmhouse",
  "NRI Services": "nri",
  Interior: "interior",
  Villa: "villa",
  "Senior Citizen Home": "residential"
};
const headerAliases = {
  title: "title",
  "property title": "title",
  name: "title",
  "property name": "title",
  "project name": "title",
  "listing title": "title",
  "listing name": "title",
  // Bare "Property" / "# Property" is the Master Sheet row-index column — not the title.
  property: "id",
  "# property": "id",
  "unit name": "title",
  headline: "title",
  type: "type",
  "property type": "type",
  "prop type": "type",
  typology: "type",
  "asset type": "type",
  segment: "type",
  category: "category",
  "property category": "category",
  city: "city",
  town: "city",
  "city name": "city",
  "city town": "city",
  locality: "locality",
  location: "locality",
  "location area": "locality",
  "location / area": "locality",
  "area locality": "locality",
  "locality area": "locality",
  "area name": "locality",
  neighbourhood: "locality",
  neighborhood: "locality",
  suburb: "locality",
  "micro market": "locality",
  micromarket: "locality",
  village: "locality",
  "revenue village": "locality",
  pincode: "pincode",
  pin: "pincode",
  "pin code": "pincode",
  "pin code no": "pincode",
  postal: "pincode",
  "postal code": "pincode",
  postalcode: "pincode",
  zip: "pincode",
  "zip code": "pincode",
  zipcode: "pincode",
  price: "price",
  "sale price": "price",
  "selling price": "price",
  "expected price": "price",
  "asking price": "price",
  "offer price": "price",
  "list price": "price",
  amount: "price",
  rate: "price",
  budget: "price",
  "total price": "price",
  "total value": "price",
  "property value": "price",
  "price inr": "price",
  // Master Sheet v4 commercial tab splits "Sale" and "Lease Price".
  sale: "price",
  "lease price": "saleLeasePrice",
  "sale price per sft": "pricePerSqft",
  "sale price per sqft": "pricePerSqft",
  "price per sft": "pricePerSqft",
  "price per sqft": "pricePerSqft",
  "price per sq ft": "pricePerSqft",
  "rate per sft": "pricePerSqft",
  "rate per sqft": "pricePerSqft",
  "bhk type": "bhkConfig",
  "bhk configuration": "bhkConfig",
  "bhk config": "bhkConfig",
  "no of bedrooms": "bedrooms",
  "number of bedrooms": "bedrooms",
  "no of bathrooms": "bathrooms",
  "number of bathrooms": "bathrooms",
  "build area": "builtUpArea",
  description: "description",
  "property description": "description",
  "about property": "description",
  about: "description",
  details: "description",
  remarks: "description",
  status: "status",
  "listing status": "status",
  source: "source",
  address: "address",
  "address line 1": "address",
  "address line1": "address",
  "full address": "address",
  "street address": "address",
  line1: "address",
  line2: "line2",
  "address line 2": "line2",
  "address line2": "line2",
  state: "state",
  landmark: "landmark",
  latitude: "latitude",
  lat: "latitude",
  longitude: "longitude",
  lng: "longitude",
  long: "longitude",
  referenceid: "referenceId",
  "reference id": "referenceId",
  propertyid: "propertyId",
  "property id": "propertyId",
  "prop id": "propertyId",
  "listing id": "propertyId",
  id: "id",
  "s no": "id",
  "sl no": "id",
  "sl no.": "id",
  "serial no": "id",
  "serial number": "id",
  sno: "id",
  isnegotiable: "isNegotiable",
  negotiable: "isNegotiable",
  isfeatured: "isFeatured",
  featured: "isFeatured",
  isupcoming: "isUpcoming",
  upcoming: "isUpcoming",
  isvisibleonapp: "isVisibleOnApp",
  "visible on app": "isVisibleOnApp",
  amenities: "amenities",
  highlights: "highlights",
  photos: "photos",
  photo: "photos",
  "photo urls": "photos",
  "photo url": "photos",
  image: "photos",
  images: "photos",
  "image url": "photos",
  "image urls": "photos",
  img: "photos",
  imgs: "photos",
  picture: "photos",
  pictures: "photos",
  gallery: "photos",
  coverphoto: "coverPhoto",
  "cover photo": "coverPhoto",
  "cover photo url": "coverPhoto",
  "cover image": "coverPhoto",
  "cover image url": "coverPhoto",
  coverimage: "coverPhoto",
  thumbnail: "coverPhoto",
  "thumbnail url": "coverPhoto",
  videourl: "videoUrl",
  "video url": "videoUrl",
  video: "videoUrl",
  droneimageurl: "droneImageUrl",
  "drone image url": "droneImageUrl",
  dronevideourl: "droneVideoUrl",
  "drone video url": "droneVideoUrl",
  tour3durl: "tour3dUrl",
  "3d tour url": "tour3dUrl",
  floorplanurl: "floorPlanUrl",
  "floor plan url": "floorPlanUrl",
  layoutimageurl: "floorPlanUrl",
  "layout image url": "floorPlanUrl",
  "layout image": "floorPlanUrl",
  "site plan url": "floorPlanUrl",
  "site plan image url": "floorPlanUrl",
  coverphotofile: "coverPhotoFile",
  "cover photo file": "coverPhotoFile",
  exteriorphotofiles: "exteriorPhotoFiles",
  "exterior photo files": "exteriorPhotoFiles",
  interiorphotofiles: "interiorPhotoFiles",
  "interior photo files": "interiorPhotoFiles"
};
const REQUIRED_HEADER_KEYS = new Set([...requiredBulkFields, ...conditionalBulkFields, "pincode", "price"]);
const cleanHeaderLabel = (header) => String(header ?? "")
  .replace(/^\uFEFF/, "")
  .replace(/[\n\r\t]+/g, " ")
  .replace(/\*+/g, " ")
  .replace(/\s*\([^)]*\)\s*/g, " ")
  .replace(/[:：]+$/g, "")
  .replace(/\s+/g, " ")
  .trim();
/** Columns like Photo1 / Image 2 URL / Img_3 collapse into the photos list. */
const numberedMediaHeader = (header) => {
  const lookup = cleanHeaderLabel(header).toLowerCase().replace(/[_./|#]+/g, " ").replace(/\s+/g, " ").trim();
  // Master Sheet v4: "Image 1 URL", "Photo 2", "Img_3 URL", etc.
  const match = lookup.match(/^(photos?|images?|imgs?|pics?|pictures?)\s*(\d+)(?:\s*urls?)?$/);
  if (match) return "photos";
  // Camel leftovers after a missed alias pass: image1URL / photo2Url
  if (/^(photos?|images?|imgs?|pics?|pictures?)\d+(urls?)?$/i.test(lookup.replace(/\s+/g, ""))) return "photos";
  return "";
};
const text = (value) => {
  if (value == null) return "";
  if (typeof value === "number" && Number.isFinite(value)) {
    return Number.isInteger(value) ? String(value) : String(value);
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  return String(value).trim();
};
const isLocalFilePath = (value) => {
  const raw = text(value);
  if (!raw) return false;
  if (/^[a-zA-Z]:[\\/]/.test(raw) || raw.startsWith("\\\\")) return true;
  if (raw.includes("\\")) return true;
  // Bare filenames (photo.jpg) are not publishable without an upload step.
  if (!isAbsoluteMediaUrl(raw) && !raw.startsWith("/") && !raw.includes("/")) return /\.(jpe?g|png|gif|webp|mp4|mov|webm)$/i.test(raw);
  return false;
};
const canPublishMediaValue = (value) => {
  const raw = text(value);
  if (!raw || isLocalFilePath(raw)) return false;
  if (isAbsoluteMediaUrl(raw)) return true;
  if (raw.startsWith("/") && mediaBaseUrl()) return true;
  if (raw.includes("/") && mediaBaseUrl()) return true;
  return false;
};
const number = (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
};
const parseBulkPrice = (value) => {
  if (typeof value === "number" && Number.isFinite(value)) return value > 0 ? value : undefined;
  const raw = text(value);
  if (!raw) return undefined;
  let s = raw.replace(/₹/gi, "").replace(/,/g, "").replace(/\s+/g, "").toLowerCase();
  const cr = s.match(/^(-?[\d.]+)(cr|crore)s?$/);
  if (cr) {
    const n = Number(cr[1]);
    return Number.isFinite(n) && n > 0 ? n * 10000000 : undefined;
  }
  const lac = s.match(/^(-?[\d.]+)(lakh|lac|lacs|l)s?$/);
  if (lac) {
    const n = Number(lac[1]);
    return Number.isFinite(n) && n > 0 ? n * 100000 : undefined;
  }
  const k = s.match(/^(-?[\d.]+)k$/);
  if (k) {
    const n = Number(k[1]);
    return Number.isFinite(n) && n > 0 ? n * 1000 : undefined;
  }
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : undefined;
};
const parseBulkPincode = (value) => {
  if (typeof value === "number" && Number.isFinite(value)) return String(Math.round(value));
  return text(value).replace(/\D/g, "");
};
const headerLookupKey = (header) => cleanHeaderLabel(header).toLowerCase().replace(/[_./|#]+/g, " ").replace(/\s+/g, " ").trim();
const normalizeBulkHeader = (header) => {
  const raw = cleanHeaderLabel(header);
  if (!raw) return "";
  const lookup = headerLookupKey(raw);
  if (headerAliases[lookup]) return headerAliases[lookup];
  const numbered = numberedMediaHeader(lookup);
  if (numbered) return numbered;
  if (/^[a-z][a-zA-Z0-9]*$/.test(raw)) return raw;
  const camel = raw
    .replace(/[^a-zA-Z0-9]+(.)?/g, (_, c) => (c ? c.toUpperCase() : ""))
    .replace(/^./, (c) => c.toLowerCase());
  return headerAliases[headerLookupKey(camel)] || numberedMediaHeader(camel) || camel;
};
const scoreHeaderRow = (cells) => {
  const seen = new Set();
  let score = 0;
  for (const cell of cells) {
    const key = normalizeBulkHeader(cell);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    if (REQUIRED_HEADER_KEYS.has(key)) score += 10;
    else if (headerAliases[headerLookupKey(String(cell ?? ""))] || numberedMediaHeader(String(cell ?? ""))) score += 2;
  }
  return score;
};
const detectHeaderRowIndex = (grid, maxScan = 20) => {
  let bestIndex = 0;
  let bestScore = -1;
  const limit = Math.min(grid.length, maxScan);
  for (let i = 0; i < limit; i += 1) {
    const score = scoreHeaderRow(grid[i] || []);
    if (score > bestScore) {
      bestScore = score;
      bestIndex = i;
    }
  }
  return bestScore >= 20 ? bestIndex : 0;
};
const mergePhotoValues = (...values) => {
  const parts = [];
  for (const value of values) {
    for (const item of splitMediaValues(value)) {
      if (item && !parts.includes(item)) parts.push(item);
    }
  }
  return parts.join(", ");
};
const normalizeBulkRow = (row, sheetType = "") => {
  const out = {};
  const harvestedPhotos = [];
  for (const [key, value] of Object.entries(row || {})) {
    const canonical = normalizeBulkHeader(key);
    if (!canonical) continue;
    if (canonical === "photos") {
      harvestedPhotos.push(value);
      continue;
    }
    if (out[canonical] != null && text(out[canonical]) !== "" && text(value) === "") continue;
    out[canonical] = value;
  }
  if (harvestedPhotos.length) {
    out.photos = mergePhotoValues(out.photos, ...harvestedPhotos);
  }
  // Sheet tab is the listing category. "Property Type" on NRI/Fractional/etc. is a subtype.
  if (sheetType) {
    const rawType = text(out.type);
    const typed = normalizeType(rawType);
    if (rawType && typed && typed !== sheetType) {
      if (!text(out.underlyingPropertyType) && !text(out.actualPropertyType) && !text(out.nriPropertyType)) {
        out.underlyingPropertyType = rawType;
      }
    }
    out.type = sheetType;
  } else if (!text(out.type)) {
    const fromCategory = normalizeType(out.category);
    if (fromCategory) out.type = fromCategory;
  } else {
    const typed = normalizeType(out.type);
    if (typed) out.type = typed;
  }
  if (text(out.price) !== "") {
    const price = parseBulkPrice(out.price);
    if (price != null) out.price = price;
  }
  if (text(out.pincode) !== "") out.pincode = parseBulkPincode(out.pincode);
  // Master Sheet v4 uses "Location / Area" (may also arrive as locationArea before alias sync).
  if (!text(out.locality) && text(out.locationArea)) out.locality = out.locationArea;
  // Common master-sheet shape: one "Location" cell with "Locality, City".
  if (!text(out.city) && text(out.locality).includes(",")) {
    const parts = text(out.locality).split(",").map((part) => part.trim()).filter(Boolean);
    if (parts.length >= 2) {
      out.locality = parts[0];
      out.city = parts[parts.length - 1];
    }
  }
  return out;
};
const presentBulkHeaderKeys = (row) => {
  const keys = new Set();
  for (const key of Object.keys(row || {})) {
    const canonical = normalizeBulkHeader(key);
    if (canonical) keys.add(canonical);
  }
  if (keys.has("locationArea")) keys.add("locality");
  return keys;
};
/** True when the row is a real listing, not an empty Master Sheet placeholder. */
const isFilledBulkRow = (row) => {
  const title = text(row.title);
  // Template sheets pre-fill row numbers; those must not count as titles.
  if (!title || /^\d+$/.test(title) || title.length < 2) return false;
  const ref = text(row.referenceId || row.propertyId || row.id);
  if (/^BG[-_]/i.test(ref)) return true;
  if (ref && !/^\d+$/.test(ref) && /[A-Za-z]/.test(ref) && ref.length >= 3) return true;
  return Boolean(
    text(row.city) ||
      text(row.locality) ||
      text(row.locationArea) ||
      text(row.pincode) ||
      text(row.description) ||
      parseBulkPrice(row.price) != null
  );
};
const bool = (value) => ["true", "yes", "1", "y"].includes(text(value).toLowerCase());
const list = (value) => text(value).split(",").map((item) => item.trim()).filter(Boolean);
const dateValue = (value) => text(value) || undefined;
const jsonArray = (value) => {
  const raw = text(value);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return raw.split(";").map((entry) => {
      const [name, type, distance] = entry.split("|").map((item) => item?.trim() || "");
      return { name, type, distance };
    }).filter((item) => item.name);
  }
};
/** Sheet numbers arrive as "₹6,000", "1,20,00,000", "45 Lakhs" or ranges like "600 to 1550" (the lower bound is kept). */
const parseBulkNumber = (value) => {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  const scaled = parseBulkPrice(value);
  if (scaled != null) return scaled;
  const match = text(value).replace(/₹/g, "").replace(/(\d),(?=\d)/g, "$1").match(/-?\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : undefined;
};
const specValue = (row, key) => {
  const value = row[key];
  if (value === undefined || value === null || text(value) === "") return undefined;
  return numberTemplateKeys.has(key) ? parseBulkNumber(value) : value;
};
/** "1,2&3 BHK" → 3, "4 BHK" → 4. */
const bhkFromConfig = (value) => {
  const counts = (text(value).match(/\d+/g) || []).map(Number).filter((n) => n > 0 && n < 20);
  return counts.length ? Math.max(...counts) : undefined;
};
const specsFromTemplateRow = (row) => {
  const specs = {};
  for (const key of uniqueKeys(specTemplateKeys)) {
    const value = specValue(row, key);
    if (value !== undefined) specs[key] = value;
  }
  if (specs.builtUpArea === undefined && row.area !== undefined) specs.builtUpArea = parseBulkNumber(row.area);
  if (specs.bhk === undefined) {
    const bhk = bhkFromConfig(specs.bhkConfig) ?? (specs.bedrooms > 0 ? specs.bedrooms : undefined);
    if (bhk !== undefined) specs.bhk = bhk;
  }
  return specs;
};
/** Lower bound of a free-text amount such as "8 – 12 Lakhs" or "1.5 Cr onwards". */
const amountFromText = (value) => {
  const raw = text(value).toLowerCase();
  const first = parseBulkNumber(raw);
  if (!(first > 0) || typeof value === "number") return first > 0 ? first : undefined;
  if (first >= 1000) return first;
  if (/\b(cr|crore)s?\b/.test(raw)) return first * 10000000;
  if (/\b(lakh|lac|lacs|l)s?\b/.test(raw)) return first * 100000;
  return first;
};
/**
 * Sheets often omit a total Price, so fall back to rate × area, then the property value, lease price
 * or budget range — the listing should not read ₹0 when the sheet has any figure.
 */
const bulkRowPrice = (row, specs) => {
  const price = parseBulkPrice(row.price);
  if (price) return price;
  const area = specs.builtUpArea || specs.plotArea || specs.carpetArea || specs.totalArea || specs.landArea;
  if (specs.pricePerSqft > 0 && area > 0) return Math.round(specs.pricePerSqft * area);
  return specs.totalPropertyValue || specs.saleLeasePrice || amountFromText(specs.budgetRange) || 0;
};
const normalizeType = (value) => {
  const raw = text(value);
  if (!raw) return "";
  if (sheetTypeAliases[raw]) return sheetTypeAliases[raw];
  const normalized = raw.toLowerCase().replace(/&/g, "and").replace(/[\s-]+/g, "_");
  return typeAliases[normalized] || (propertyTypes.has(normalized) ? normalized : "");
};
const sheetTypeFromName = (name) => sheetTypeAliases[text(name)] || normalizeType(name);
const importJobQuery = (id) => id.match(/^[a-f\d]{24}$/i) ? { $or: [{ _id: id }, { referenceId: id }] } : { referenceId: id };
const importJobPopulate = (query) => query.populate("importedProperties", "referenceId title status isDeleted");
const buildReferenceId = (jobReferenceId, row, index) => text(row.referenceId || row.propertyId || row.id) || `${jobReferenceId}-ROW-${index + 2}`;
const cellValue = (value) => {
  if (value == null) return "";
  if (typeof value !== "object") return value;
  if (value instanceof Date) return value;
  if (value.result != null) return value.result;
  if (Array.isArray(value.richText)) return value.richText.map((part) => part.text || "").join("");
  // Prefer the actual hyperlink target for Photo/Image URL cells (Excel often shows a short label).
  if (value.hyperlink) {
    const link = String(value.hyperlink).trim();
    const label = String(value.text ?? "").trim();
    if (isAbsoluteMediaUrl(link)) return link;
    if (isAbsoluteMediaUrl(label)) return label;
    return link || label;
  }
  if (value.text != null) return value.text;
  return value;
};
const worksheetToRows = (worksheet) => {
  const grid = [];
  let maxCol = 0;
  worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    while (grid.length < rowNumber) grid.push([]);
    const cells = [];
    row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      cells[colNumber - 1] = cellValue(cell.value);
      maxCol = Math.max(maxCol, colNumber);
    });
    grid[rowNumber - 1] = cells;
  });
  for (const row of grid) {
    while (row.length < maxCol) row.push("");
  }
  if (!grid.length) return [];
  const headerIndex = detectHeaderRowIndex(grid);
  const headerCells = grid[headerIndex] || [];
  // Skip instruction / legend sheets that do not look like property tables.
  if (scoreHeaderRow(headerCells) < 20) return [];
  const headers = headerCells.map((value, index) => cleanHeaderLabel(value) || `Column ${index + 1}`);
  const sheetType = sheetTypeFromName(worksheet.name);
  const presentKeys = presentBulkHeaderKeys(Object.fromEntries(headers.map((header) => [header, ""])));
  const rows = [];
  for (let r = headerIndex + 1; r < grid.length; r += 1) {
    const item = {};
    (grid[r] || []).forEach((value, index) => { item[headers[index]] = value; });
    if (!Object.values(item).some((value) => text(value) !== "")) continue;
    const normalized = normalizeBulkRow(item, sheetType);
    if (!isFilledBulkRow(normalized)) continue;
    normalized.__presentKeys = [...presentKeys];
    rows.push(normalized);
  }
  return rows;
};
const mimeForImageExt = (extension) => {
  const ext = String(extension || "jpeg").replace(/^\./, "").toLowerCase();
  if (ext === "png") return "image/png";
  if (ext === "gif") return "image/gif";
  if (ext === "webp") return "image/webp";
  if (ext === "mp4") return "video/mp4";
  return "image/jpeg";
};
/** Upload images pasted/embedded in the worksheet and attach their public URLs to the matching data rows. */
const attachEmbeddedSheetImages = async (workbook, worksheet, rows) => {
  if (!rows.length || typeof worksheet.getImages !== "function") return;
  let images = [];
  try {
    images = worksheet.getImages() || [];
  } catch {
    return;
  }
  if (!images.length) return;
  const { uploadBuffer } = await import("../../services/storage.service.js");
  for (const imageRef of images) {
    const nativeRow = Number(imageRef?.range?.tl?.nativeRow ?? imageRef?.range?.tl?.row ?? NaN);
    if (!Number.isFinite(nativeRow)) continue;
    // ExcelJS nativeRow is 0-based; row 0 is the header, so data index = nativeRow - 1.
    const dataIndex = Math.max(0, Math.floor(nativeRow) - 1);
    if (dataIndex >= rows.length) continue;
    let media;
    try {
      media = workbook.getImage(imageRef.imageId);
    } catch {
      continue;
    }
    const buffer = media?.buffer ? Buffer.from(media.buffer) : null;
    if (!buffer?.length) continue;
    const ext = String(media.extension || "jpeg").replace(/^\./, "") || "jpeg";
    const key = `bulk-import/${Date.now()}-r${dataIndex}-${imageRef.imageId}.${ext === "jpg" ? "jpeg" : ext}`;
    try {
      const url = await uploadBuffer({ key, mimeType: mimeForImageExt(ext), buffer });
      rows[dataIndex].photos = mergePhotoValues(rows[dataIndex].photos, url);
      if (!text(rows[dataIndex].coverPhoto)) rows[dataIndex].coverPhoto = url;
    } catch {
      // Keep importing the row even if one embedded image fails to upload.
    }
  }
};
const parseBulkRows = async (file) => {
  if (!file) throw badRequest("A CSV or XLSX file is required.");
  const name = file.originalname.toLowerCase();
  const workbook = new ExcelJS.Workbook();
  if (name.endsWith(".csv")) {
    const lines = file.buffer.toString("utf8").split(/\r?\n/).filter(Boolean);
    const headers = lines.shift()?.split(",").map((value) => value.trim()) || [];
    const presentKeys = [...presentBulkHeaderKeys(Object.fromEntries(headers.map((header) => [header, ""])))];
    return lines
      .map((line) => {
        const values = line.split(",");
        const normalized = normalizeBulkRow(Object.fromEntries(headers.map((header, index) => [header, values[index]?.trim() || ""])));
        normalized.__presentKeys = presentKeys;
        return normalized;
      })
      .filter((row) => Object.values(row).some((value) => text(value) !== "") && isFilledBulkRow(row));
  }
  if (!name.endsWith(".xlsx")) throw badRequest("Only CSV and XLSX files are supported.");
  await workbook.xlsx.load(file.buffer);
  if (!workbook.worksheets.length) throw badRequest("Uploaded file does not contain a worksheet.");
  const rows = [];
  for (const worksheet of workbook.worksheets) {
    const sheetRows = worksheetToRows(worksheet);
    await attachEmbeddedSheetImages(workbook, worksheet, sheetRows);
    rows.push(...sheetRows);
  }
  return rows;
};
const validateBulkRows = (rows) => {
  const errors = [];
  const referenceIds = new Set();
  rows.forEach((row, index) => {
    const present = Array.isArray(row.__presentKeys) && row.__presentKeys.length
      ? new Set(row.__presentKeys)
      : presentBulkHeaderKeys(row);
    requiredBulkFields.forEach((field) => {
      if (text(row[field]) === "") errors.push({ row: index + 2, field, message: "Required field is missing." });
    });
    conditionalBulkFields.forEach((field) => {
      if (!present.has(field)) return;
      if (text(row[field]) === "") errors.push({ row: index + 2, field, message: "Required field is missing." });
    });
    const type = normalizeType(row.type);
    if (text(row.type) && !type) errors.push({ row: index + 2, field: "type", message: "Property type is not supported." });
    const pincode = parseBulkPincode(row.pincode);
    if (text(row.pincode)) {
      // Master sheets sometimes put area figures in the pincode column — only reject real pin attempts.
      if (/^\d{6}$/.test(pincode)) {
        row.pincode = pincode;
      } else if (pincode.length >= 5 && pincode.length <= 7) {
        errors.push({ row: index + 2, field: "pincode", message: "Pincode must contain 6 digits." });
      } else {
        row.pincode = "";
      }
    }
    if (text(row.price) !== "" && parseBulkPrice(row.price) == null) errors.push({ row: index + 2, field: "price", message: "Price must be positive." });
    const referenceId = text(row.referenceId || row.propertyId || row.id);
    if (referenceId) {
      if (referenceIds.has(referenceId)) errors.push({ row: index + 2, field: "referenceId", message: "Duplicate reference ID in uploaded file." });
      referenceIds.add(referenceId);
    }
    const mediaCandidates = [
      ...splitMediaValues(row.photos),
      ...splitMediaValues(row.coverPhoto),
      ...splitMediaValues(row.coverPhotoFile),
      ...splitMediaValues(row.exteriorPhotoFiles),
      ...splitMediaValues(row.interiorPhotoFiles),
      ...splitMediaValues(row.videoUrl),
      ...splitMediaValues(row.droneImageUrl),
      ...splitMediaValues(row.droneVideoUrl),
      ...splitMediaValues(row.tour3dUrl),
      ...splitMediaValues(row.floorPlanUrl)
    ].filter((item) => text(item) && !isLocalFilePath(item));
    // Local filenames are skipped (not fatal). Only reject unresolved relative web paths.
    if (mediaCandidates.length && !mediaBaseUrl()) {
      const invalid = mediaCandidates.filter((item) => !isAbsoluteMediaUrl(item));
      if (invalid.length) {
        errors.push({
          row: index + 2,
          field: "photos",
          message: "Media must be absolute http(s) URLs (or set LOCAL_STORAGE_PUBLIC_URL / APP_PUBLIC_URL for relative paths)."
        });
      }
    }
  });
  return errors;
};
const publishableMediaList = (value) =>
  splitMediaValues(value)
    .filter((item) => canPublishMediaValue(item))
    .map(resolveMediaUrl)
    .filter((item) => isAbsoluteMediaUrl(item));
const publishableMediaUrl = (value) => {
  if (!canPublishMediaValue(value)) return "";
  const resolved = resolveMediaUrl(value);
  return isAbsoluteMediaUrl(resolved) ? resolved : "";
};
/** Collect Image 1 URL / image1URL style leftovers that did not collapse into photos. */
const numberedImageValues = (row) => {
  const values = [];
  for (const [key, value] of Object.entries(row || {})) {
    const lookup = String(key || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    if (/^(photos?|images?|imgs?|pics?|pictures?)\d+(url)?$/.test(lookup)) values.push(value);
  }
  return values;
};
const mediaFromBulkRow = (row) => {
  const photos = [
    ...publishableMediaList(row.photos),
    ...publishableMediaList(row.exteriorPhotoFiles),
    ...publishableMediaList(row.interiorPhotoFiles),
    ...numberedImageValues(row).flatMap((value) => publishableMediaList(value))
  ];
  const coverPhoto = publishableMediaUrl(row.coverPhoto) || publishableMediaUrl(row.coverPhotoFile) || photos[0] || "";
  if (coverPhoto && !photos.includes(coverPhoto)) photos.unshift(coverPhoto);
  const uniquePhotos = [...new Set(photos.filter(Boolean))];
  return {
    photos: uniquePhotos,
    coverPhoto: coverPhoto || uniquePhotos[0] || "",
    videoUrl: publishableMediaUrl(row.videoUrl),
    droneImageUrl: publishableMediaUrl(row.droneImageUrl),
    droneVideoUrl: publishableMediaUrl(row.droneVideoUrl),
    tour3dUrl: publishableMediaUrl(row.tour3dUrl),
    floorPlanUrl: publishableMediaUrl(row.floorPlanUrl) || publishableMediaUrl(row.layoutImageURL) || publishableMediaUrl(row.layoutImageUrl)
  };
};
const mapBulkRowToProperty = (row, jobReferenceId, index, importJobId = null) => {
  const specs = specsFromTemplateRow(row);
  return {
  referenceId: buildReferenceId(jobReferenceId, row, index),
  title: text(row.title),
  description: text(row.description),
  type: normalizeType(row.type),
  status: ["available", "sold", "reserved", "under_construction", "draft"].includes(text(row.status).toLowerCase()) ? text(row.status).toLowerCase() : "available",
  source: text(row.source) || "bulk_upload",
  isFeatured: bool(row.isFeatured),
  isUpcoming: bool(row.isUpcoming),
  isVisibleOnApp: row.isVisibleOnApp === undefined || text(row.isVisibleOnApp) === "" ? true : bool(row.isVisibleOnApp),
  launchDate: dateValue(row.launchDate),
  possessionDate: dateValue(row.possessionDate),
  sourceSheet: jobReferenceId,
  importJobId: importJobId || undefined,
  address: {
    line1: text(row.address || row.line1),
    line2: text(row.line2),
    locality: text(row.locality || row.locationArea),
    city: text(row.city),
    state: text(row.state || "Karnataka"),
    pincode: parseBulkPincode(row.pincode) || text(row.pincode),
    landmark: text(row.landmark),
    latitude: number(row.latitude),
    longitude: number(row.longitude)
  },
  // Without a Price column the rate × area estimate is used; with neither the listing persists as 0.
  price: bulkRowPrice(row, specs),
  isNegotiable: bool(row.isNegotiable || row.negotiable),
  specs,
  amenities: list(row.amenities),
  highlights: list(row.highlights),
  media: mediaFromBulkRow(row),
  advantages: {
    investment: list(row.advantagesInvestment),
    location: list(row.advantagesLocation),
    connectivity: list(row.advantagesConnectivity)
  },
  nearbyPlaces: jsonArray(row.nearbyPlaces)
  };
};
const csvList = (value) => Array.isArray(value) ? value.filter(Boolean).join(", ") : text(value);
const propertyToTemplateRow = (property) => ({
  propertyId: String(property._id || property.id || ""),
  referenceId: text(property.referenceId),
  title: text(property.title),
  type: text(property.type),
  source: text(property.source),
  city: text(property.address?.city),
  locality: text(property.address?.locality),
  pincode: text(property.address?.pincode),
  price: property.price ?? "",
  description: text(property.description),
  status: text(property.status),
  address: text(property.address?.line1),
  line2: text(property.address?.line2),
  state: text(property.address?.state),
  landmark: text(property.address?.landmark),
  latitude: property.address?.latitude ?? "",
  longitude: property.address?.longitude ?? "",
  isNegotiable: Boolean(property.isNegotiable),
  isFeatured: Boolean(property.isFeatured),
  isUpcoming: Boolean(property.isUpcoming),
  isVisibleOnApp: property.isVisibleOnApp !== false,
  launchDate: property.launchDate ? new Date(property.launchDate).toISOString().slice(0, 10) : "",
  possessionDate: property.possessionDate ? new Date(property.possessionDate).toISOString().slice(0, 10) : "",
  amenities: csvList(property.amenities),
  highlights: csvList(property.highlights),
  photos: csvList(property.media?.photos),
  coverPhoto: text(property.media?.coverPhoto),
  videoUrl: text(property.media?.videoUrl),
  droneImageUrl: text(property.media?.droneImageUrl),
  droneVideoUrl: text(property.media?.droneVideoUrl),
  tour3dUrl: text(property.media?.tour3dUrl),
  floorPlanUrl: text(property.media?.floorPlanUrl),
  advantagesInvestment: csvList(property.advantages?.investment),
  advantagesLocation: csvList(property.advantages?.location),
  advantagesConnectivity: csvList(property.advantages?.connectivity),
  nearbyPlaces: property.nearbyPlaces?.length ? JSON.stringify(property.nearbyPlaces) : "",
  ...Object.fromEntries(uniqueKeys(specTemplateKeys).map((key) => [key, property.specs?.[key] ?? ""]))
});
const mapPropertyQuery = (query) => {
  return { ...query };
};

export {
  requiredBulkFields,
  conditionalBulkFields,
  isFilledBulkRow,
  presentBulkHeaderKeys,
  coreTemplateFields,
  specTemplateKeys,
  numberTemplateKeys,
  listTemplateKeys,
  booleanTemplateKeys,
  uniqueKeys,
  templateTypeFor,
  labelForKey,
  bulkTemplateFields,
  propertyTypes,
  FEATURED_LIMIT,
  typeAliases,
  text,
  number,
  bool,
  list,
  dateValue,
  jsonArray,
  specValue,
  specsFromTemplateRow,
  normalizeType,
  normalizeBulkHeader,
  normalizeBulkRow,
  parseBulkPrice,
  parseBulkPincode,
  importJobQuery,
  importJobPopulate,
  buildReferenceId,
  parseBulkRows,
  validateBulkRows,
  mapBulkRowToProperty,
  mediaFromBulkRow,
  resolveMediaUrl,
  isAbsoluteMediaUrl,
  csvList,
  propertyToTemplateRow,
  mapPropertyQuery
};
