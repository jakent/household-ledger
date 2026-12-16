import { useEffect } from "react";
import { usePreferences } from "../api/hooks";

/** Text size steps: each scales the device's own text size (the browser's default) by this factor. */
export const TEXT_SIZES = [
  { step: 0, label: "Default", scale: 1 },
  { step: 1, label: "Large", scale: 1.25 },
  { step: 2, label: "Larger", scale: 1.5 },
  { step: 3, label: "Largest", scale: 2 },
] as const;

/** Applies the Person's saved Display settings to the page as data attributes the stylesheet reads. */
export function useApplyDisplay() {
  const prefs = usePreferences().data;
  useEffect(() => {
    const el = document.documentElement;
    el.dataset.textSize = String(prefs?.textSize ?? 0);
    el.dataset.bold = String(prefs?.bold ?? false);
    el.dataset.contrast = String(prefs?.highContrast ?? false);
  }, [prefs?.textSize, prefs?.bold, prefs?.highContrast]);
}
