export const swagger = {
  "/properties": { get: { tags: ["Property"], summary: "List properties", responses: { 200: { description: "OK" } } }, post: { tags: ["Property"], summary: "Create properties", responses: { 201: { description: "Created" } } } },
  "/properties/{id}": { get: { tags: ["Property"], summary: "Get public property: includes isVerified (boolean), verification checks (no admin ids) and offer {label, price, expiresAt} or null when absent/expired, assignedAdvisor {name, phone, rating, ratingCount} or null", responses: { 200: { description: "OK" }, 404: { description: "Not found" } } }, patch: { tags: ["Property"], summary: "Update properties", responses: { 200: { description: "OK" } } }, delete: { tags: ["Property"], summary: "Soft delete properties", responses: { 204: { description: "Deleted" } } } },
  "/admin/properties/{propertyId}": {
    patch: {
      tags: ["Property"],
      summary: "Update a property; supports offer and verification stamping",
      requestBody: {
        content: {
          "application/json": {
            schema: {
              type: "object",
              properties: {
                offer: { oneOf: [{ type: "null" }, { type: "object", additionalProperties: false, required: ["label"], properties: { label: { type: "string", maxLength: 80 }, price: { type: "number", minimum: 0 }, expiresAt: { type: "string", format: "date-time" } } }] },
                verification: {
                  type: "object",
                  additionalProperties: false,
                  properties: {
                    isVerified: { type: "boolean" },
                    title: { $ref: "#/components/schemas/VerificationCheckInput" },
                    legal: { $ref: "#/components/schemas/VerificationCheckInput" },
                    site: { $ref: "#/components/schemas/VerificationCheckInput" }
                  }
                }
              }
            }
          }
        }
      },
      responses: { 200: { description: "OK" }, 404: { description: "Not found" } }
    }
  },
  "/admin/properties/import-jobs": { get: { tags: ["Property"], summary: "List property import jobs with row errors and imported property summaries", responses: { 200: { description: "OK" } } } },
  "/admin/import-jobs/{id}": { get: { tags: ["Property"], summary: "Get a property import job", responses: { 200: { description: "OK" }, 404: { description: "Not found" } } } },
  "/admin/import-jobs/{id}/undo": { post: { tags: ["Property"], summary: "Revert a completed property import by soft-deleting imported properties", responses: { 200: { description: "OK" }, 400: { description: "Already reverted or no imported properties" }, 404: { description: "Not found" } } } }
};