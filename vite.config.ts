import cloudflare from "@cloudflare/oxlint-config/vite-plus";
import { defineConfig } from "vite-plus";
import baseline from "./comments-baseline.json" with { type: "json" };

const CORE = [
  "packages/crypto/src/**",
  "sdks/ts/src/**",
  "tools/deploy/src/**",
  "tools/reverify/src/**",
];
const SHELL = ["sdks/ts/src/shell/**", "tools/deploy/src/cli.ts", "tools/reverify/src/shell/**"];
const PUBLIC_BOUNDARY = ["sdks/ts/src/shell/throw-on-error.ts"];

export default defineConfig({
  staged: {
    "*": "vp check --fix",
  },
  fmt: {
    ignorePatterns: ["contracts/**", "vectors/**"],
  },
  lint: {
    extends: [cloudflare],
    env: cloudflare.env,
    ignorePatterns: [...cloudflare.ignorePatterns, "contracts/**"],
    jsPlugins: [
      { name: "vite-plus", specifier: "vite-plus/oxlint-plugin" },
      { name: "ghostbags", specifier: "./tools/lint/src/index.ts" },
    ],
    rules: {
      "vite-plus/prefer-vite-plus-imports": "error",
      "ghostbags/no-comments": ["error", { baseline }],
      "ghostbags/no-class": "error",
      "ghostbags/no-throw": "error",
      "ghostbags/no-try": "error",
      "no-param-reassign": ["error", { props: true }],
      "typescript/consistent-type-assertions": ["error", { assertionStyle: "never" }],
      "typescript/no-non-null-assertion": "error",
      "typescript/no-unsafe-type-assertion": "error",
      "typescript/prefer-readonly-parameter-types": [
        "error",
        {
          ignoreInferredTypes: true,
          allow: [
            { from: "lib", name: "Uint8Array" },
            { from: "package", package: "better-result", name: ["Ok", "Err", "Result"] },
          ],
        },
      ],
      "typescript/switch-exhaustiveness-check": "error",
    },
    overrides: [
      {
        files: CORE,
        rules: {
          "no-restricted-globals": ["error", "process"],
          "no-restricted-properties": [
            "error",
            { object: "Date", property: "now", message: "Take the clock as a deps argument." },
            { object: "Math", property: "random", message: "Take randomness as a deps argument." },
          ],
        },
      },
      {
        files: SHELL,
        rules: {
          "no-restricted-globals": "off",
          "no-restricted-properties": "off",
        },
      },
      {
        files: PUBLIC_BOUNDARY,
        rules: { "ghostbags/no-throw": "off" },
      },
      {
        files: ["packages/examples/**"],
        rules: {
          "ghostbags/no-try": "off",
          "no-restricted-imports": [
            "error",
            {
              paths: [
                {
                  name: "better-result",
                  message:
                    "Integrators use the SDK with plain await and try/catch. Import only @ghostbags/sdk.",
                },
              ],
            },
          ],
        },
      },
      {
        files: ["tools/lint/**"],
        rules: { "typescript/prefer-readonly-parameter-types": "off" },
      },
      {
        files: ["packages/network/src/relayer/send.ts", "packages/network/src/screener/send.ts"],
        rules: { "typescript/prefer-readonly-parameter-types": "off" },
      },
    ],
    options: { typeAware: true, typeCheck: true },
  },
  run: {
    cache: true,
  },
});
