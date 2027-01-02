export type Address = `0x${string}`;

export type ChainContract = {
  readonly address: Address;
  readonly blockCreated?: number;
};

export type GhostChain = {
  readonly id: number;
  readonly name: string;
  readonly nativeCurrency: {
    readonly name: string;
    readonly symbol: string;
    readonly decimals: number;
  };
  readonly rpcUrls: {
    readonly default: { readonly http: ReadonlyArray<string> };
  };
  readonly blockExplorers: {
    readonly default: { readonly name: string; readonly url: string };
  };
  readonly contracts: Readonly<Record<string, ChainContract>>;
  readonly testnet?: boolean;
};
