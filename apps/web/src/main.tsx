import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

/**
 * A minimal sign-in page: just enough to register with the setup token and sign
 * in with a passkey. The real UI is built to docs/spec/ui.md in M4.
 */
type Status = { needsSetup: false } | { needsSetup: true; parties?: { id: string; name: string }[] };
type Me = { person: { displayName: string } };

async function api<T>(path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(path, body === undefined ? { headers } : { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { message?: string }).message ?? `Request failed (${res.status})`);
  return res.json() as Promise<T>;
}

/**
 * `/join` and `/recover` links carry their token in the URL fragment, which
 * browsers never send to a server, proxy or log. Read it once and take it out
 * of the address bar and history.
 */
function takeLinkToken(): { kind: "invite" | "recovery"; token: string } | null {
  const kind = location.pathname === "/join" ? "invite" : location.pathname === "/recover" ? "recovery" : null;
  const token = new URLSearchParams(location.hash.slice(1)).get("token");
  if (!kind || !token) return null;
  history.replaceState(null, "", location.pathname);
  return { kind, token };
}

function App() {
  const [link] = useState(takeLinkToken);
  const [me, setMe] = useState<Me | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [form, setForm] = useState({ setupToken: "", displayName: "", partyId: "" });
  const [passkeyName, setPasskeyName] = useState("This device");

  const load = async () => {
    setMe(await api<Me>("/api/me").catch(() => null));
    setStatus(await api<Status>("/api/auth/status", undefined, form.setupToken ? { "x-setup-token": form.setupToken } : {}));
  };
  useEffect(() => void load(), []);
  const run = (fn: () => Promise<void>) => fn().then(load).then(() => setError(""), (e: Error) => setError(e.message));

  const register = () =>
    run(async () => {
      const partyId = form.partyId || (status?.needsSetup ? status.parties?.[0]?.id : "") || "";
      const optionsJSON = await api<Parameters<typeof startRegistration>[0]["optionsJSON"]>("/api/auth/register/options", { intent: "setup", ...form, partyId });
      const response = await startRegistration({ optionsJSON });
      await api("/api/auth/register/verify", { name: "This device", response });
    });
  const acceptLink = () =>
    run(async () => {
      const optionsJSON = await api<Parameters<typeof startRegistration>[0]["optionsJSON"]>("/api/auth/register/options", { intent: link!.kind, token: link!.token });
      const response = await startRegistration({ optionsJSON });
      await api("/api/auth/register/verify", { name: passkeyName, response });
      history.replaceState(null, "", "/");
      location.reload();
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
      ) : link ? (
        <form onSubmit={(e) => (e.preventDefault(), acceptLink())}>
          <h2>{link.kind === "invite" ? "Join the Household" : "Recover your account"}</h2>
          <label>Name this passkey <input value={passkeyName} onChange={(e) => setPasskeyName(e.target.value)} /></label>
          <button type="submit">{link.kind === "invite" ? "Join" : "Recover"}</button>
        </form>
      ) : (
        <>
          <p>Not signed in</p>
          <button onClick={signIn}>Sign in</button>
          {status?.needsSetup && (
            <form onSubmit={(e) => (e.preventDefault(), register())}>
              <h2>First time</h2>
              <label>Setup token <input value={form.setupToken} onChange={(e) => setForm({ ...form, setupToken: e.target.value })} /></label>
              {!status.parties && <button type="button" onClick={() => run(async () => void 0)}>Continue</button>}
              {status.parties && <>
              <label>Your name <input value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} /></label>
              <label>Party{" "}
                <select value={form.partyId} onChange={(e) => setForm({ ...form, partyId: e.target.value })}>
                  {status.parties?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>
              <button type="submit">Register</button>
              </>}
            </form>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
