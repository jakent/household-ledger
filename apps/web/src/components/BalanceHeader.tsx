import { Link } from "@tanstack/react-router";
import type { BalanceLine } from "../lib/balance-lines";

export type BalanceState = { kind: "loading" } | { kind: "error"; message: string; retry: () => void } | { kind: "ready"; lines: BalanceLine[] };

/** The dark header: who it is between, what is owed, and the way to record a Settlement. */
export function BalanceHeader({ state, between }: { state: BalanceState; between: string }) {
  return (
    <section className="hero" aria-label="Balance">
      <p className="hero-between">{between}</p>
      {state.kind === "loading" && <p className="hero-text" role="status">Loading the Balance…</p>}
      {state.kind === "error" && (
        <div role="alert">
          <p className="hero-text">{state.message}</p>
          <button type="button" className="btn light" onClick={state.retry}>Retry</button>
        </div>
      )}
      {state.kind === "ready" && (state.lines.length === 0 ? (
        <p className="hero-amount">All square</p>
      ) : (
        state.lines.map((l) => (
          <div key={l.otherPartyId} className="hero-line">
            <p className="hero-text">{l.text}</p>
            <p className="hero-amount">{l.amount}</p>
          </div>
        ))
      ))}
      <Link to="/add" search={{ kind: "settlement" }} className="btn light">Record Settlement</Link>
    </section>
  );
}
