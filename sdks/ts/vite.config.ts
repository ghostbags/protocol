import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: {
      index: "src/index.ts",
      actions: "src/actions/index.ts",
      chains: "src/chains/index.ts",
      "prover-worker": "src/prover/prover-worker.ts",
    },
    dts: {
      generator: "tsrs",
    },
    exports: { devExports: true },
    tsconfig: "tsconfig.build.json",
    deps: {
      alwaysBundle: [/^@ghostbags\//],
    },
  },
  run: {
    tasks: {
      "test:chain": {
        command: "vp test run --project chain",
        cache: false,
      },
    },
  },
  test: {
    projects: [
      {
        extends: true,
        test: { name: "unit", include: ["test/**/*.test.ts"] },
      },
      {
        extends: true,
        test: {
          name: "package",
          include: ["package-test/**/*.test.ts"],
          testTimeout: 120_000,
          hookTimeout: 300_000,
        },
      },
      {
        extends: true,
        test: {
          name: "chain",
          include: ["chain-test/**/*.test.ts"],
          testTimeout: 60_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
