export const ghostAccountFactoryAbi = [
  {
    type: "function",
    name: "accountAddress",
    inputs: [{ name: "publicKeyHash", type: "bytes32" }],
    outputs: [{ name: "", type: "address" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "accountInitCodeHash",
    inputs: [{ name: "publicKeyHash", type: "bytes32" }],
    outputs: [{ name: "", type: "bytes32" }],
    stateMutability: "pure",
  },
  {
    type: "function",
    name: "deploy",
    inputs: [{ name: "publicKeyHash", type: "bytes32" }],
    outputs: [{ name: "account", type: "address" }],
    stateMutability: "nonpayable",
  },
  {
    type: "event",
    name: "AccountDeployed",
    inputs: [
      { name: "account", type: "address", indexed: true },
      { name: "publicKeyHash", type: "bytes32", indexed: true },
    ],
    anonymous: false,
  },
  { type: "error", name: "AccountAlreadyDeployed", inputs: [{ name: "account", type: "address" }] },
] as const;
