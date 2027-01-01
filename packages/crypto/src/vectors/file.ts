import { Result, TaggedError } from "better-result";

export const VECTOR_FILE_FORMAT = "ghostbags-test-vectors";
export const VECTOR_FILE_VERSION = 1;

export type Hex = `0x${string}`;

export type VectorFile<V> = {
  readonly format: typeof VECTOR_FILE_FORMAT;
  readonly version: typeof VECTOR_FILE_VERSION;
  readonly suite: string;
  readonly description: string;
  readonly vectors: ReadonlyArray<V>;
};

export class VectorFileJsonError extends TaggedError("VectorFileJsonError")<{
  message: string;
  cause: unknown;
}> {}

export class VectorFileShapeError extends TaggedError("VectorFileShapeError")<{
  suite: string;
  path: string;
  message: string;
}> {}

export type VectorFileError = VectorFileJsonError | VectorFileShapeError;

export const isHex = (value: unknown): value is Hex =>
  typeof value === "string" && /^0x(?:[0-9a-f]{2})*$/.test(value);

const shapeError = (suite: string, path: string): VectorFileShapeError =>
  new VectorFileShapeError({
    suite,
    path,
    message: `The "${suite}" test vector file has a bad "${path}". Generate the file again with the vector generator.`,
  });

type Envelope = {
  readonly description: string;
  readonly vectors: ReadonlyArray<unknown>;
};

const checkEnvelope = (value: unknown, suite: string): Result<Envelope, VectorFileShapeError> => {
  if (typeof value !== "object" || value === null) {
    return Result.err(shapeError(suite, "envelope"));
  }
  if (!("format" in value) || value.format !== VECTOR_FILE_FORMAT) {
    return Result.err(shapeError(suite, "format"));
  }
  if (!("version" in value) || value.version !== VECTOR_FILE_VERSION) {
    return Result.err(shapeError(suite, "version"));
  }
  if (!("suite" in value) || value.suite !== suite) {
    return Result.err(shapeError(suite, "suite"));
  }
  if (!("description" in value) || typeof value.description !== "string") {
    return Result.err(shapeError(suite, "description"));
  }
  if (!("vectors" in value) || !Array.isArray(value.vectors)) {
    return Result.err(shapeError(suite, "vectors"));
  }
  const vectors: ReadonlyArray<unknown> = value.vectors;
  return Result.ok({ description: value.description, vectors });
};

const parseEnvelope = (json: string, suite: string): Result<Envelope, VectorFileError> =>
  Result.try({
    try: () => checkEnvelope(JSON.parse(json), suite),
    catch: (cause) =>
      new VectorFileJsonError({ message: "The test vector file is not valid JSON.", cause }),
  }).andThen((envelope) => envelope);

const parseVectors = <V>(
  items: ReadonlyArray<unknown>,
  suite: string,
  isVector: (item: unknown) => item is V,
): Result<ReadonlyArray<V>, VectorFileShapeError> => {
  const badIndex = items.findIndex((item) => !isVector(item));
  return badIndex === -1
    ? Result.ok(items.filter(isVector))
    : Result.err(shapeError(suite, `vectors[${badIndex}]`));
};

export const parseVectorFile = <V>(
  json: string,
  suite: string,
  isVector: (item: unknown) => item is V,
): Result<VectorFile<V>, VectorFileError> =>
  parseEnvelope(json, suite).andThen(({ description, vectors }) =>
    parseVectors(vectors, suite, isVector).map((parsed): VectorFile<V> => ({
      format: VECTOR_FILE_FORMAT,
      version: VECTOR_FILE_VERSION,
      suite,
      description,
      vectors: parsed,
    })),
  );

export const formatVectorFile = <V>(file: VectorFile<V>): string =>
  `${JSON.stringify(file, null, 2)}\n`;
