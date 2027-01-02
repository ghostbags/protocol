import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    dts: {
      generator: "tsrs",
    },
    exports: { devExports: true },
  },
  test: {
    projects: [
      {
        test: {
          name: "unit",
          include: ["test/**/*.test.ts"],
          exclude: ["test/chain/**"],
        },
      },
      {
        test: {
          name: "chain",
          include: ["test/chain/**/*.test.ts"],
          fileParallelism: false,
          testTimeout: 30_000,
          fileParallelism: false,
        },
      },
    ],
  },
});
