import type { ScreeningDecision } from "@ghostbags/crypto";
import type { SanctionsList } from "./sanctions-list.ts";
import { isSanctioned } from "./sanctions-list.ts";

export type QueuedShield = {
  readonly id: bigint;
  readonly depositor: string;
  readonly token: string;
  readonly appId: bigint;
};

export type ScreeningPlan = {
  readonly decision: ScreeningDecision;
  readonly shieldIds: ReadonlyArray<bigint>;
};

const chunks = <T>(items: ReadonlyArray<T>, size: number): ReadonlyArray<ReadonlyArray<T>> =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, at) =>
    items.slice(at * size, at * size + size),
  );

const approvalGroup = (shield: QueuedShield): string =>
  `${shield.token.toLowerCase()}:${shield.appId.toString()}`;

const groupIds = (shields: ReadonlyArray<QueuedShield>): ReadonlyArray<ReadonlyArray<bigint>> => {
  const groups = [...new Set(shields.map(approvalGroup))];
  return groups.map((group) =>
    shields.flatMap((shield) => (approvalGroup(shield) === group ? [shield.id] : [])),
  );
};

const plansOf = (
  decision: ScreeningDecision,
  ids: ReadonlyArray<bigint>,
  maxBatch: number,
): ReadonlyArray<ScreeningPlan> =>
  chunks(ids, maxBatch).map((shieldIds) => ({ decision, shieldIds }));

export const planBatches = (
  shields: ReadonlyArray<QueuedShield>,
  list: SanctionsList,
  maxBatch: number,
): ReadonlyArray<ScreeningPlan> => {
  const ordered = shields.toSorted((left, right) => (left.id < right.id ? -1 : 1));
  const listed = ordered.filter((shield) => isSanctioned(list, shield.depositor));
  const clean = ordered.filter((shield) => !isSanctioned(list, shield.depositor));
  return [
    ...plansOf(
      "reject",
      listed.map((shield) => shield.id),
      maxBatch,
    ),
    ...groupIds(clean).flatMap((ids) => plansOf("approve", ids, maxBatch)),
  ];
};
