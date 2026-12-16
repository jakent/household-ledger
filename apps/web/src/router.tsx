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
  route("/entries/$entryId", EntryDetail),
  route("/entries/$entryId/edit", EditEntry),
  route("/schedules", Schedules),
  route("/settings", Settings),
]);

export function makeRouter(history?: RouterHistory) {
  return createRouter({ routeTree: tree, ...(history ? { history } : {}) });
}

declare module "@tanstack/react-router" {
  interface Register { router: ReturnType<typeof makeRouter> }
}
