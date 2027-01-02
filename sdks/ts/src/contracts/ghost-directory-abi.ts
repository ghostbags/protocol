export const ghostDirectoryAbi = [
  {
    type: "function",
    name: "registerBundle",
    stateMutability: "nonpayable",
    inputs: [{ name: "keyBundle", type: "bytes" }],
    outputs: [{ name: "commitment", type: "bytes32" }],
  },
  {
    type: "function",
    name: "registeredBlock",
    stateMutability: "view",
    inputs: [{ name: "commitment", type: "bytes32" }],
    outputs: [{ name: "blockNumber", type: "uint256" }],
  },
  {
    type: "event",
    name: "BundleRegistered",
    inputs: [
      { name: "commitment", type: "bytes32", indexed: true },
      { name: "keyBundle", type: "bytes", indexed: false },
    ],
  },
  {
    type: "error",
    name: "BundleAlreadyRegistered",
    inputs: [
      { name: "commitment", type: "bytes32" },
      { name: "blockNumber", type: "uint256" },
    ],
  },
  { type: "error", name: "InvalidKeyBundleLength", inputs: [{ name: "length", type: "uint256" }] },
  {
    type: "error",
    name: "UnsupportedKeyBundleVersion",
    inputs: [{ name: "version", type: "uint8" }],
  },
] as const;
