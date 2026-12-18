import type { ReactNode } from "react";

/** One set of line drawings for the tabs, all on the same grid and stroke, in the tab's own colour. */
const icon = (paths: ReactNode) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" focusable="false">{paths}</svg>
);

export const HomeIcon = () => icon(<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-4v6H4a1 1 0 0 1-1-1Z" />);
export const ActivityIcon = () => icon(<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" />);
export const SchedulesIcon = () => icon(<><path d="M20 12a8 8 0 1 1-2.34-5.66" /><path d="M20 4v5h-5" /></>);
export const AddIcon = () => icon(<path d="M12 5v14M5 12h14" />);
export const SettingsIcon = () =>
  icon(
    <>
      <path d="M10.14 5.05 10.51 2.62h2.98l.37 2.43A7.2 7.2 0 0 1 15.6 5.76l1.98-1.45 2.11 2.11-1.45 1.98a7.2 7.2 0 0 1 .71 1.74l2.43.37v2.98l-2.43.37a7.2 7.2 0 0 1-.71 1.74l1.45 1.98-2.11 2.11-1.98-1.45a7.2 7.2 0 0 1-1.74.71l-.37 2.43h-2.98l-.37-2.43a7.2 7.2 0 0 1-1.74-.71l-1.98 1.45-2.11-2.11 1.45-1.98a7.2 7.2 0 0 1-.71-1.74l-2.43-.37v-2.98l2.43-.37a7.2 7.2 0 0 1 .71-1.74L4.31 6.42l2.11-2.11 1.98 1.45a7.2 7.2 0 0 1 1.74-.71Z" />
      <circle cx="12" cy="12" r="3" />
    </>,
  );
