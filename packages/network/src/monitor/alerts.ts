import { Result, TaggedError } from "better-result";
import { formatEther } from "viem";
import type { Alert } from "./checks.ts";

export const ALERT_SOURCE = "ghostbags-monitor";
export const MAX_PENDING_ALERTS = 100;

export type WireAlert = Readonly<Record<string, string>>;

const alertText = (alert: Alert): string => {
  const where = `(${alert.url})`;
  switch (alert.kind) {
    case "service-down":
      return `${alert.service} is ${alert.state}: ${alert.reason} ${where}`;
    case "service-recovered":
      return `${alert.service} is ok again ${where}`;
    case "low-balance":
      return `${alert.service} has a low balance: ${formatEther(alert.balance)} at ${alert.address}, under the minimum ${formatEther(alert.minBalance)} ${where}`;
    case "balance-recovered":
      return `${alert.service} has enough balance again: ${formatEther(alert.balance)} at ${alert.address}, the minimum is ${formatEther(alert.minBalance)} ${where}`;
    default: {
      const unreachable: never = alert;
      return unreachable;
    }
  }
};

const alertFields = (alert: Alert): WireAlert => {
  switch (alert.kind) {
    case "service-down":
      return { state: alert.state, reason: alert.reason };
    case "service-recovered":
      return {};
    case "low-balance":
    case "balance-recovered":
      return {
        address: alert.address,
        balance: alert.balance.toString(),
        minBalance: alert.minBalance.toString(),
      };
    default: {
      const unreachable: never = alert;
      return unreachable;
    }
  }
};

export const encodeAlert = (alert: Alert): WireAlert => ({
  source: ALERT_SOURCE,
  kind: alert.kind,
  service: alert.service,
  url: alert.url,
  at: alert.at,
  ...alertFields(alert),
  text: alertText(alert),
});

export class AlertDeliveryError extends TaggedError("AlertDeliveryError")<{
  message: string;
}> {}

export type PostAlert = (alert: Alert) => Promise<Result<void, AlertDeliveryError>>;

const refused = (): AlertDeliveryError =>
  new AlertDeliveryError({ message: "The alert webhook did not take the alert." });

export const webhookPoster =
  (webhookUrl: string, timeoutMs: number): PostAlert =>
  async (alert) => {
    const response = await Result.tryPromise({
      try: () =>
        fetch(webhookUrl, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(encodeAlert(alert)),
          signal: AbortSignal.timeout(timeoutMs),
        }),
      catch: refused,
    });
    if (response.isErr()) {
      return response;
    }
    await response.value.body?.cancel();
    return response.value.ok ? Result.ok() : Result.err(refused());
  };

export const deliverAlerts = async (
  pending: ReadonlyArray<Alert>,
  post: PostAlert,
): Promise<ReadonlyArray<Alert>> => {
  for (const [index, alert] of pending.entries()) {
    const posted = await post(alert);
    if (posted.isErr()) {
      return pending.slice(index);
    }
  }
  return [];
};

export const queueAlerts = (
  pending: ReadonlyArray<Alert>,
  alerts: ReadonlyArray<Alert>,
): ReadonlyArray<Alert> => [...pending, ...alerts].slice(-MAX_PENDING_ALERTS);

export const describeAlert = (alert: Alert): string =>
  `monitor: alert ${alert.kind}: ${alertText(alert)}`;
