import { DEFAULT_OFFER_VALIDITY_DAYS } from "../../utils/dealSchedule.js";

/** The dashboard shows a valuation-only offer as this id until an admin records explicit offers. */
export const VALUATION_OFFER_ID = "offer-init";

const plain = (value) => value?.toObject?.() || value || {};
const time = (value) => new Date(value || 0).getTime();

/** Latest Builtglory offer the seller is asked to answer, falling back to the valuation offer. */
export const currentSellerOffer = (acquisition) => {
  const negotiation = plain(acquisition?.negotiation);
  const offers = Array.isArray(negotiation.offers) ? negotiation.offers : [];
  const latest = offers
    .filter((offer) => offer?.offeredBy === "builtglory" && Number(offer.amount) > 0)
    .sort((a, b) => time(b.offeredAt) - time(a.offeredAt))[0];
  if (latest) return { id: String(latest.id), amount: Number(latest.amount), offeredAt: latest.offeredAt || null };
  const amount = Number(acquisition?.builtgloryOffer);
  return amount > 0 ? { id: VALUATION_OFFER_ID, amount, offeredAt: negotiation.offeredAt || null } : null;
};

/** True when the seller already answered this exact offer. */
export const sellerDecidedOffer = (negotiation, offerId) => {
  const decision = plain(negotiation).sellerDecision;
  if (!decision?.decision) return false;
  return (decision.offerId || VALUATION_OFFER_ID) === offerId;
};

/**
 * Merges an admin negotiation save with what is stored.
 * Seller decisions and seller counters are server-owned: a dashboard holding stale state must not erase them.
 * A newer Builtglory offer resets the seller decision and restarts the offer validity window.
 */
export const mergeAdminNegotiation = (before, incoming = {}) => {
  const current = plain(before?.negotiation);
  const currentOffers = Array.isArray(current.offers) ? current.offers : [];
  const merged = { ...current, ...incoming };
  if (Array.isArray(incoming.offers)) {
    const savedById = new Map(currentOffers.map((offer) => [String(offer?.id), offer]));
    const offers = incoming.offers.map((offer) => {
      const saved = savedById.get(String(offer?.id));
      return saved?.respondedBy === "seller"
        ? { ...offer, status: saved.status, respondedAt: saved.respondedAt, respondedBy: "seller" }
        : offer;
    });
    const ids = new Set(offers.map((offer) => String(offer?.id)));
    for (const saved of currentOffers) {
      if (saved?.source === "customer" && !ids.has(String(saved.id))) offers.push(saved);
    }
    merged.offers = offers;
  }
  if ("sellerDecision" in current) merged.sellerDecision = current.sellerDecision;
  else delete merged.sellerDecision;
  if ("status" in current) merged.status = current.status;
  if ("counterAmount" in current) merged.counterAmount = current.counterAmount;

  const previous = currentSellerOffer({ negotiation: current, builtgloryOffer: before?.builtgloryOffer });
  const next = currentSellerOffer({ negotiation: merged, builtgloryOffer: before?.builtgloryOffer });
  const isNewOffer = Boolean(next && next.id !== VALUATION_OFFER_ID && next.id !== previous?.id);
  if (isNewOffer) {
    merged.sellerDecision = null;
    merged.status = "offer_sent";
    merged.counterAmount = null;
    merged.offeredAt = next.offeredAt || new Date();
    merged.deadline = new Date(Date.now() + DEFAULT_OFFER_VALIDITY_DAYS * 24 * 60 * 60 * 1000);
  }
  return { negotiation: merged, builtgloryOffer: next && next.id !== VALUATION_OFFER_ID ? next.amount : null, isNewOffer };
};
