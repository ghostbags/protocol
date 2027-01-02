export const ghostAccountAbi = [
  {
    type: "function",
    name: "execute",
    inputs: [
      {
        name: "call",
        type: "tuple",
        components: [
          { name: "to", type: "address" },
          { name: "value", type: "uint256" },
          { name: "data", type: "bytes" },
        ],
      },
      { name: "callNonce", type: "uint256" },
      { name: "signature", type: "bytes" },
    ],
    outputs: [{ name: "result", type: "bytes" }],
    stateMutability: "nonpayable",
  },
  {
    type: "function",
    name: "executeDigest",
    inputs: [
      {
        name: "call",
        type: "tuple",
        components: [
          { name: "to", type: "address" },
          { name: "value", type: "uint256" },
          { name: "data", type: "bytes" },
        ],
      },
      { name: "callNonce", type: "uint256" },
    ],
    outputs: [{ name: "", type: "bytes32" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "nonce",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "publicKeyHash",
    inputs: [],
    outputs: [{ name: "", type: "bytes32" }],
    stateMutability: "view",
  },
  {
    type: "event",
    name: "Executed",
    inputs: [
      { name: "nonce", type: "uint256", indexed: true },
      { name: "to", type: "address", indexed: true },
      { name: "value", type: "uint256", indexed: false },
      { name: "dataHash", type: "bytes32", indexed: false },
    ],
    anonymous: false,
  },
  { type: "error", name: "CallFailed", inputs: [{ name: "returnData", type: "bytes" }] },
  { type: "error", name: "InvalidSignature", inputs: [] },
  {
    type: "error",
    name: "WrongNonce",
    inputs: [
      { name: "given", type: "uint256" },
      { name: "expected", type: "uint256" },
    ],
  },
  {
    type: "error",
    name: "WrongPublicKey",
    inputs: [
      { name: "given", type: "bytes32" },
      { name: "expected", type: "bytes32" },
    ],
  },
] as const;
