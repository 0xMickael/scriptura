import { PONDER_URL, RELAYER_URL } from "./env";

/**
 * Liveness of the two off-chain services. On free hosting they sleep after ~15 min without
 * traffic and need up to a minute to wake up; the on-chain dashboards never depend on them.
 * - "waking": no answer yet (asleep, spinning up, or down).
 * - "syncing": the indexer answers but is still catching up with the chain (GET /ready → 503).
 * - "ready": relayer GET /health → 200, indexer GET /ready → 200.
 */
export type ServiceState = "waking" | "syncing" | "ready";

export interface ServicesStatus {
  relayer: ServiceState;
  indexer: ServiceState;
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

const defaultFetch: Fetch = (input, init) => fetch(input, init);

/** A sleeping free instance holds the first request while it spins up (up to ~1 min). */
export const PROBE_TIMEOUT_MS = 75_000;

async function statusOf(fetchFn: Fetch, url: string, timeoutMs: number): Promise<number | undefined> {
  try {
    const res = await fetchFn(url, { signal: AbortSignal.timeout(timeoutMs), cache: "no-store" });
    return res.status;
  } catch {
    return undefined;
  }
}

export async function probeRelayer(fetchFn: Fetch = defaultFetch, timeoutMs = PROBE_TIMEOUT_MS): Promise<ServiceState> {
  return (await statusOf(fetchFn, `${RELAYER_URL}/health`, timeoutMs)) === 200 ? "ready" : "waking";
}

export async function probeIndexer(fetchFn: Fetch = defaultFetch, timeoutMs = PROBE_TIMEOUT_MS): Promise<ServiceState> {
  const status = await statusOf(fetchFn, `${PONDER_URL}/ready`, timeoutMs);
  if (status === 200) return "ready";
  if (status === 503) return "syncing";
  return "waking";
}

export function allReady(status: ServicesStatus): boolean {
  return status.relayer === "ready" && status.indexer === "ready";
}
