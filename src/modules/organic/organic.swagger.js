export const swagger = {
  "/organic/page": { get: { tags: ["Organic"], summary: "Public published Organic page: { content, version, publishedAt } (empty content until first publish)", security: [], responses: { 200: { description: "OK" } } } },
  "/organic/bytes": { get: { tags: ["Organic"], summary: "Public Builtglory Bytes panels (five keys, defaults until edited)", security: [], responses: { 200: { description: "OK" } } } }
};
