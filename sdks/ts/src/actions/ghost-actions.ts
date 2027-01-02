import type { GhostClientData } from "../client/create-ghost-client.ts";
import { getApp } from "./get-app.ts";
import type { GetAppParameters, GetAppReturnType } from "./get-app.ts";
import { getAppEarnings } from "./get-app-earnings.ts";
import type { GetAppEarningsParameters, GetAppEarningsReturnType } from "./get-app-earnings.ts";
import { getBundle } from "./get-bundle.ts";
import type { GetBundleParameters, GetBundleReturnType } from "./get-bundle.ts";
import { getGhostAccount } from "./get-ghost-account.ts";
import type { GetGhostAccountParameters, GetGhostAccountReturnType } from "./get-ghost-account.ts";
import { getShieldStatus } from "./get-shield-status.ts";
import type { GetShieldStatusParameters, GetShieldStatusReturnType } from "./get-shield-status.ts";
import { prepareAppChange } from "./prepare-app-change.ts";
import type {
  PrepareAppChangeParameters,
  PrepareAppChangeReturnType,
} from "./prepare-app-change.ts";
import { prepareDeployGhostAccount } from "./prepare-deploy-ghost-account.ts";
import type {
  PrepareDeployGhostAccountParameters,
  PrepareDeployGhostAccountReturnType,
} from "./prepare-deploy-ghost-account.ts";
import { prepareGhostAccountExecute } from "./prepare-ghost-account-execute.ts";
import type {
  PrepareGhostAccountExecuteParameters,
  PrepareGhostAccountExecuteReturnType,
} from "./prepare-ghost-account-execute.ts";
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
import { prepareSend } from "./prepare-send.ts";
import type { PrepareSendParameters, PrepareSendReturnType } from "./prepare-send.ts";
import { prepareShield } from "./prepare-shield.ts";
import type { PrepareShieldParameters, PrepareShieldReturnType } from "./prepare-shield.ts";
import { prepareUnshield } from "./prepare-unshield.ts";
import type { PrepareUnshieldParameters, PrepareUnshieldReturnType } from "./prepare-unshield.ts";
import { provePrivateSend } from "./prove-private-send.ts";
import type {
  ProvePrivateSendParameters,
  ProvePrivateSendReturnType,
} from "./prove-private-send.ts";
import { scanBag } from "./scan-bag.ts";
import type { ScanBagParameters, ScanBagReturnType } from "./scan-bag.ts";
import { scanViewKey } from "./scan-view-key.ts";
import type { ScanViewKeyParameters, ScanViewKeyReturnType } from "./scan-view-key.ts";
import { submitAppChange } from "./submit-app-change.ts";
import type { SubmitAppChangeParameters, SubmitAppChangeReturnType } from "./submit-app-change.ts";
import { submitDeployGhostAccount } from "./submit-deploy-ghost-account.ts";
import type {
  SubmitDeployGhostAccountParameters,
  SubmitDeployGhostAccountReturnType,
} from "./submit-deploy-ghost-account.ts";
import { submitGhostAccountExecute } from "./submit-ghost-account-execute.ts";
import type {
  SubmitGhostAccountExecuteParameters,
  SubmitGhostAccountExecuteReturnType,
} from "./submit-ghost-account-execute.ts";
import { submitRegisterApp } from "./submit-register-app.ts";
import { submitRegisterBundle } from "./submit-register-bundle.ts";
import type {
  SubmitRegisterBundleParameters,
  SubmitRegisterBundleReturnType,
} from "./submit-register-bundle.ts";
import { submitSend } from "./submit-send.ts";
import type { SubmitSendParameters, SubmitSendReturnType } from "./submit-send.ts";
import { submitShield } from "./submit-shield.ts";
import { submitRefund } from "./submit-refund.ts";
import type { SubmitRefundParameters, SubmitRefundReturnType } from "./submit-refund.ts";
import type { SubmitShieldParameters, SubmitShieldReturnType } from "./submit-shield.ts";
import { submitUnshield } from "./submit-unshield.ts";
import type { SubmitUnshieldParameters, SubmitUnshieldReturnType } from "./submit-unshield.ts";
import type {
  SubmitRegisterAppParameters,
  SubmitRegisterAppReturnType,
} from "./submit-register-app.ts";

export type GhostActions = {
  readonly getApp: (parameters: GetAppParameters) => Promise<GetAppReturnType>;
  readonly getAppEarnings: (
    parameters: GetAppEarningsParameters,
  ) => Promise<GetAppEarningsReturnType>;
  readonly getBundle: (parameters: GetBundleParameters) => Promise<GetBundleReturnType>;
  readonly getGhostAccount: (
    parameters: GetGhostAccountParameters,
  ) => Promise<GetGhostAccountReturnType>;
  readonly getShieldStatus: (
    parameters: GetShieldStatusParameters,
  ) => Promise<GetShieldStatusReturnType>;
  readonly prepareAppChange: (
    parameters: PrepareAppChangeParameters,
  ) => Promise<PrepareAppChangeReturnType>;
  readonly prepareDeployGhostAccount: (
    parameters: PrepareDeployGhostAccountParameters,
  ) => Promise<PrepareDeployGhostAccountReturnType>;
  readonly prepareGhostAccountExecute: (
    parameters: PrepareGhostAccountExecuteParameters,
  ) => Promise<PrepareGhostAccountExecuteReturnType>;
  readonly prepareRegisterApp: (
    parameters: PrepareRegisterAppParameters,
  ) => Promise<PrepareRegisterAppReturnType>;
  readonly prepareRegisterBundle: (
    parameters: PrepareRegisterBundleParameters,
  ) => Promise<PrepareRegisterBundleReturnType>;
  readonly prepareRefund: (parameters: PrepareRefundParameters) => Promise<PrepareRefundReturnType>;
  readonly prepareSend: (parameters: PrepareSendParameters) => Promise<PrepareSendReturnType>;
  readonly prepareShield: (parameters: PrepareShieldParameters) => Promise<PrepareShieldReturnType>;
  readonly prepareUnshield: (
    parameters: PrepareUnshieldParameters,
  ) => Promise<PrepareUnshieldReturnType>;
  readonly provePrivateSend: (
    parameters: ProvePrivateSendParameters,
  ) => Promise<ProvePrivateSendReturnType>;
  readonly scanBag: (parameters: ScanBagParameters) => Promise<ScanBagReturnType>;
  readonly scanViewKey: (parameters: ScanViewKeyParameters) => Promise<ScanViewKeyReturnType>;
  readonly submitAppChange: (plan: SubmitAppChangeParameters) => Promise<SubmitAppChangeReturnType>;
  readonly submitDeployGhostAccount: (
    plan: SubmitDeployGhostAccountParameters,
  ) => Promise<SubmitDeployGhostAccountReturnType>;
  readonly submitGhostAccountExecute: (
    plan: SubmitGhostAccountExecuteParameters,
  ) => Promise<SubmitGhostAccountExecuteReturnType>;
  readonly submitRegisterApp: (
    plan: SubmitRegisterAppParameters,
  ) => Promise<SubmitRegisterAppReturnType>;
  readonly submitRegisterBundle: (
    plan: SubmitRegisterBundleParameters,
  ) => Promise<SubmitRegisterBundleReturnType>;
  readonly submitRefund: (plan: SubmitRefundParameters) => Promise<SubmitRefundReturnType>;
  readonly submitSend: (plan: SubmitSendParameters) => Promise<SubmitSendReturnType>;
  readonly submitShield: (plan: SubmitShieldParameters) => Promise<SubmitShieldReturnType>;
  readonly submitUnshield: (plan: SubmitUnshieldParameters) => Promise<SubmitUnshieldReturnType>;
};

export const ghostActions = (client: GhostClientData): GhostActions => ({
  getApp: (parameters) => getApp(client, parameters),
  getAppEarnings: (parameters) => getAppEarnings(client, parameters),
  getBundle: (parameters) => getBundle(client, parameters),
  getGhostAccount: (parameters) => getGhostAccount(client, parameters),
  getShieldStatus: (parameters) => getShieldStatus(client, parameters),
  prepareAppChange: (parameters) => prepareAppChange(client, parameters),
  prepareDeployGhostAccount: (parameters) => prepareDeployGhostAccount(client, parameters),
  prepareGhostAccountExecute: (parameters) => prepareGhostAccountExecute(client, parameters),
  prepareRegisterApp: (parameters) => prepareRegisterApp(client, parameters),
  prepareRegisterBundle: (parameters) => prepareRegisterBundle(client, parameters),
  prepareRefund: (parameters) => prepareRefund(client, parameters),
  prepareSend: (parameters) => prepareSend(client, parameters),
  prepareShield: (parameters) => prepareShield(client, parameters),
  prepareUnshield: (parameters) => prepareUnshield(client, parameters),
  provePrivateSend: (parameters) => provePrivateSend(client, parameters),
  scanBag: (parameters) => scanBag(client, parameters),
  scanViewKey: (parameters) => scanViewKey(client, parameters),
  submitAppChange: (plan) => submitAppChange(client, plan),
  submitDeployGhostAccount: (plan) => submitDeployGhostAccount(client, plan),
  submitGhostAccountExecute: (plan) => submitGhostAccountExecute(client, plan),
  submitRegisterApp: (plan) => submitRegisterApp(client, plan),
  submitRegisterBundle: (plan) => submitRegisterBundle(client, plan),
  submitRefund: (plan) => submitRefund(client, plan),
  submitSend: (plan) => submitSend(client, plan),
  submitShield: (plan) => submitShield(client, plan),
  submitUnshield: (plan) => submitUnshield(client, plan),
});
