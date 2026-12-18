import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

/** How far (after the pull's resistance) the spinner must come down to refresh, and the furthest it comes. */
const TRIGGER_PX = 72;
const MAX_PX = 110;
/** The spinner stays at least this long, so a quick refresh is still seen to happen. */
const MIN_SPIN_MS = 500;

/** Opened from the home screen, with no browser around it: the browser's own pull to refresh is not there. */
export const openedFromHomeScreen = () =>
  window.matchMedia?.("(display-mode: standalone)")?.matches === true || (navigator as { standalone?: boolean }).standalone === true;

type Phase = "idle" | "pulling" | "refreshing";

/**
 * Pull down from the top of a page to read everything on it again, with a spinner that follows the finger and
 * spins while it reads. Only in the app opened from the home screen; in a browser tab the browser reloads the page itself.
 */
export function PullToRefresh() {
  const qc = useQueryClient();
  const disc = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>("idle");

  useEffect(() => {
    if (!openedFromHomeScreen()) return;
    let startY: number | null = null;
    let pulled = 0;
    let busy = false;
    // Set through the CSSOM, which the Content-Security-Policy allows (an inline style attribute it would not).
    const place = (px: number) => {
      disc.current?.style.setProperty("--pull", `${px}px`);
      disc.current?.style.setProperty("--turn", `${px * 3}deg`);
    };
    const letGo = () => {
      startY = null;
      place(0);
      setPhase("idle");
    };

    const onStart = (e: TouchEvent) => {
      if (busy || window.scrollY > 0 || e.touches.length !== 1) return;
      startY = e.touches[0]!.clientY;
      pulled = 0;
    };
    const onMove = (e: TouchEvent) => {
      if (startY === null) return;
      if (window.scrollY > 0 || e.touches.length !== 1) return letGo();
      pulled = Math.min(MAX_PX, Math.max(0, (e.touches[0]!.clientY - startY) / 2));
      place(pulled);
      setPhase(pulled > 0 ? "pulling" : "idle");
    };
    const onEnd = () => {
      if (startY === null) return;
      if (pulled < TRIGGER_PX) return letGo();
      startY = null;
      busy = true;
      place(TRIGGER_PX);
      setPhase("refreshing");
      void Promise.all([qc.invalidateQueries(), new Promise((r) => setTimeout(r, MIN_SPIN_MS))]).finally(() => {
        busy = false;
        letGo();
      });
    };

    const passive = { passive: true };
    window.addEventListener("touchstart", onStart, passive);
    window.addEventListener("touchmove", onMove, passive);
    window.addEventListener("touchend", onEnd, passive);
    window.addEventListener("touchcancel", letGo, passive);
    return () => {
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onEnd);
      window.removeEventListener("touchcancel", letGo);
    };
  }, [qc]);

  return (
    <>
      <div ref={disc} className={`ptr ${phase}`} aria-hidden="true">
        <span className="ptr-spinner" />
      </div>
      {phase === "refreshing" && <span role="status" aria-label="Refreshing" className="sr-only">Refreshing</span>}
    </>
  );
}
