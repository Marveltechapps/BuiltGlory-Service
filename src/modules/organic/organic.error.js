import { AppError, createErrorHelpers } from "../error/index.js";

export { AppError };

export class OrganicError extends AppError {
  constructor(statusCode, code, message, details) {
    super(statusCode, code, message, details);
    this.name = "OrganicError";
  }
}

export const { badRequest, unauthorized, forbidden, notFound, conflict, domainError } = createErrorHelpers(OrganicError);
