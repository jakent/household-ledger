import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

/**
 * A minimal sign-in page: just enough to register with the setup token and sign
 * in with a passkey. The real UI is built to docs/spec/ui.md in M4.
 */
type Status = { needsSetup: false } | { needsSetup: true; parties: { id: string; name: string }[] };
type Me = { person: { displayName: string } };

async function api<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { message?: string }).message ?? `Request failed (${res.status})`);
  return res.json() as Promise<T>;
}

function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [form, setForm] = useState({ setupToken: "", displayName: "", partyId: "" });

  const load = async () => {
    setMe(await api<Me>("/api/me").catch(() => null));
    setStatus(await api<Status>("/api/auth/status"));
  };
  useEffect(() => void load(), []);
  const run = (fn: () => Promise<void>) => fn().then(load).then(() => setError(""), (e: Error) => setError(e.message));

  const register = () =>
    run(async () => {
      const partyId = form.partyId || (status?.needsSetup ? status.parties[0]?.id : "") || "";
      const optionsJSON = await api<Parameters<typeof startRegistration>[0]["optionsJSON"]>("/api/auth/register/options", { intent: "setup", ...form, partyId });
      const response = await startRegistration({ optionsJSON });
      await api("/api/auth/register/verify", { name: "This device", response });
    });
  const signIn = () =>
    run(async () => {
      const optionsJSON = await api<Parameters<typeof startAuthentication>[0]["optionsJSON"]>("/api/auth/login/options", {});
      await api("/api/auth/login/verify", { response: await startAuthentication({ optionsJSON }) });
    });
  const signOut = () => run(() => api("/api/auth/logout", {}).then(() => undefined));

  return (
    <main>
      <h1>Household Ledger</h1>
      {me ? (
        <>
          <p>Signed in as {me.person.displayName}</p>
          <button onClick={signOut}>Sign out</button>
        </>
      ) : (
        <>
          <p>Not signed in</p>
          <button onClick={signIn}>Sign in</button>
          {status?.needsSetup && (
            <form onSubmit={(e) => (e.preventDefault(), register())}>
              <h2>First time</h2>
              <label>Setup token <input value={form.setupToken} onChange={(e) => setForm({ ...form, setupToken: e.target.value })} /></label>
              <label>Your name <input value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} /></label>
              <label>Party{" "}
                <select value={form.partyId} onChange={(e) => setForm({ ...form, partyId: e.target.value })}>
                  {status.parties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>
              <button type="submit">Register</button>
            </form>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
