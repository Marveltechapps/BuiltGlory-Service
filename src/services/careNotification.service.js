/**
 * Overlays dashboard-managed care notification templates onto lifecycle events.
 * When a template is inactive or missing, callers keep their existing title/message.
 */
import { NotificationTemplate } from "../modules/care/care.notificationTemplate.model.js";

/** Lifecycle / domain event → care notification-template event. */
const EVENT_MAP = {
  enquiry_created: "enquiry_submitted",
  enquiry_submitted: "enquiry_submitted",
  sell_request_accepted: "offer_sent",
  acquisition_negotiation: "offer_sent",
  offer_sent: "offer_sent",
  sell_request_sold: "sold",
  deal_closed: "sold",
  acquisition_completed: "sold",
  sold: "sold",
  quote_sent: "quote_sent",
  maintenance_added: "maintenance_added"
};

const fill = (text, variables = {}) =>
  String(text || "").replace(/\{\{\s*([\w.]+)\s*\}\}/g, (match, name) =>
    (variables[name] == null ? match : String(variables[name])));

/**
 * @param {string} event lifecycle or care event name
 * @param {Record<string, unknown>} variables {{name}} replacements
 * @returns {Promise<{ title: string, body: string, channels: object } | null>}
 */
export const applyCareNotificationTemplate = async (event, variables = {}) => {
  const careEvent = EVENT_MAP[event] || (["enquiry_submitted", "maintenance_added", "quote_sent", "offer_sent", "sold"].includes(event) ? event : null);
  if (!careEvent) return null;
  const template = await NotificationTemplate.findOne({ event: careEvent, active: true }).lean();
  if (!template || (!template.title && !template.body)) return null;
  return {
    title: fill(template.title, variables),
    body: fill(template.body, variables),
    channels: template.channels || {}
  };
};
