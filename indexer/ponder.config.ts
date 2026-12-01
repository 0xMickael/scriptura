import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createConfig } from "ponder";
import { commercialBankAbi, seurAbi, settlementEngineAbi, stableCoAbi } from "./abis";
import type { Deployments } from "./deployments";

const here = dirname(fileURLToPath(import.meta.url));

// Same convention as the relayer (relayer/src/config.ts): CHAIN_NAME selects which committed
// deployments file to read. The chain is the source of truth — the indexer reads addresses
// and startBlock from there, never hardcodes them.
const chainName = process.env.CHAIN_NAME ?? "local";
const deploymentsDir = process.env.DEPLOYMENTS_DIR ?? resolve(here, "..", "deployments");
const deployment = JSON.parse(
  readFileSync(resolve(deploymentsDir, `${chainName}.json`), "utf8"),
) as Deployments;

// Sepolia: PONDER_RPC_URL wins (comma-separated list = pool: Ponder spreads requests over the
// endpoints and backs off any that answers 429), then RPC_URL, then SEPOLIA_RPC_URL. Local:
// RPC_URL, else the Anvil default — PONDER_RPC_URL is ignored so a Sepolia pool never hijacks a
// local run. Measured 2026-12-01: a free Infura key alone stalls the backfill (its per-second
// cap sits below Ponder's 3 req/s floor → endless 429s), while Infura + PublicNode (keyless, but
// only ~2 days of logs) is ready in seconds. Avoid Alchemy Free here: eth_getLogs capped at 10 blocks.
const rpcEnv =
  chainName === "sepolia"
    ? (process.env.PONDER_RPC_URL ?? process.env.RPC_URL ?? process.env.SEPOLIA_RPC_URL)
    : (process.env.RPC_URL ?? "http://127.0.0.1:8545");

if (!rpcEnv) {
  throw new Error("PONDER_RPC_URL (or RPC_URL / SEPOLIA_RPC_URL) is required when CHAIN_NAME=sepolia");
}
const rpc = rpcEnv.split(",").map((url) => url.trim()).filter(Boolean);

// Every source shares the same deploy block — no event predates the genesis deploy.
const startBlock = deployment.startBlock;

export default createConfig({
  chains: {
    [chainName]: {
      id: deployment.chainId,
      rpc,
      // Sparse-event contracts: fetch logs in wide fixed ranges so a catch-up costs about one
      // eth_getLogs per event filter per 10,000 blocks (~1.4 days of Sepolia) instead of
      // thousands. 10,000 is the free Infura cap (measured 2026-12-01; PublicNode accepts it too).
      ethGetLogsBlockRange: 10_000,
      // Realtime head-polling: Ponder's 1s default is sized for a local Anvil. Sepolia mines a
      // block every ~12s, so 1s polling burns ~86k requests/day on a rate-limited endpoint for
      // nothing; 15s trades ~one block of indexing latency for a ~15x cut in steady RPC load.
      pollingInterval: chainName === "sepolia" ? 15_000 : 1_000,
    },
  },
  contracts: {
    SettlementEngine: {
      chain: chainName,
      abi: settlementEngineAbi,
      address: deployment.settlementEngine,
      startBlock,
    },
    BankA: {
      chain: chainName,
      abi: commercialBankAbi,
      address: deployment.bankA,
      startBlock,
    },
    BankB: {
      chain: chainName,
      abi: commercialBankAbi,
      address: deployment.bankB,
      startBlock,
    },
    StableCo: {
      chain: chainName,
      abi: stableCoAbi,
      address: deployment.stableCo,
      startBlock,
    },
    SEUR: {
      chain: chainName,
      abi: seurAbi,
      address: deployment.seur,
      startBlock,
    },
  },
});
