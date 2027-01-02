import { Result, TaggedError } from "better-result";

export type BlockRange = {
  readonly from: bigint;
  readonly to: bigint;
};

export class ChainReadError extends TaggedError("ChainReadError")<{
  message: string;
  cause: unknown;
}> {}

export type ReadFailure = Readonly<Pick<ChainReadError, "_tag" | "message">>;

export type LogFollowerDeps<Log> = {
  readonly fromBlock: bigint;
  readonly maxBlocks: number;
  readonly intervalMs: number;
  readonly head: () => Promise<Result<bigint, ChainReadError>>;
  readonly read: (range: BlockRange) => Promise<Result<ReadonlyArray<Log>, ChainReadError>>;
  readonly apply: (logs: ReadonlyArray<Log>, range: BlockRange) => void;
  readonly onError: (error: ReadFailure) => void;
};

export type LogFollower = {
  readonly lastBlock: () => bigint | undefined;
  readonly stop: () => Promise<void>;
};

export const nextRange = (
  next: bigint,
  head: bigint,
  maxBlocks: number,
): BlockRange | undefined => {
  if (next > head) {
    return undefined;
  }
  const last = next + BigInt(maxBlocks) - 1n;
  return { from: next, to: last < head ? last : head };
};

export const followLogs = <Log>(deps: LogFollowerDeps<Log>): LogFollower => {
  let next = deps.fromBlock;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> = Promise.resolve();

  const readRange = async (
    range: BlockRange,
  ): Promise<Result<ReadonlyArray<Log>, ChainReadError>> => {
    const logs = await deps.read(range);
    if (logs.isOk()) {
      deps.apply(logs.value, range);
      next = range.to + 1n;
    }
    return logs;
  };

  const catchUp = async (): Promise<Result<void, ChainReadError>> =>
    Result.gen(async function* () {
      const head = yield* Result.await(deps.head());
      for (
        let range = nextRange(next, head, deps.maxBlocks);
        range !== undefined && !stopped;
        range = nextRange(next, head, deps.maxBlocks)
      ) {
        yield* Result.await(readRange(range));
      }
      return Result.ok(undefined);
    });

  const tick = async (): Promise<void> => {
    const result = await catchUp();
    if (result.isErr()) {
      deps.onError(result.error);
    }
    if (!stopped) {
      timer = setTimeout(() => {
        running = tick();
      }, deps.intervalMs);
    }
  };

  running = tick();

  return {
    lastBlock: () => (next > deps.fromBlock ? next - 1n : undefined),
    stop: async () => {
      stopped = true;
      clearTimeout(timer);
      await running;
    },
  };
};

export const confirmedHead =
  (
    head: () => Promise<Result<bigint, ChainReadError>>,
    confirmations: number,
  ): (() => Promise<Result<bigint, ChainReadError>>) =>
  async () =>
    (await head()).map((block) => block - BigInt(confirmations));
