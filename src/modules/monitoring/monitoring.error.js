import { AppError, createErrorHelpers } from "../error/index.js";

export { AppError };

export class MonitoringError extends AppError {
  constructor(statusCode, code, message, details) {
    super(statusCode, code, message, details);
    this.name = "MonitoringError";
  }
}

export const { badRequest, unauthorized, forbidden, notFound, conflict, domainError } = createErrorHelpers(MonitoringError);
