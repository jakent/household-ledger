import { createMemoryHistory } from "@tanstack/react-router";
import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "../src/app";
import { FakeLedger } from "./fakeApi";

/** Renders the whole app at `path` against a fake server; the seam every screen test goes through. */
export function renderApp(path = "/", ledger = new FakeLedger()) {
  ledger.install();
  const history = createMemoryHistory({ initialEntries: [path] });
  const view = render(<App history={history} />);
  return { ledger, history, user: userEvent.setup(), ...view };
}
