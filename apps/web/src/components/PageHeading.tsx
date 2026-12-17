import { useEffect, useRef, type ReactNode } from "react";

/** A page's h1. Focus lands on it when the page appears, so a screen reader announces where the Person went. */
export function PageHeading({ children, className = "", grow = false }: { children: ReactNode; className?: string; grow?: boolean }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => ref.current?.focus({ preventScroll: true }), []);
  return <h1 ref={ref} tabIndex={-1} className={`${className}${grow ? " grow" : ""}`.trim()}>{children}</h1>;
}
