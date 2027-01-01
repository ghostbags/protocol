import { relative, sep } from "node:path";
import { defineRule } from "vite-plus/lint/plugins";

type Baseline = Readonly<Record<string, number>>;

const isBaseline = (value: unknown): value is Baseline =>
  typeof value === "object" &&
  value !== null &&
  Object.values(value).every((count) => Number.isInteger(count));

const baselineFrom = (options: unknown): Baseline => {
  if (typeof options !== "object" || options === null || !("baseline" in options)) {
    return {};
  }
  return isBaseline(options.baseline) ? options.baseline : {};
};

export const noComments = defineRule({
  meta: {
    type: "suggestion",
    schema: [
      {
        type: "object",
        properties: {
          baseline: { type: "object", additionalProperties: { type: "integer", minimum: 1 } },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      noComment:
        "Comments are not allowed. Make the code say it, or record the decision outside the code.",
      overBaseline:
        "This file has {{count}} comments, but the comment baseline allows {{allowed}}. Delete the new comments.",
      staleBaseline:
        "This file has {{count}} comments, but the comment baseline allows {{allowed}}. Lower its entry in comments-baseline.json to {{count}}, or remove the entry at 0.",
    },
  },
  create(context) {
    const file = relative(context.cwd, context.filename).split(sep).join("/");
    const allowed = baselineFrom(context.options[0])[file] ?? 0;

    return {
      Program() {
        const comments = context.sourceCode.getAllComments();
        const data = { count: String(comments.length), allowed: String(allowed) };
        if (comments.length === allowed) {
          return;
        }
        if (comments.length < allowed) {
          context.report({ loc: { line: 1, column: 0 }, messageId: "staleBaseline", data });
          return;
        }
        const messageId = allowed === 0 ? "noComment" : "overBaseline";
        for (const comment of comments) {
          context.report({ loc: comment.loc, messageId, data });
        }
      },
    };
  },
});
