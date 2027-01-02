import type { GhostClientData } from "../client/create-ghost-client.ts";
import { prepareRegisterApp } from "./prepare-register-app.ts";
import type {
  PrepareRegisterAppParameters,
  PrepareRegisterAppReturnType,
} from "./prepare-register-app.ts";
import { prepareShield } from "./prepare-shield.ts";
import type { PrepareShieldParameters, PrepareShieldReturnType } from "./prepare-shield.ts";
import { provePrivateSend } from "./prove-private-send.ts";
import type {
  ProvePrivateSendParameters,
  ProvePrivateSendReturnType,
} from "./prove-private-send.ts";
import { submitRegisterApp } from "./submit-register-app.ts";
import { submitShield } from "./submit-shield.ts";
import type { SubmitShieldParameters, SubmitShieldReturnType } from "./submit-shield.ts";
import type {
  SubmitRegisterAppParameters,
  SubmitRegisterAppReturnType,
} from "./submit-register-app.ts";

export type GhostActions = {
  readonly prepareRegisterApp: (
    parameters: PrepareRegisterAppParameters,
  ) => Promise<PrepareRegisterAppReturnType>;
  readonly prepareShield: (parameters: PrepareShieldParameters) => Promise<PrepareShieldReturnType>;
  readonly provePrivateSend: (
    parameters: ProvePrivateSendParameters,
  ) => Promise<ProvePrivateSendReturnType>;
  readonly submitRegisterApp: (
    plan: SubmitRegisterAppParameters,
  ) => Promise<SubmitRegisterAppReturnType>;
  readonly submitShield: (plan: SubmitShieldParameters) => Promise<SubmitShieldReturnType>;
};

export const ghostActions = (client: GhostClientData): GhostActions => ({
  prepareRegisterApp: (parameters) => prepareRegisterApp(client, parameters),
  prepareShield: (parameters) => prepareShield(client, parameters),
  provePrivateSend: (parameters) => provePrivateSend(client, parameters),
  submitRegisterApp: (plan) => submitRegisterApp(client, plan),
  submitShield: (plan) => submitShield(client, plan),
});
