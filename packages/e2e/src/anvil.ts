import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { Result } from "better-result";
import { chainReader } from "./chain.ts";
import type { E2eStepError } from "./errors.ts";
import { stepFailed } from "./errors.ts";

export type Anvil = {
  readonly rpcUrl: string;
  readonly stop: () => Promise<void>;
};

const isReady = async (rpcUrl: string): Promise<boolean> =>
  (await Result.tryPromise(() => chainReader(rpcUrl).getChainId())).isOk();

const waitUntilReady = async (rpcUrl: string, attempts: number): Promise<boolean> => {
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (await isReady(rpcUrl)) {
      return true;
    }
    await sleep(100);
  }
  return false;
};

export const startAnvil = async (port: number): Promise<Result<Anvil, E2eStepError>> => {
  const rpcUrl = `http://127.0.0.1:${port}`;
  if (await isReady(rpcUrl)) {
    return Result.err(
      stepFailed(`Port ${port} already has a chain node. Stop it or set another ANVIL_PORT.`),
    );
  }
  const child = spawn("anvil", ["--host", "127.0.0.1", "--port", String(port), "--silent"], {
    stdio: "ignore",
  });
  const state = { running: true };
  const exited = new Promise<void>((resolve) => {
    child.once("exit", () => {
      state.running = false;
      resolve();
    });
    child.once("error", () => {
      state.running = false;
      resolve();
    });
  });
  const stop = async (): Promise<void> => {
    child.kill();
    await exited;
  };
  if ((await waitUntilReady(rpcUrl, 100)) && state.running) {
    return Result.ok({ rpcUrl, stop });
  }
  await stop();
  return Result.err(stepFailed(`anvil did not start on port ${port}. Is Foundry installed?`));
};
