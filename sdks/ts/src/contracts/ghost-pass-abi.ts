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
  { type: "error", name: "ZeroFeeRecipient", inputs: [] },
] as const;
