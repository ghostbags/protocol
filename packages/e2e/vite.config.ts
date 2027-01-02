import { defineConfig } from "vite-plus";

const e2eProject = (network: "local" | "testnet" | "mainnet") => ({
  test: {
    name: network,
    include: ["e2e/**/*.e2e.ts"],
    env: { GHOSTBAGS_E2E_NETWORK: network },
    fileParallelism: false,
    testTimeout: 600_000,
    hookTimeout: 600_000,
  },
});

export default defineConfig({
  run: {
    tasks: {
      "test:local": {
        command: ["forge build --root ../../contracts", "vp test run --project local"],
        cache: false,
      },
      "test:testnet": {
        command: ["forge build --root ../../contracts", "vp test run --project testnet"],
        cache: false,
      },
      "test:mainnet": {
        command: "vp test run --project mainnet",
        cache: false,
      },
    },
  },
  test: {
    projects: [
      { test: { name: "unit", include: ["test/**/*.test.ts"] } },
      e2eProject("local"),
      e2eProject("testnet"),
      e2eProject("mainnet"),
    ],
  },
});
