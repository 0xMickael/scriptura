import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getAddress, parseEther, parseUnits, type Address, type Hex } from "viem";
import { z } from "zod";

export type ChainName = "local" | "sepolia";

const address = z
  .string()
  .regex(/^0x[0-9a-fA-F]{40}$/, "invalid address")
  .transform((s) => getAddress(s.toLowerCase()) as Address);

/// Subset of deployments/<chain>.json the relayer consumes. Written by Deploy.s.sol;
/// extra keys (actor directory for the frontend) pass through untouched.
const deploymentsSchema = z.looseObject({
  chainId: z.number().int().positive(),
  startBlock: z.number().int().nonnegative(),
  settlementEngine: address,
  stableCo: address,
  seur: address,
  bankA: address,
  bankB: address,
  depA: address,
  depB: address,
  relayer: address,
});

export type Deployments = z.infer<typeof deploymentsSchema>;

export interface Config {
  chain: ChainName;
  rpcUrl: string;
  /** The relayer's own private key — the ONLY key this service holds (gas-only EOA). */
  relayerPk: Hex;
  port: number;
  /** Alert threshold for the relayer's gas balance, in wei. */
  minRelayerBalance: bigint;
  fundCheckIntervalMs: number;
  /** Test deposits credited per Option B faucet onboarding, in 6-decimals units. */
  faucetAmount: bigint;
  /** Abuse limits on the public endpoints, or null when disabled. */
  rateLimits: RateLimits | null;
  /**
   * Fastify `trustProxy`: false when clients connect directly; the proxy hop count behind a
   * hosting proxy (3 on Render), so the client IP — the rate-limit key — is read from
   * X-Forwarded-For instead of being the proxy's own address for everyone. `true` trusts the
   * leftmost entry, which a client can forge to dodge the per-IP limits.
   */
  trustProxy: boolean | number;
  deployments: Deployments;
}

/**
 * Limits that bound how fast a public visitor can make the relayer spend its gas. The
 * contracts already cap each address to one onboarding; these cap the rate of new
 * addresses (and of intents) per client IP, plus a global daily onboarding budget.
 */
export interface RateLimits {
  /** POST /faucet requests per client IP per 24 h. */
  faucetPerIpPerDay: number;
  /** Successful onboardings per UTC day, all clients together. */
  faucetPerDay: number;
  /** POST /intent requests per client IP per minute. */
  intentPerIpPerMinute: number;
}

function positiveInt(name: string, raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer, got "${raw}"`);
  }
  return value;
}

function parseTrustProxy(raw: string | undefined): boolean | number {
  if (raw === undefined || raw === "" || raw === "false") return false;
  if (raw === "true") return true;
  const hops = Number(raw);
  if (Number.isInteger(hops) && hops > 0) return hops;
  throw new Error(`TRUST_PROXY must be "true", "false" or a hop count, got "${raw}"`);
}

const here = dirname(fileURLToPath(import.meta.url));

/**
 * Builds the runtime configuration from the environment and the committed
 * deployments file. No database, no state: everything is env + chain.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // CHAIN_NAME, not CHAIN: foundry binaries auto-load .env and bind CHAIN to their
  // --chain flag, so the project-wide variable must not collide with it.
  const chain = env.CHAIN_NAME ?? "local";
  if (chain !== "local" && chain !== "sepolia") {
    throw new Error(`Unsupported CHAIN_NAME "${chain}" — expected "local" or "sepolia"`);
  }

  // RPC_URL always wins; otherwise local falls back to the Anvil default and sepolia
  // requires an explicit SEPOLIA_RPC_URL.
  const rpcUrl =
    env.RPC_URL ?? (chain === "sepolia" ? env.SEPOLIA_RPC_URL : "http://127.0.0.1:8545");
  if (!rpcUrl) {
    throw new Error("SEPOLIA_RPC_URL (or RPC_URL) is required when CHAIN=sepolia");
  }

  // The relayer holds exactly one private key — its own, gas-only EOA. No mnemonic:
  // it must never be able to derive (and thus impersonate) the clients' keys.
  const relayerPk = env.RELAYER_PK;
  if (!relayerPk || !/^0x[0-9a-fA-F]{64}$/.test(relayerPk)) {
    throw new Error("RELAYER_PK is required (0x-prefixed 32-byte hex private key)");
  }

  const deploymentsDir = env.DEPLOYMENTS_DIR ?? resolve(here, "..", "..", "deployments");
  const deploymentsFile = resolve(deploymentsDir, `${chain}.json`);
  let deployments: Deployments;
  try {
    deployments = deploymentsSchema.parse(JSON.parse(readFileSync(deploymentsFile, "utf8")));
  } catch (cause) {
    throw new Error(`Cannot load deployments file ${deploymentsFile} — run the deploy script first`, { cause });
  }

  // On by default for the public Sepolia demo, off for local dev (testing Join with several
  // wallets from one machine must not hit the per-IP cap). RATE_LIMITS=on|off overrides.
  const rateLimitsMode = env.RATE_LIMITS ?? (chain === "sepolia" ? "on" : "off");
  if (rateLimitsMode !== "on" && rateLimitsMode !== "off") {
    throw new Error(`RATE_LIMITS must be "on" or "off", got "${rateLimitsMode}"`);
  }
  const rateLimits: RateLimits | null =
    rateLimitsMode === "on"
      ? {
          faucetPerIpPerDay: positiveInt("FAUCET_RATE_LIMIT_PER_IP", env.FAUCET_RATE_LIMIT_PER_IP, 3),
          faucetPerDay: positiveInt("FAUCET_DAILY_CAP", env.FAUCET_DAILY_CAP, 200),
          intentPerIpPerMinute: positiveInt("INTENT_RATE_LIMIT_PER_MIN", env.INTENT_RATE_LIMIT_PER_MIN, 30),
        }
      : null;

  return {
    chain,
    rpcUrl,
    relayerPk: relayerPk as Hex,
    port: Number(env.RELAYER_PORT ?? 3001),
    minRelayerBalance: parseEther(env.MIN_RELAYER_BALANCE ?? "0.02"),
    fundCheckIntervalMs: Number(env.FUND_CHECK_INTERVAL_MS ?? 60_000),
    // Whole test euros per onboard (default 100k), capped on-chain by MAX_FAUCET_CREDIT.
    faucetAmount: parseUnits(env.FAUCET_AMOUNT ?? "100000", 6),
    rateLimits,
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    deployments,
  };
}
