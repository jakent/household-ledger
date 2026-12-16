import { Link } from "@tanstack/react-router";
import type { BalanceLine } from "../lib/balance-lines";

/** The dark header: what is owed, and the way to record a Settlement. */
export function BalanceHeader({ lines }: { lines: BalanceLine[] }) {
  return (
    <section className="hero" aria-label="Balance">
      {lines.length === 0 ? (
        <p className="hero-amount">All square</p>
      ) : (
        lines.map((l) => (
          <div key={l.otherPartyId} className="hero-line">
            <p className="hero-text">{l.text}</p>
            <p className="hero-amount">{l.amount}</p>
          </div>
        ))
      )}
      <Link to="/add" search={{ kind: "settlement" }} className="btn light">Record Settlement</Link>
    </section>
  );
}
