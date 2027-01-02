const app = {
  type: "tuple",
  components: [
    { name: "name", type: "string" },
    { name: "feeRecipient", type: "address" },
    { name: "feeBps", type: "uint16" },
    { name: "nonce", type: "uint64" },
    { name: "publicKeyHash", type: "bytes32" },
  ],
} as const;

const pendingFeeIncrease = {
  type: "tuple",
  components: [
    { name: "feeBps", type: "uint16" },
    { name: "effectiveAt", type: "uint64" },
  ],
} as const;

export const ghostPassAbi = [
  {
    type: "function",
    name: "registerApp",
    stateMutability: "nonpayable",
    inputs: [
      { name: "appName", type: "string" },
      { name: "feeRecipient", type: "address" },
      { name: "feeBps", type: "uint16" },
      { name: "publicKey", type: "bytes" },
      { name: "signature", type: "bytes" },
    ],
    outputs: [{ name: "appId", type: "uint256" }],
  },
  {
    type: "function",
    name: "appIdOfPublicKeyHash",
    stateMutability: "view",
    inputs: [{ name: "publicKeyHash", type: "bytes32" }],
    outputs: [{ name: "appId", type: "uint256" }],
  },
  {
    type: "function",
    name: "changeApp",
    stateMutability: "nonpayable",
    inputs: [
      { name: "appId", type: "uint256" },
      { name: "nonce", type: "uint64" },
      { name: "feeRecipient", type: "address" },
      { name: "feeBps", type: "uint16" },
      { name: "publicKey", type: "bytes" },
      { name: "signature", type: "bytes" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "app",
    stateMutability: "view",
    inputs: [{ name: "appId", type: "uint256" }],
    outputs: [{ name: "current", ...app }],
  },
  {
    type: "function",
    name: "pendingFeeIncrease",
    stateMutability: "view",
    inputs: [{ name: "appId", type: "uint256" }],
    outputs: [{ name: "pending", ...pendingFeeIncrease }],
  },
  {
    type: "function",
    name: "ownerOf",
    stateMutability: "view",
    inputs: [{ name: "tokenId", type: "uint256" }],
    outputs: [{ name: "", type: "address" }],
  },
  {
    type: "event",
    name: "AppRegistered",
    anonymous: false,
    inputs: [
      { name: "appId", type: "uint256", indexed: true },
      { name: "holder", type: "address", indexed: true },
      { name: "feeRecipient", type: "address", indexed: false },
      { name: "feeBps", type: "uint16", indexed: false },
      { name: "publicKeyHash", type: "bytes32", indexed: false },
      { name: "name", type: "string", indexed: false },
    ],
  },
  {
    type: "event",
    name: "AppChanged",
    anonymous: false,
    inputs: [
      { name: "appId", type: "uint256", indexed: true },
      { name: "nonce", type: "uint64", indexed: false },
      { name: "feeRecipient", type: "address", indexed: false },
      { name: "feeBps", type: "uint16", indexed: false },
      { name: "feeEffectiveAt", type: "uint64", indexed: false },
    ],
  },
  {
    type: "error",
    name: "FeeTooHigh",
    inputs: [
      { name: "feeBps", type: "uint16" },
      { name: "maxFeeBps", type: "uint16" },
    ],
  },
  { type: "error", name: "InvalidSignature", inputs: [] },
  {
    type: "error",
    name: "PublicKeyAlreadyRegistered",
    inputs: [{ name: "appId", type: "uint256" }],
  },
  { type: "error", name: "UnknownApp", inputs: [{ name: "appId", type: "uint256" }] },
  { type: "error", name: "WrongAppKey", inputs: [{ name: "appId", type: "uint256" }] },
  {
    type: "error",
    name: "WrongNonce",
    inputs: [
      { name: "appId", type: "uint256" },
      { name: "nonce", type: "uint64" },
      { name: "expectedNonce", type: "uint64" },
    ],
  },
  { type: "error", name: "ZeroFeeRecipient", inputs: [] },
] as const;
