import { Result, TaggedError } from "better-result";

export type SanctionsList = {
  readonly addresses: ReadonlyArray<string>;
};

export class SanctionsListFormatError extends TaggedError("SanctionsListFormatError")<{
  message: string;
}> {}

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

const SDN_DIGITAL_CURRENCY_ID =
  /<idType>\s*Digital Currency Address - [^<]*<\/idType>\s*<idNumber>\s*([^<]*?)\s*<\/idNumber>/g;

const isEvmAddress = (value: string): boolean => EVM_ADDRESS.test(value);

const uniqueSorted = (values: ReadonlyArray<string>): ReadonlyArray<string> =>
  [...new Set(values)].toSorted();

const toList = (values: ReadonlyArray<string>): SanctionsList => ({
  addresses: uniqueSorted(
    values.flatMap((value) => (isEvmAddress(value) ? [value.toLowerCase()] : [])),
  ),
});

const formatError = (detail: string): SanctionsListFormatError =>
  new SanctionsListFormatError({
    message: `The sanctions list is not an OFAC SDN XML file or a JSON list of addresses: ${detail}.`,
  });

const parseSdnXml = (text: string): Result<SanctionsList, SanctionsListFormatError> => {
  if (!text.includes("<sdnList")) {
    return Result.err(formatError("it has no sdnList element"));
  }
  const ids = [...text.matchAll(SDN_DIGITAL_CURRENCY_ID)].map((match) => match[1] ?? "");
  return ids.length === 0
    ? Result.err(formatError("it has no digital currency address"))
    : Result.ok(toList(ids));
};

const isStringList = (value: unknown): value is ReadonlyArray<string> =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

const parseJsonList = (text: string): Result<SanctionsList, SanctionsListFormatError> =>
  Result.try(() => {
    const value: unknown = JSON.parse(text);
    return value;
  })
    .mapError(() => formatError("it is not valid JSON"))
    .andThen((value) =>
      isStringList(value) && value.length > 0
        ? Result.ok(toList(value))
        : Result.err(formatError("it is not a non-empty JSON list of address strings")),
    );

export const parseSanctionsList = (text: string): Result<SanctionsList, SanctionsListFormatError> =>
  text.trimStart().startsWith("[") ? parseJsonList(text) : parseSdnXml(text);

export const withDenyList = (
  list: Readonly<SanctionsList>,
  denied: ReadonlyArray<string>,
): SanctionsList => ({
  addresses: uniqueSorted([...list.addresses, ...toList(denied).addresses]),
});

export const isSanctioned = (list: Readonly<SanctionsList>, address: string): boolean =>
  list.addresses.includes(address.toLowerCase());
