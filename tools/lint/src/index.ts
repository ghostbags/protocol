import { relative, sep } from "node:path";
import { definePlugin, defineRule } from "vite-plus/lint/plugins";

interface Options {
  baseline?: Record<string, number>;
}

const noComments = defineRule({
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
    const options = (context.options[0] ?? {}) as Options;
    const file = relative(context.cwd, context.filename).split(sep).join("/");
    const allowed = options.baseline?.[file] ?? 0;

    return {
      Program() {
        const comments = context.sourceCode.getAllComments();
        const data = { count: String(comments.length), allowed: String(allowed) };
        if (comments.length === allowed) return;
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

const plugin = definePlugin({
  meta: { name: "ghostbags" },
  rules: { "no-comments": noComments },
});

export default plugin;
