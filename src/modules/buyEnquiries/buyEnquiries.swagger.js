export const swagger = {
  "/buyEnquiries": { get: { tags: ["BuyEnquiry"], summary: "List buyEnquiries", responses: { 200: { description: "OK" } } }, post: { tags: ["BuyEnquiry"], summary: "Create buyEnquiries", responses: { 201: { description: "Created" } } } },
  "/buyEnquiries/{id}": { get: { tags: ["BuyEnquiry"], summary: "Get buyEnquiries by id", responses: { 200: { description: "OK" }, 404: { description: "Not found" } } }, patch: { tags: ["BuyEnquiry"], summary: "Update buyEnquiries", responses: { 200: { description: "OK" } } }, delete: { tags: ["BuyEnquiry"], summary: "Soft delete buyEnquiries", responses: { 204: { description: "Deleted" } } } },
  "/me/buy-enquiries/{enquiryId}/cancel": {
    post: {
      tags: ["BuyEnquiry"],
      summary: "Cancel own enquiry with an optional reason",
      requestBody: { content: { "application/json": { schema: { type: "object", properties: { reason: { type: "string", maxLength: 500 } } } } } },
      responses: { 200: { description: "OK" }, 422: { description: "Active deal already started" } }
    }
  },
  "/me/buy-enquiries/{enquiryId}/nri": {
    patch: {
      tags: ["BuyEnquiry"],
      summary: "Save the NRI plan on own enquiry (merged with existing values)",
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
              additionalProperties: false,
              properties: {
                plan: { type: "string", enum: ["self", "maintain"] },
                country: { type: "string", maxLength: 80 },
                services: { type: "array", maxItems: 20, items: { type: "string" } }
              }
            }
          }
        }
      },
      responses: { 200: { description: "Enquiry with nri {plan,country,services,planUpdatedAt} and propertySnapshot.coverPhoto" }, 404: { description: "Not found or not owned" } }
    }
  }
};
