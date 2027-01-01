import { defineConfig } from "vite-plus";
import baseline from "./comments-baseline.json" with { type: "json" };

export default defineConfig({
  staged: {
    "*": "vp check --fix",
  },
  fmt: {
    ignorePatterns: ["contracts/**"],
  },
  lint: {
    ignorePatterns: ["contracts/**"],
    jsPlugins: [
      { name: "vite-plus", specifier: "vite-plus/oxlint-plugin" },
      { name: "ghostbags", specifier: "./tools/lint/src/index.ts" },
    ],
    rules: {
      "vite-plus/prefer-vite-plus-imports": "error",
      "ghostbags/no-comments": ["error", { baseline }],
    },
    options: { typeAware: true, typeCheck: true },
  },
  run: {
    cache: true,
  },
});
