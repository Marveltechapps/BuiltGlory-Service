const STRIP_KEYS = ["isDeleted", "deletedAt", "deletedBy", "deletedByType", "__v"];

/**
 * Plain, client-facing representation of a Mongoose document (or lean object):
 * `id` is the Mongo `_id` string (`_id` stays alongside it so both clients work); soft-delete bookkeeping and `__v`
 * are removed. Returns null for null/undefined input.
 */
export const toPublic = (doc) => {
  if (!doc) return null;
  const raw = typeof doc.toObject === "function" ? doc.toObject({ virtuals: false }) : { ...doc };
  const out = { ...raw };
  for (const key of STRIP_KEYS) delete out[key];
  if (out._id != null) {
    out.id = String(out._id);
    out._id = String(out._id);
  }
  return out;
};

export const toPublicList = (docs = []) => docs.map(toPublic);
