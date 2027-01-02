const shieldQuote = {
  type: "tuple",
  components: [
    { name: "asset", type: "uint32" },
    { name: "protocolFeeBps", type: "uint16" },
    { name: "appFeeBps", type: "uint16" },
    { name: "protocolFee", type: "uint256" },
    { name: "appFee", type: "uint256" },
    { name: "netAmount", type: "uint256" },
  ],
} as const;

export const ghostPoolAbi = [
  {
    type: "function",
    name: "shield",
    stateMutability: "nonpayable",
    inputs: [
      { name: "token", type: "address" },
      { name: "amount", type: "uint256" },
      { name: "hiddenOwner", type: "bytes" },
      { name: "appId", type: "uint256" },
      { name: "maxAppFeeBps", type: "uint16" },
      { name: "memo", type: "bytes" },
    ],
    outputs: [{ name: "shieldId", type: "uint256" }],
  },
  {
    type: "function",
    name: "quoteShield",
    stateMutability: "view",
    inputs: [
      { name: "token", type: "address" },
      { name: "amount", type: "uint256" },
      { name: "appId", type: "uint256" },
    ],
    outputs: [{ name: "quote", ...shieldQuote }],
  },
  {
    type: "event",
    name: "ShieldQueued",
    anonymous: false,
    inputs: [
      { name: "shieldId", type: "uint256", indexed: true },
      { name: "depositor", type: "address", indexed: true },
      { name: "token", type: "address", indexed: true },
      { name: "amount", type: "uint256", indexed: false },
      { name: "appId", type: "uint256", indexed: false },
      { name: "quote", indexed: false, ...shieldQuote },
      { name: "hiddenOwner", type: "bytes", indexed: false },
      { name: "memo", type: "bytes", indexed: false },
    ],
  },
  {
    type: "event",
    name: "AppFeePaid",
    anonymous: false,
    inputs: [
      { name: "appId", type: "uint256", indexed: true },
      { name: "token", type: "address", indexed: true },
      { name: "feeRecipient", type: "address", indexed: false },
      { name: "amount", type: "uint256", indexed: false },
    ],
  },
  { type: "error", name: "ShieldsPaused", inputs: [] },
  { type: "error", name: "TokenNotApproved", inputs: [{ name: "token", type: "address" }] },
  {
    type: "error",
    name: "ShieldTooSmall",
    inputs: [
      { name: "amount", type: "uint256" },
      { name: "minShield", type: "uint256" },
    ],
  },
  {
    type: "error",
    name: "ShieldTooLarge",
    inputs: [
      { name: "amount", type: "uint256" },
      { name: "maxShield", type: "uint256" },
    ],
  },
  {
    type: "error",
    name: "PoolCapExceeded",
    inputs: [
      { name: "totalValue", type: "uint256" },
      { name: "amount", type: "uint256" },
      { name: "poolCap", type: "uint256" },
    ],
  },
  {
    type: "error",
    name: "AppFeeTooHigh",
    inputs: [
      { name: "appFeeBps", type: "uint16" },
      { name: "maxAppFeeBps", type: "uint16" },
    ],
  },
  { type: "error", name: "InvalidHiddenOwner", inputs: [] },
  { type: "error", name: "InvalidMemoLength", inputs: [{ name: "length", type: "uint256" }] },
  { type: "error", name: "InvalidMemoFormat", inputs: [{ name: "format", type: "bytes1" }] },
  { type: "error", name: "TokenTransferFailed", inputs: [{ name: "token", type: "address" }] },
  {
    type: "error",
    name: "TokenAmountMismatch",
    inputs: [
      { name: "amount", type: "uint256" },
      { name: "received", type: "uint256" },
    ],
  },
  { type: "error", name: "UnknownApp", inputs: [{ name: "appId", type: "uint256" }] },
  {
    type: "function",
    name: "getShield",
    stateMutability: "view",
    inputs: [{ name: "shieldId", type: "uint256" }],
    outputs: [
      {
        name: "",
        type: "tuple",
        components: [
          { name: "depositor", type: "address" },
          { name: "queuedAt", type: "uint40" },
          { name: "status", type: "uint8" },
          { name: "protocolFeeBps", type: "uint16" },
          { name: "appFeeBps", type: "uint16" },
          { name: "token", type: "address" },
          { name: "amount", type: "uint64" },
          { name: "asset", type: "uint32" },
          { name: "appId", type: "uint256" },
        ],
      },
    ],
  },
  { type: "error", name: "UnknownShield", inputs: [{ name: "shieldId", type: "uint256" }] },
  {
    type: "function",
    name: "refund",
    stateMutability: "nonpayable",
    inputs: [{ name: "shieldId", type: "uint256" }],
    outputs: [],
  },
  {
    type: "event",
    name: "ShieldRefunded",
    inputs: [
      { name: "shieldId", type: "uint256", indexed: true },
      { name: "depositor", type: "address", indexed: true },
      { name: "token", type: "address", indexed: true },
      { name: "amount", type: "uint256", indexed: false },
    ],
  },
  {
    type: "error",
    name: "NotDepositor",
    inputs: [
      { name: "shieldId", type: "uint256" },
      { name: "caller", type: "address" },
    ],
  },
  {
    type: "error",
    name: "RefundNotAvailable",
    inputs: [
      { name: "shieldId", type: "uint256" },
      { name: "availableAt", type: "uint256" },
    ],
  },
  {
    type: "error",
    name: "ShieldNotRefundable",
    inputs: [
      { name: "shieldId", type: "uint256" },
      { name: "status", type: "uint8" },
    ],
  },
  {
    type: "function",
    name: "isRecentRoot",
    stateMutability: "view",
    inputs: [{ name: "root", type: "bytes" }],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    type: "function",
    name: "nullifierSpent",
    stateMutability: "view",
    inputs: [{ name: "nullifier", type: "bytes" }],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    type: "function",
    name: "settings",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "address" }],
  },
  {
    type: "event",
    name: "NotesCommitted",
    inputs: [
      { name: "firstLeafIndex", type: "uint256", indexed: true },
      { name: "commitments", type: "bytes[]", indexed: false },
      { name: "memos", type: "bytes[]", indexed: false },
      { name: "newRoot", type: "bytes", indexed: false },
    ],
  },
  {
    type: "function",
    name: "quoteUnshield",
    stateMutability: "view",
    inputs: [
      { name: "token", type: "address" },
      { name: "amount", type: "uint256" },
      { name: "appId", type: "uint256" },
    ],
    outputs: [
      {
        name: "quote",
        type: "tuple",
        components: [
          { name: "protocolFeeBps", type: "uint16" },
          { name: "appFeeBps", type: "uint16" },
          { name: "protocolFee", type: "uint256" },
          { name: "appFee", type: "uint256" },
          { name: "netAmount", type: "uint256" },
          { name: "protocolFeeRecipient", type: "address" },
          { name: "appFeeRecipient", type: "address" },
        ],
      },
    ],
  },
  {
    type: "event",
    name: "Unshielded",
    anonymous: false,
    inputs: [
      { name: "nullifierHash", type: "bytes32", indexed: true },
      { name: "recipient", type: "address", indexed: true },
      { name: "token", type: "address", indexed: true },
      { name: "amount", type: "uint256", indexed: false },
      { name: "netAmount", type: "uint256", indexed: false },
    ],
  },
] as const;
