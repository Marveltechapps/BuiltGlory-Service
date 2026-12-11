const prefixes = {
  users: "USER",
  properties: "PROP",
  buyEnquiries: "BG-ENQ",
  sellRequests: "BG-SELL",
  acquisitions: "BG-ACQ",
  salesDeals: "BG-DEAL",
  visits: "BG-VST",
  callbacks: "BG-CB",
  payments: "PAY",
  supportTickets: "BG-TKT",
  appFeedback: "BG-FBK",
  interiorLeads: "BG-INT",
  notifications: "BG-NTF",
  documents: "DOC",
  auditLogs: "AUD",
  admins: "ADM",
  chatThreads: "BG-CHAT",
  communicationLogs: "BG-COMM",
  customerRequests: "BG-REQ",
  messageTemplates: "BG-TPL",
  bulkMessages: "BG-BULK",
  contentItems: "BG-CNT",
  propertyImportJobs: "BG-IMP",
  reportExports: "BG-RPT",
  reportSchedules: "BG-SCH",
  boostOrders: "BG-BST",
  locations: "BG-LOC",
  careStaff: "BG-CST",
  careExtensions: "BG-CEXT",
  offerBanners: "BG-BAN",
  nriContracts: "BG-NRI",
  careEscalations: "BG-CESC",
  organicPages: "BG-ORG",
  organicBytes: "BG-OBY",
  organicLeadTags: "BG-OLT",
  monitoredHomes: "BG-MH",
  monitorDevices: "BG-MD",
  monitorReadings: "BG-MR",
  monitorAlerts: "BG-MA",
  savedSearchAlerts: "BG-SSA",
  notificationTemplates: "BG-NTPL"
};

export const makeReferenceId = (collection) => {
  const prefix = prefixes[collection] || collection.toUpperCase();
  const year = new Date().getUTCFullYear();
  return `${prefix}-${year}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
};

export const REFERENCE_ID_PREFIXES = { ...prefixes };
