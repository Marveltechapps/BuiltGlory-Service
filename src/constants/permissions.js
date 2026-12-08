export const STAFF_READ_PERMISSIONS = [
  "properties.read", "users.read", "enquiries.read", "acquisitions.read",
  "sales.read", "visits.read", "support.read", "audit.read"
];

export const STAFF_WRITE_PERMISSIONS = [
  "properties.write", "users.write", "enquiries.write", "acquisitions.write",
  "sales.write", "visits.write", "support.write", "admin.access.manage"
];

export const PERMISSIONS = [
  "properties.read", "properties.write", "properties.publish",
  "users.read", "users.write", "users.kyc.review", "users.fema.review",
  "enquiries.read", "enquiries.write",
  "acquisitions.read", "acquisitions.write",
  "sales.read", "sales.write",
  "visits.read", "visits.write",
  "support.read", "support.write",
  "admin.access.manage", "audit.read",
  "nri.read", "nri.write", "nri.quote",
  "maintenance.jobs",
  "content.write",
  "monitoring.read", "monitoring.write",
  "leads.organic"
];

const ALL = [...PERMISSIONS];

export const ROLE_PERMISSIONS = {
  super_admin: ALL,
  admin: ALL.filter((p) => p !== "admin.access.manage"),
  operations: [
    "nri.read",
    "properties.read", "properties.write",
    "enquiries.read", "enquiries.write",
    "acquisitions.read", "acquisitions.write",
    "support.read", "support.write"
  ],
  support: ["users.read", "support.read", "support.write"],
  sales_manager: [
    "properties.read",
    "enquiries.read", "enquiries.write",
    "sales.read", "sales.write",
    "visits.read", "visits.write"
  ],
  sales_executive: [
    "properties.read",
    "enquiries.read", "enquiries.write",
    "sales.read", "sales.write"
  ],
  relationship_manager: [
    "users.read", "users.write", "users.kyc.review", "users.fema.review",
    "support.read", "support.write",
    "sales.read",
    "nri.read", "nri.write"
  ],
  designer: ["support.read", "support.write"],
  senior_advisor: [
    "properties.read",
    "enquiries.read", "enquiries.write",
    "visits.read", "visits.write",
    "users.read"
  ],
  nri_rm: [
    "nri.read", "nri.write", "nri.quote",
    "enquiries.read", "enquiries.write",
    "visits.read", "visits.write",
    "users.read", "users.write", "users.fema.review"
  ],
  maintenance_coordinator: ["nri.read", "nri.write", "maintenance.jobs"],
  technician_vendor: ["maintenance.jobs"],
  content_editor: ["content.write"],
  monitoring_operator: ["monitoring.read", "monitoring.write"],
  organic_advisor: ["enquiries.read", "enquiries.write", "leads.organic"]
};

/** Resolve explicit permissions or fall back to the role matrix. */
export const resolveAdminPermissions = (admin) => {
  if (!admin) return [];
  if (admin.role === "super_admin") return ALL;
  if (Array.isArray(admin.permissions) && admin.permissions.length) return admin.permissions;
  return ROLE_PERMISSIONS[admin.role] || [];
};
