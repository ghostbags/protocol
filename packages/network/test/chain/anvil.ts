import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { Result } from "better-result";
import { createPublicClient, http } from "viem";

export type Anvil = {
  readonly rpcUrl: string;
  readonly stop: () => Promise<void>;
};

const isReady = async (rpcUrl: string): Promise<boolean> =>
  (
    await Result.tryPromise(() => createPublicClient({ transport: http(rpcUrl) }).getChainId())
  ).isOk();

const waitUntilReady = async (rpcUrl: string, attempts: number): Promise<boolean> => {
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (await isReady(rpcUrl)) {
      return true;
    }
    await sleep(100);
  }
  return false;
};

export const anvilPort = (): number | undefined => {
  const value = Number(process.env["ANVIL_PORT"]);
  return Number.isInteger(value) && value > 0 && value < 65_536 ? value : undefined;
};

export const startAnvil = async (port: number): Promise<Result<Anvil, string>> => {
  const child = spawn("anvil", ["--host", "127.0.0.1", "--port", String(port), "--silent"], {
    stdio: "ignore",
  });
  let running = true;
  const exited = new Promise<void>((resolve) => {
    child.once("exit", () => {
      running = false;
      resolve();
    });
  });
  const stop = async (): Promise<void> => {
    child.kill();
    await exited;
  };
  const rpcUrl = `http://127.0.0.1:${port}`;
  if ((await waitUntilReady(rpcUrl, 100)) && running) {
    return Result.ok({ rpcUrl, stop });
  }
  await stop();
  return Result.err(`anvil did not start on port ${port}.`);
};
