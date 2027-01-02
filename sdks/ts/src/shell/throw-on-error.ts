import type { Result } from "better-result";
import type { GhostBagsError } from "../errors/is-ghost-bags-error.ts";

export const throwOnError =
  <Parameters extends ReadonlyArray<unknown>, Value, Failure extends GhostBagsError>(
    action: (...parameters: Parameters) => Promise<Result<Value, Failure>>,
  ) =>
  async (...parameters: Parameters): Promise<Value> => {
    const result = await action(...parameters);
    if (result.isErr()) {
      throw result.error;
    }
    return result.value;
  };

export const throwOnErrorSync =
  <Parameters extends ReadonlyArray<unknown>, Value, Failure extends GhostBagsError>(
    helper: (...parameters: Parameters) => Result<Value, Failure>,
  ) =>
  (...parameters: Parameters): Value => {
    const result = helper(...parameters);
    if (result.isErr()) {
      throw result.error;
    }
    return result.value;
  };
