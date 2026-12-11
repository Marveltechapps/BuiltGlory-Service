const requestId = { name: "requestId", in: "path", required: true, schema: { type: "string" } };
const entityFilters = [
  { name: "entityType", in: "query", schema: { type: "string", enum: ["sales_deal", "sell_request"] } },
  { name: "entityId", in: "query", schema: { type: "string" } },
  { name: "status", in: "query", schema: { type: "string" } }
];

export const swagger = {
  "/admin/customer-requests": {
    get: { summary: "List information/document requests raised to customers", parameters: entityFilters, responses: { 200: { description: "Customer requests" } } },
    post: { summary: "Ask a buyer or seller for specific details or documents", responses: { 201: { description: "Request created and customer notified" } } }
  },
  "/admin/customer-requests/{requestId}/review": {
    patch: { summary: "Verify or reject submitted request items", parameters: [requestId], responses: { 200: { description: "Request reviewed" } } }
  },
  "/admin/customer-requests/{requestId}/cancel": {
    patch: { summary: "Cancel an open customer request", parameters: [requestId], responses: { 200: { description: "Request cancelled" } } }
  },
  "/me/customer-requests": {
    get: { summary: "Requests Builtglory raised on the customer's deals and listings", parameters: entityFilters, responses: { 200: { description: "Customer requests" } } }
  },
  "/me/customer-requests/{requestId}/submit": {
    post: { summary: "Submit or resubmit requested details and uploaded documents", parameters: [requestId], responses: { 200: { description: "Request submitted" } } }
  }
};
