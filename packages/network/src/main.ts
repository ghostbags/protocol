import type { RunningRole } from "./roles.ts";
import { startRole } from "./roles.ts";

const STOP_SIGNALS = ["SIGTERM", "SIGINT"] as const;

const stopOnSignal = ({ role, service }: RunningRole): void => {
  const closeAndExit = async (): Promise<void> => {
    await service.close();
    console.info(`${role}: stopped`);
    process.exit(0);
  };
  const stop = (): void => {
    for (const signal of STOP_SIGNALS) {
      process.off(signal, stop);
    }
    void closeAndExit();
  };
  for (const signal of STOP_SIGNALS) {
    process.once(signal, stop);
  }
};

const started = await startRole(process.env);

started.match({
  ok: (running) => {
    console.info(`${running.role}: listening on port ${running.service.port}`);
    stopOnSignal(running);
  },
  err: (error) => {
    console.error(error.message);
    process.exitCode = 1;
  },
});
