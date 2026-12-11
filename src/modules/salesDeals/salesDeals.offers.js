/** Offer fields a buyer may see. Internal admin data (createdBy) stays on the dashboard. */
export const buyerOfferView = (offer) => ({
  offerId: offer.offerId,
  amount: offer.amount,
  message: offer.message || "",
  status: offer.status,
  createdAt: offer.createdAt || null,
  respondedAt: offer.respondedAt || null,
  responseNotes: offer.responseNotes || null
});
