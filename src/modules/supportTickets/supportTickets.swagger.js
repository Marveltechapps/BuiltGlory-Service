export const swagger = {
  "/supportTickets": { get: { tags: ["SupportTicket"], summary: "List supportTickets", responses: { 200: { description: "OK" } } }, post: { tags: ["SupportTicket"], summary: "Create supportTickets", responses: { 201: { description: "Created" } } } },
  "/supportTickets/{id}": { get: { tags: ["SupportTicket"], summary: "Get supportTickets by id", responses: { 200: { description: "OK" }, 404: { description: "Not found" } } }, patch: { tags: ["SupportTicket"], summary: "Update supportTickets", responses: { 200: { description: "OK" } } }, delete: { tags: ["SupportTicket"], summary: "Soft delete supportTickets", responses: { 204: { description: "Deleted" } } } },
  "/me/support/tickets/{ticketId}/responses": {
    post: {
      tags: ["SupportTicket"],
      summary: "Reply to own ticket; { resolve: true } without a message marks it resolved",
      requestBody: { required: true, content: { "application/json": { schema: { type: "object", properties: { message: { type: "string", maxLength: 5000 }, resolve: { type: "boolean" }, clientMessageId: { type: "string" } }, description: "message is required unless resolve is true" } } } },
      responses: { 201: { description: "Created" }, 400: { description: "message missing and resolve not true" }, 404: { description: "Not found" } }
    }
  }
};