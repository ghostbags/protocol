import { GHOST_BAGS_ERRORS } from "./registry.ts";

type GhostBagsErrorClass = (typeof GHOST_BAGS_ERRORS)[keyof typeof GHOST_BAGS_ERRORS];

export type GhostBagsError = InstanceType<GhostBagsErrorClass>;

const ERROR_CLASSES: ReadonlyArray<GhostBagsErrorClass> = Object.values(GHOST_BAGS_ERRORS);

export const isGhostBagsError = (value: unknown): value is GhostBagsError =>
  ERROR_CLASSES.some((errorClass) => errorClass.is(value));
