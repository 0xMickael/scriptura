import { useEffect, useState } from "react";
import {
  probeIndexer,
  probeRelayer,
  wakePhase,
  type ServiceState,
  type ServicesStatus,
  type WakePhase,
} from "../lib/services";

const RETRY_MS = 3_000;
/** Local services answer at once: no banner flash unless something is still down after this. */
const GRACE_MS = 1_500;
/** Past this, a sleeping instance should have woken up: say the services may be down. A catch-up
 *  can legitimately take longer, so the delay only applies to a service that does not answer. */
const SLOW_MS = 120_000;

/**
 * Probes the relayer and the indexer from page load until both are ready. On free hosting these
 * probes are also what wakes the services up, so they start while the visitor reads the page and
 * connects a wallet. Each service is polled on its own loop (a sleeping one holds its request
 * for up to a minute, which must not delay the other), and polling stops once it is ready: later
 * outages surface through the relayer calls and the indexer queries themselves.
 */
export function useServiceWake(): { status: ServicesStatus; phase: WakePhase } {
  const [status, setStatus] = useState<ServicesStatus>({ relayer: "waking", indexer: "waking" });
  const [graceOver, setGraceOver] = useState(false);
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const later = (fn: () => void, ms: number) => timers.add(setTimeout(fn, ms));

    const poll = (key: keyof ServicesStatus, probe: () => Promise<ServiceState>) => {
      const run = async () => {
        const state = await probe();
        if (cancelled) return;
        setStatus((s) => (s[key] === state ? s : { ...s, [key]: state }));
        if (state !== "ready") later(run, RETRY_MS);
      };
      void run();
    };

    poll("relayer", () => probeRelayer());
    poll("indexer", () => probeIndexer());
    later(() => setGraceOver(true), GRACE_MS);
    later(() => setSlow(true), SLOW_MS);

    return () => {
      cancelled = true;
      timers.forEach(clearTimeout);
    };
  }, []);

  return { status, phase: wakePhase(status, graceOver, slow) };
}
