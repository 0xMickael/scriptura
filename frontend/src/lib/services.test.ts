import { describe, expect, it } from "vitest";
import { allReady, probeIndexer, probeRelayer, wakePhase } from "./services";

let calls: string[] = [];
const answering = (status: number) => async (url: string) => {
  calls.push(url);
  return new Response(null, { status });
};
const unreachable = async (url: string): Promise<Response> => {
  calls.push(url);
  throw new TypeError("Failed to fetch");
};

describe("probeRelayer", () => {
  it("is ready once /health answers 200", async () => {
    calls = [];
    expect(await probeRelayer(answering(200))).toBe("ready");
    expect(calls).toEqual(["http://localhost:3001/health"]);
  });

  it("is still waking on an error status or no answer", async () => {
    expect(await probeRelayer(answering(502))).toBe("waking");
    expect(await probeRelayer(unreachable)).toBe("waking");
  });
});

describe("probeIndexer", () => {
  it("is ready once /ready answers 200", async () => {
    calls = [];
    expect(await probeIndexer(answering(200))).toBe("ready");
    expect(calls).toEqual(["http://localhost:42069/ready"]);
  });

  it("is syncing while /ready answers 503 (reachable, catching up)", async () => {
    expect(await probeIndexer(answering(503))).toBe("syncing");
  });

  it("is still waking on any other status or no answer", async () => {
    expect(await probeIndexer(answering(502))).toBe("waking");
    expect(await probeIndexer(unreachable)).toBe("waking");
  });

  it("gives up on a probe that outlives its timeout", async () => {
    const hanging = (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      });
    expect(await probeIndexer(hanging, 20)).toBe("waking");
  });
});

describe("allReady", () => {
  it("needs both services ready", () => {
    expect(allReady({ relayer: "ready", indexer: "ready" })).toBe(true);
    expect(allReady({ relayer: "ready", indexer: "syncing" })).toBe(false);
    expect(allReady({ relayer: "waking", indexer: "ready" })).toBe(false);
  });
});

describe("wakePhase", () => {
  const ready = { relayer: "ready", indexer: "ready" } as const;

  it("stays hidden during the grace period, whatever the probes say", () => {
    expect(wakePhase({ relayer: "waking", indexer: "waking" }, false, false)).toBe("hidden");
  });

  it("shows the wake-up banner while a service does not answer", () => {
    expect(wakePhase({ relayer: "waking", indexer: "syncing" }, true, false)).toBe("waking");
    expect(wakePhase({ relayer: "ready", indexer: "waking" }, true, false)).toBe("waking");
  });

  it("says the services may be down only when one still does not answer after the delay", () => {
    expect(wakePhase({ relayer: "ready", indexer: "waking" }, true, true)).toBe("slow");
  });

  it("treats a long catch-up as syncing, not as an outage", () => {
    expect(wakePhase({ relayer: "ready", indexer: "syncing" }, true, false)).toBe("syncing");
    expect(wakePhase({ relayer: "ready", indexer: "syncing" }, true, true)).toBe("syncing");
  });

  it("hides once everything is ready", () => {
    expect(wakePhase(ready, true, true)).toBe("hidden");
  });
});
