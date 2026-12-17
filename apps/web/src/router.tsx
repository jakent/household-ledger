import { Navigate, Outlet, createRootRoute, createRoute, createRouter, type RouterHistory } from "@tanstack/react-router";
import { Layout } from "./components/Layout";
import { Activity } from "./routes/Activity";
import { Add } from "./routes/Add";
import { EditEntry } from "./routes/EditEntry";
import { EntryDetail } from "./routes/EntryDetail";
import { Home } from "./routes/Home";
import { isFilterKey } from "./lib/activity-filters";
import { Settings } from "./routes/Settings";
import { Schedules } from "./routes/Schedules";
import { EditSchedule, NewSchedule } from "./routes/ScheduleForms";
import { ScheduleDetailPage } from "./routes/ScheduleDetail";
import { SignedOut } from "./routes/SignedOut";
import { useMe, isUnauthenticated } from "./api/hooks";

function Root() {
  const me = useMe();
  if (me.isPending) return <p className="pad mute" role="status">Loading…</p>;
  if (me.isError && isUnauthenticated(me.error)) return <SignedOut />;
  if (me.isError) return <p className="pad error" role="alert">{me.error.message}</p>;
  return <Layout><Outlet /></Layout>;
}

const root = createRootRoute({ component: Root, notFoundComponent: () => <Navigate to="/" replace /> });
const route = <P extends string>(path: P, component: () => React.ReactNode) => createRoute({ getParentRoute: () => root, path, component });
// A page about one Entry starts clean for each Entry: nothing typed, armed or shown for the last one carries over.
const entryRoute = <P extends string>(path: P, component: () => React.ReactNode) =>
  createRoute({ getParentRoute: () => root, path, component, remountDeps: ({ params }) => params });

const activity = createRoute({
  getParentRoute: () => root, path: "/activity", component: Activity,
  validateSearch: (s: Record<string, unknown>) => ({
    ...(typeof s.q === "string" && s.q ? { q: s.q } : {}),
    ...(isFilterKey(s.filter) && s.filter !== "all" ? { filter: s.filter } : {}),
  }),
});
const add = createRoute({
  getParentRoute: () => root, path: "/add", component: Add,
  validateSearch: (s: Record<string, unknown>): { kind?: "expense" | "settlement" } => (s.kind === "settlement" || s.kind === "expense" ? { kind: s.kind } : {}),
});

const tree = root.addChildren([
  route("/", Home),
  activity,
  add,
  entryRoute("/entries/$entryId", EntryDetail),
  entryRoute("/entries/$entryId/edit", EditEntry),
  route("/schedules", Schedules),
  route("/schedules/new", NewSchedule),
  entryRoute("/schedules/$scheduleId", ScheduleDetailPage),
  entryRoute("/schedules/$scheduleId/edit", EditSchedule),
  route("/settings", Settings),
]);

export function makeRouter(history?: RouterHistory) {
  return createRouter({ routeTree: tree, ...(history ? { history } : {}) });
}

declare module "@tanstack/react-router" {
  interface Register { router: ReturnType<typeof makeRouter> }
}

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** A first Note an Expense was added with that the server refused: the Expense page shows it, ready to send again. */
    failedNote?: { body: string; message: string };
  }
}
