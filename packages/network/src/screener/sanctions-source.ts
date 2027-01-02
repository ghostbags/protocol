import { Result, TaggedError } from "better-result";
import type { SanctionsList, SanctionsListFormatError } from "./sanctions-list.ts";
import { parseSanctionsList, withDenyList } from "./sanctions-list.ts";

export type FetchText = (url: string) => Promise<Response>;

export class SanctionsListFetchError extends TaggedError("SanctionsListFetchError")<{
  url: string;
  status: number | undefined;
  message: string;
  cause: unknown;
}> {}

export type LoadSanctionsListError = SanctionsListFetchError | SanctionsListFormatError;

const HTTP_OK = 200;

const fetchFailed = (url: string, status: number | undefined, cause: unknown) =>
  new SanctionsListFetchError({
    url,
    status,
    message:
      status === undefined
        ? `The sanctions list at ${url} did not answer.`
        : `The sanctions list at ${url} answered with status ${status}.`,
    cause,
  });

const readBody = async (
  url: string,
  fetchText: FetchText,
): Promise<Result<string, SanctionsListFetchError>> => {
  const response = await Result.tryPromise({
    try: () => fetchText(url),
    catch: (cause) => fetchFailed(url, undefined, cause),
  });
  if (response.isErr()) {
    return response;
  }
  if (response.value.status !== HTTP_OK) {
    return Result.err(fetchFailed(url, response.value.status, undefined));
  }
  return Result.tryPromise({
    try: () => response.value.text(),
    catch: (cause) => fetchFailed(url, undefined, cause),
  });
};

export const loadSanctionsList = async (
  url: string,
  fetchText: FetchText,
): Promise<Result<SanctionsList, LoadSanctionsListError>> =>
  (await readBody(url, fetchText)).andThen(parseSanctionsList);

export type LoadedSanctionsList = {
  readonly list: SanctionsList;
  readonly updatedAt: Date;
};

export type SanctionsSourceDeps = {
  readonly url: string;
  readonly denyList: ReadonlyArray<string>;
  readonly fetchText: FetchText;
  readonly now: () => Date;
};

export type SanctionsSource = {
  readonly current: () => LoadedSanctionsList | undefined;
  readonly refresh: () => Promise<Result<LoadedSanctionsList, LoadSanctionsListError>>;
};

export const sanctionsSource = (deps: SanctionsSourceDeps): SanctionsSource => {
  let current: LoadedSanctionsList | undefined;
  return {
    current: () => current,
    refresh: async () =>
      (await loadSanctionsList(deps.url, deps.fetchText)).map((list) => {
        current = { list: withDenyList(list, deps.denyList), updatedAt: deps.now() };
        return current;
      }),
  };
};
