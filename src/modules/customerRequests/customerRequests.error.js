import { AppError, createErrorHelpers } from "../error/index.js";

export { AppError };

export class CustomerRequestsError extends AppError {
  constructor(statusCode, code, message, details) {
    super(statusCode, code, message, details);
    this.name = "CustomerRequestsError";
  }
}

export const { badRequest, unauthorized, forbidden, notFound, conflict, domainError } = createErrorHelpers(CustomerRequestsError);
