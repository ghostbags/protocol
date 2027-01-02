import { TaggedError } from "better-result";

export class ServiceRequestFailedError extends TaggedError("ServiceRequestFailedError")<{
  url: string;
  message: string;
  cause: unknown;
}> {}

export class ServiceRequestsFailedError extends TaggedError("ServiceRequestsFailedError")<{
  failures: ReadonlyArray<ServiceRequestFailedError>;
  message: string;
}> {}
