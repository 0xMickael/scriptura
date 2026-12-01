import Fastify, { type FastifyInstance } from "fastify";
import { describe, expect, it } from "vitest";
import type { ChainContext } from "../src/chain.js";
import type { Config, RateLimits } from "../src/config.js";
import { FaucetBudget } from "../src/faucetBudget.js";
import { IdempotencyCache } from "../src/idempotency.js";
import { registerRoutes } from "../src/routes.js";

const addr = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as `0x${string}`;
const TX_HASH = `0x${"ab".repeat(32)}` as const;
const VISITOR = "0x000000000000000000000000000000000000bEEF";

/** Minimal config: only what registerRoutes reads. No RPC is ever contacted. */
function testConfig(rateLimits: RateLimits | null): Config {
  return {
    chain: "local",
    rpcUrl: "http://unused",
    relayerPk: `0x${"11".repeat(32)}`,
    port: 0,
    minRelayerBalance: 0n,
    fundCheckIntervalMs: 60_000,
    faucetAmount: 100_000_000_000n,
    rateLimits,
    trustProxy: false,
    deployments: {
      chainId: 31337,
      startBlock: 0,
      settlementEngine: addr(1),
      stableCo: addr(2),
      seur: addr(3),
      bankA: addr(4),
      bankB: addr(5),
      depA: addr(6),
      depB: addr(7),
      relayer: addr(8),
    },
  };
}

/** Chain stub: every onboard simulation succeeds and every submission returns a tx hash. */
const chainStub = {
  account: { address: addr(8) },
  publicClient: { simulateContract: async () => ({ request: {} }) },
  walletClient: { writeContract: async () => TX_HASH },
} as unknown as ChainContext;

async function buildApp(rateLimits: RateLimits | null, trustProxy = false): Promise<FastifyInstance> {
  const app = Fastify({ trustProxy });
  await registerRoutes(app, { cfg: testConfig(rateLimits), chain: chainStub, cache: new IdempotencyCache() });
  await app.ready();
  return app;
}

const LIMITS: RateLimits = { faucetPerIpPerDay: 3, faucetPerDay: 2, intentPerIpPerMinute: 2 };

describe("FaucetBudget", () => {
  const day1 = new Date("2026-12-01T10:00:00Z");
  const day2 = new Date("2026-12-02T00:00:01Z");

  it("allows up to the cap, then refuses", () => {
    const budget = new FaucetBudget(2);
    expect(budget.tryConsume(day1)).toBe(true);
    expect(budget.tryConsume(day1)).toBe(true);
    expect(budget.tryConsume(day1)).toBe(false);
    expect(budget.remaining(day1)).toBe(0);
  });

  it("resets on the next UTC day", () => {
    const budget = new FaucetBudget(1);
    expect(budget.tryConsume(day1)).toBe(true);
    expect(budget.tryConsume(day1)).toBe(false);
    expect(budget.tryConsume(day2)).toBe(true);
  });

  it("gives a reservation back when the submission failed", () => {
    const budget = new FaucetBudget(1);
    expect(budget.tryConsume(day1)).toBe(true);
    budget.release(day1);
    expect(budget.tryConsume(day1)).toBe(true);
  });
});

describe("rate limits", () => {
  it("caps /faucet per IP, malformed requests included", async () => {
    const app = await buildApp(LIMITS);
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) {
      const res = await app.inject({ method: "POST", url: "/faucet", payload: { bank: "A" } });
      statuses.push(res.statusCode);
    }
    expect(statuses).toEqual([400, 400, 400, 429]);
    const last = await app.inject({ method: "POST", url: "/faucet", payload: { bank: "A" } });
    expect(last.json()).toMatchObject({ error: "rate_limited" });
    await app.close();
  });

  it("enforces the global daily onboarding cap across IPs", async () => {
    const app = await buildApp(LIMITS);
    const onboard = (ip: string) =>
      app.inject({ method: "POST", url: "/faucet", remoteAddress: ip, payload: { address: VISITOR, bank: "A" } });
    expect((await onboard("10.0.0.1")).statusCode).toBe(200);
    expect((await onboard("10.0.0.2")).statusCode).toBe(200);
    const third = await onboard("10.0.0.3");
    expect(third.statusCode).toBe(429);
    expect(third.json()).toEqual({ error: "faucet_daily_cap" });
    await app.close();
  });

  it("caps /intent per IP", async () => {
    const app = await buildApp(LIMITS);
    const statuses: number[] = [];
    for (let i = 0; i < 3; i++) {
      const res = await app.inject({ method: "POST", url: "/intent", payload: {} });
      statuses.push(res.statusCode);
    }
    expect(statuses).toEqual([400, 400, 429]);
    await app.close();
  });

  it("keys on the forwarded client IP when behind a trusted proxy", async () => {
    const app = await buildApp(LIMITS, true);
    const fromClient = (ip: string) =>
      app.inject({ method: "POST", url: "/intent", payload: {}, headers: { "x-forwarded-for": ip } });
    await fromClient("203.0.113.1");
    await fromClient("203.0.113.1");
    expect((await fromClient("203.0.113.1")).statusCode).toBe(429);
    // Same proxy socket, different end client: its own bucket.
    expect((await fromClient("203.0.113.2")).statusCode).toBe(400);
    await app.close();
  });

  it("applies no limit when disabled (local default)", async () => {
    const app = await buildApp(null);
    for (let i = 0; i < 10; i++) {
      const res = await app.inject({ method: "POST", url: "/faucet", payload: { address: VISITOR, bank: "B" } });
      expect(res.statusCode).toBe(200);
    }
    await app.close();
  });
});
