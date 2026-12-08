export const DEFAULT_OFFER_VALIDITY_DAYS = 7;

const text = (value) => {
  if (value === undefined || value === null) return null;
  const trimmed = String(value).trim();
  return trimmed || null;
};

const dateOnly = (value) => {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  const raw = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? raw : parsed.toISOString().slice(0, 10);
};

/**
 * Registration appointments were stored as free text or as objects with mixed keys.
 * Always return `{ date, time, office, address }` (or null when nothing is booked).
 */
export const normalizeRegistrationAppointment = (raw) => {
  if (!raw) return null;
  if (typeof raw === "string") {
    const value = text(raw);
    return value ? { date: null, time: null, office: value, address: null } : null;
  }
  if (typeof raw !== "object") return null;
  const source = raw.appointment && typeof raw.appointment === "object" ? { ...raw, ...raw.appointment } : raw;
  const appointment = {
    date: dateOnly(source.date || source.appointmentDate || source.scheduledAt),
    time: text(source.time || source.appointmentTime || source.slot),
    office: text(source.office || source.venue || source.subRegistrarOffice || source.location),
    address: text(source.address || source.officeAddress)
  };
  return Object.values(appointment).some(Boolean) ? appointment : null;
};

/** Offer expiry: the stored negotiation deadline, otherwise offer time + DEFAULT_OFFER_VALIDITY_DAYS. */
export const offerDeadlineFor = (acquisition) => {
  const negotiation = acquisition?.negotiation || {};
  if (negotiation.deadline) return new Date(negotiation.deadline);
  const offeredAt = negotiation.offeredAt || negotiation.sentAt || acquisition?.stageHistory?.slice?.().reverse().find((entry) => entry?.to === "negotiation")?.changedAt;
  if (!offeredAt) return null;
  return new Date(new Date(offeredAt).getTime() + DEFAULT_OFFER_VALIDITY_DAYS * 24 * 60 * 60 * 1000);
};
