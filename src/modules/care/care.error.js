import { AppError, createErrorHelpers } from "../error/error.model.js";

export class CareError extends AppError {}
export const { badRequest, unauthorized, forbidden, notFound, conflict, domainError } = createErrorHelpers(CareError);
