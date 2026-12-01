import { fileURLToPath } from "node:url";
import { defineConfig, configVariable } from "hardhat/config";
import hardhatVerify from "@nomicfoundation/hardhat-verify";
export default defineConfig({
  plugins: [hardhatVerify],
  solidity: {
    version: "0.8.31",
    // Local npm compiler avoids an unrecorded global compiler download.
    path: fileURLToPath(new URL("./node_modules/solc/soljson.js", import.meta.url)),
    settings: { evmVersion: "osaka", optimizer: { enabled: true, runs: 200 } },
  },
  networks: {
    hardhat: { type: "edr-simulated", chainType: "l1", hardfork: "osaka" },
    monadTestnet: { type: "http", url: "https://testnet-rpc.monad.xyz", chainId: 10143 },
  },
  verify: { etherscan: { apiKey: configVariable("ETHERSCAN_API_KEY") } },
  chainDescriptors: {
    10143: {
      name: "Monad Testnet",
      blockExplorers: { etherscan: { name: "Monadscan", url: "https://testnet.monadscan.com", apiUrl: "https://api.etherscan.io/v2/api" } },
    },
  },
});
