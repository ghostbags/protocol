import { definePlugin } from "vite-plus/lint/plugins";
import { noClass, noThrow, noTry } from "./functional.ts";
import { noComments } from "./no-comments.ts";

export default definePlugin({
  meta: { name: "ghostbags" },
  rules: {
    "no-class": noClass,
    "no-comments": noComments,
    "no-throw": noThrow,
    "no-try": noTry,
  },
});
