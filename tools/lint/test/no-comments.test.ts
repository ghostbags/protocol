import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";
import plugin from "../src/index.ts";

RuleTester.describe = describe;
RuleTester.it = it;

const rule = plugin.rules["no-comments"]!;
const tester = new RuleTester({ cwd: "/repo" });

tester.run("no-comments", rule, {
  valid: [
    { code: "export const a = 1;", filename: "/repo/src/a.ts" },
    {
      code: "// old\n// older\nexport const a = 1;",
      filename: "/repo/src/a.ts",
      options: [{ baseline: { "src/a.ts": 2 } }],
    },
  ],
  invalid: [
    {
      code: "// note\nexport const a = 1;",
      filename: "/repo/src/a.ts",
      errors: [{ messageId: "noComment", line: 1 }],
    },
    {
      code: "// old\n// new\nexport const a = 1;",
      filename: "/repo/src/a.ts",
      options: [{ baseline: { "src/a.ts": 1 } }],
      errors: [
        { messageId: "overBaseline", line: 1, data: { count: "2", allowed: "1" } },
        { messageId: "overBaseline", line: 2, data: { count: "2", allowed: "1" } },
      ],
    },
    {
      code: "// old\nexport const a = 1;",
      filename: "/repo/src/b.ts",
      options: [{ baseline: { "src/a.ts": 1 } }],
      errors: [{ messageId: "noComment", line: 1 }],
    },
    {
      code: "// old\nexport const a = 1;",
      filename: "/repo/src/a.ts",
      options: [{ baseline: { "src/a.ts": 3 } }],
      errors: [{ messageId: "staleBaseline", line: 1, data: { count: "1", allowed: "3" } }],
    },
  ],
});
