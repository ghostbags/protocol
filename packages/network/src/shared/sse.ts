export type SseEvent = {
  readonly event: string;
  readonly data: string;
  readonly id?: string;
};

export type SseRead = {
  readonly events: ReadonlyArray<SseEvent>;
  readonly buffer: string;
};

export const EMPTY_SSE_BUFFER = "";

const DEFAULT_EVENT = "message";

type Field = { readonly name: string; readonly value: string };

const fieldOf = (line: string): Field => {
  const colon = line.indexOf(":");
  if (colon === -1) {
    return { name: line, value: "" };
  }
  const value = line.slice(colon + 1);
  return { name: line.slice(0, colon), value: value.startsWith(" ") ? value.slice(1) : value };
};

const eventOf = (block: string): SseEvent | undefined => {
  const fields = block
    .split("\n")
    .filter((line) => line !== "" && !line.startsWith(":"))
    .map(fieldOf);
  const data = fields.filter((field) => field.name === "data").map((field) => field.value);
  if (data.length === 0) {
    return undefined;
  }
  const event = fields.findLast((field) => field.name === "event")?.value ?? DEFAULT_EVENT;
  const id = fields.findLast((field) => field.name === "id")?.value;
  return id === undefined ? { event, data: data.join("\n") } : { event, data: data.join("\n"), id };
};

export const readSseEvents = (buffer: string, chunk: string): SseRead => {
  const blocks = `${buffer}${chunk}`.replaceAll("\r\n", "\n").replaceAll("\r", "\n").split("\n\n");
  const rest = blocks.at(-1) ?? "";
  return {
    events: blocks.slice(0, -1).flatMap((block) => {
      const event = eventOf(block);
      return event === undefined ? [] : [event];
    }),
    buffer: rest,
  };
};
