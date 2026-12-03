import { useServiceWake } from "../hooks/useServiceWake";
import type { ServiceState } from "../lib/services";
import { Spinner } from "./ui";

const LABEL: Record<ServiceState, string> = {
  waking: "waking up…",
  syncing: "catching up with the chain…",
  ready: "ready",
};

/**
 * Explains the wait while the free-hosted relayer and indexer wake up. Once both answer and the
 * indexer is only catching up, a quieter note replaces the banner: the app is usable, only the
 * latest transactions are not in the history yet.
 */
export function WakeBanner() {
  const { status, phase } = useServiceWake();
  if (phase === "hidden") return null;

  if (phase === "syncing") {
    return (
      <div className="wake-banner wake-banner-quiet" role="status" aria-live="polite">
        <p>
          <strong>History is catching up with the chain.</strong> Recent transactions can take a few minutes to
          appear in it; balances are already up to date.
        </p>
      </div>
    );
  }

  const slow = phase === "slow";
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
