import type { GhostClientData } from "../client/create-ghost-client.ts";
import { prepareRegisterApp } from "./prepare-register-app.ts";
import type {
  PrepareRegisterAppParameters,
  PrepareRegisterAppReturnType,
} from "./prepare-register-app.ts";
import { provePrivateSend } from "./prove-private-send.ts";
import type {
  ProvePrivateSendParameters,
  ProvePrivateSendReturnType,
} from "./prove-private-send.ts";
import { submitRegisterApp } from "./submit-register-app.ts";
import type {
  SubmitRegisterAppParameters,
  SubmitRegisterAppReturnType,
} from "./submit-register-app.ts";

export type GhostActions = {
  readonly prepareRegisterApp: (
    parameters: PrepareRegisterAppParameters,
  ) => Promise<PrepareRegisterAppReturnType>;
  readonly provePrivateSend: (
    parameters: ProvePrivateSendParameters,
  ) => Promise<ProvePrivateSendReturnType>;
  readonly submitRegisterApp: (
    plan: SubmitRegisterAppParameters,
  ) => Promise<SubmitRegisterAppReturnType>;
};

export const ghostActions = (client: GhostClientData): GhostActions => ({
  prepareRegisterApp: (parameters) => prepareRegisterApp(client, parameters),
  provePrivateSend: (parameters) => provePrivateSend(client, parameters),
  submitRegisterApp: (plan) => submitRegisterApp(client, plan),
});
