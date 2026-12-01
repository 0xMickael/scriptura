import { useServiceWake } from "../hooks/useServiceWake";
import type { ServiceState } from "../lib/services";
import { Spinner } from "./ui";

const LABEL: Record<ServiceState, string> = {
  waking: "waking up…",
  syncing: "catching up with the chain…",
  ready: "ready",
};

/** Explains the wait while the free-hosted relayer and indexer wake up; hidden once both are up. */
export function WakeBanner() {
  const { status, visible, slow } = useServiceWake();
  if (!visible) return null;

  return (
    <div className={`wake-banner${slow ? " wake-banner-slow" : ""}`} role="status" aria-live="polite">
      {!slow && <Spinner />}
      <div>
        {slow ? (
          <p>
            <strong>The demo services are not responding yet.</strong> On-chain dashboards keep working; joining,
            payments and history need them — please try again in a few minutes.
          </p>
        ) : (
          <p>
            <strong>Starting the demo services — about a minute.</strong> They run on free hosting that sleeps when
            idle. On-chain dashboards already work; joining, payments and history unlock as soon as they are up.
          </p>
        )}
        <p className="wake-banner-detail">
          Relayer: {LABEL[status.relayer]} · Indexer: {LABEL[status.indexer]}
        </p>
      </div>
    </div>
  );
}
