import { useEffect, useRef } from "react";

/** Calls `onReach` whenever it scrolls into view and `active`: the infinite scroll's trigger. */
export function EndOfList({ active, onReach }: { active: boolean; onReach: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const reach = useRef(onReach);
  reach.current = onReach;
  useEffect(() => {
    const el = ref.current;
    if (!active || !el) return;
    const io = new IntersectionObserver((hits) => hits.some((h) => h.isIntersecting) && reach.current(), { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
  }, [active]);
  return <div ref={ref} className="end" aria-hidden="true" />;
}
