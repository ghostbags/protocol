import type { GhostClientData } from "../client/create-ghost-client.ts";
import { getBundle } from "./get-bundle.ts";
import type { GetBundleParameters, GetBundleReturnType } from "./get-bundle.ts";
import { getShieldStatus } from "./get-shield-status.ts";
import type { GetShieldStatusParameters, GetShieldStatusReturnType } from "./get-shield-status.ts";
import { prepareRegisterApp } from "./prepare-register-app.ts";
import type {
  PrepareRegisterAppParameters,
  PrepareRegisterAppReturnType,
} from "./prepare-register-app.ts";
import { prepareRegisterBundle } from "./prepare-register-bundle.ts";
import type {
  PrepareRegisterBundleParameters,
  PrepareRegisterBundleReturnType,
} from "./prepare-register-bundle.ts";
import { prepareRefund } from "./prepare-refund.ts";
import type { PrepareRefundParameters, PrepareRefundReturnType } from "./prepare-refund.ts";
import { prepareShield } from "./prepare-shield.ts";
import type { PrepareShieldParameters, PrepareShieldReturnType } from "./prepare-shield.ts";
import { provePrivateSend } from "./prove-private-send.ts";
import type {
  ProvePrivateSendParameters,
  ProvePrivateSendReturnType,
} from "./prove-private-send.ts";
import { submitRegisterApp } from "./submit-register-app.ts";
import { submitRegisterBundle } from "./submit-register-bundle.ts";
import type {
  SubmitRegisterBundleParameters,
  SubmitRegisterBundleReturnType,
} from "./submit-register-bundle.ts";
import { submitShield } from "./submit-shield.ts";
import { submitRefund } from "./submit-refund.ts";
import type { SubmitRefundParameters, SubmitRefundReturnType } from "./submit-refund.ts";
import type { SubmitShieldParameters, SubmitShieldReturnType } from "./submit-shield.ts";
import type {
  SubmitRegisterAppParameters,
  SubmitRegisterAppReturnType,
} from "./submit-register-app.ts";

export type GhostActions = {
  readonly getBundle: (parameters: GetBundleParameters) => Promise<GetBundleReturnType>;
  readonly getShieldStatus: (
    parameters: GetShieldStatusParameters,
  ) => Promise<GetShieldStatusReturnType>;
  readonly prepareRegisterApp: (
    parameters: PrepareRegisterAppParameters,
  ) => Promise<PrepareRegisterAppReturnType>;
  readonly prepareRegisterBundle: (
    parameters: PrepareRegisterBundleParameters,
  ) => Promise<PrepareRegisterBundleReturnType>;
  readonly prepareRefund: (parameters: PrepareRefundParameters) => Promise<PrepareRefundReturnType>;
  readonly prepareShield: (parameters: PrepareShieldParameters) => Promise<PrepareShieldReturnType>;
  readonly provePrivateSend: (
    parameters: ProvePrivateSendParameters,
  ) => Promise<ProvePrivateSendReturnType>;
  readonly submitRegisterApp: (
    plan: SubmitRegisterAppParameters,
  ) => Promise<SubmitRegisterAppReturnType>;
  readonly submitRegisterBundle: (
    plan: SubmitRegisterBundleParameters,
  ) => Promise<SubmitRegisterBundleReturnType>;
  readonly submitRefund: (plan: SubmitRefundParameters) => Promise<SubmitRefundReturnType>;
  readonly submitShield: (plan: SubmitShieldParameters) => Promise<SubmitShieldReturnType>;
};

export const ghostActions = (client: GhostClientData): GhostActions => ({
  getBundle: (parameters) => getBundle(client, parameters),
  getShieldStatus: (parameters) => getShieldStatus(client, parameters),
  prepareRegisterApp: (parameters) => prepareRegisterApp(client, parameters),
  prepareRegisterBundle: (parameters) => prepareRegisterBundle(client, parameters),
  prepareRefund: (parameters) => prepareRefund(client, parameters),
  prepareShield: (parameters) => prepareShield(client, parameters),
  provePrivateSend: (parameters) => provePrivateSend(client, parameters),
  submitRegisterApp: (plan) => submitRegisterApp(client, plan),
  submitRegisterBundle: (plan) => submitRegisterBundle(client, plan),
  submitRefund: (plan) => submitRefund(client, plan),
  submitShield: (plan) => submitShield(client, plan),
});
