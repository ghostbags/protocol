import { TaggedError } from "better-result";

export class ServiceNotConfiguredError extends TaggedError("ServiceNotConfiguredError")<{
  service: "indexer" | "verifiers" | "archive";
  message: string;
}> {}
