import { RequestStatus } from "../models/CollectionRequest.js";
import { AppError } from "./errors.js";

const ALLOWED_TRANSITIONS: Record<RequestStatus, RequestStatus[]> = {
  REQUESTED: ["APPROVED", "REJECTED", "CANCELLED"],
  APPROVED: ["SCHEDULED", "REJECTED", "CANCELLED"],
  SCHEDULED: ["COLLECTED", "CANCELLED"],
  COLLECTED: ["AWAITING_PAYMENT"],
  AWAITING_PAYMENT: ["PAID"],
  PAID: ["COMPLETED"],
  COMPLETED: [],
  REJECTED: [],
  CANCELLED: [],
};

export function assertValidStatusTransition(current: RequestStatus, next: RequestStatus): void {
  const allowed = ALLOWED_TRANSITIONS[current] || [];
  if (!allowed.includes(next)) {
    throw new AppError(
      `Invalid status transition from ${current} to ${next}`,
      400,
      "INVALID_STATUS_TRANSITION"
    );
  }
}

export const CANCELLABLE_STATUSES: RequestStatus[] = ["REQUESTED", "APPROVED", "SCHEDULED"];
