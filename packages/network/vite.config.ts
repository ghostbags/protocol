import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    dts: {
      generator: "tsrs",
    },
    exports: { devExports: true },
  },
  run: {
    tasks: {
      "test:chain": {
        command: ["forge build --root ../../contracts", "vp test run --project chain"],
        cache: false,
      },
    },
  },
  test: {
    projects: [
      {
        test: {
          name: "unit",
          include: ["test/**/*.test.ts"],
          exclude: ["test/chain/**", "test/storage/**"],
        },
      },
      {
        test: {
          name: "chain",
          include: ["test/chain/**/*.test.ts"],
          fileParallelism: false,
          testTimeout: 30_000,
        },
      },
      {
        test: {
          name: "storage",
          include: ["test/storage/**/*.test.ts"],
          testTimeout: 30_000,
        },
      },
    ],
  },
});
