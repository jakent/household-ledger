import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "../api/client";
import { forgetSession } from "../query-client";

type RegistrationOptions = Parameters<typeof startRegistration>[0]["optionsJSON"];
type AuthenticationOptions = Parameters<typeof startAuthentication>[0]["optionsJSON"];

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

/** Everything a signed-out visitor can do: set up the first Person, sign in, join by Invite, recover by link. */
export function SignedOut() {
  const qc = useQueryClient();
  const [link] = useState(takeLinkToken);
  // Whatever the last Person read stays out of reach of whoever signs in next.
  useEffect(() => forgetSession(qc), [qc]);
  const [error, setError] = useState("");
  const [form, setForm] = useState({ setupToken: "", displayName: "", partyId: "" });
  const [passkeyName, setPasskeyName] = useState("This device");
  // The Party names go only to whoever holds the token, and only once they press Continue.
  const [sentToken, setSentToken] = useState("");
  const status = useQuery({ queryKey: ["auth-status", sentToken], queryFn: () => api.auth.status(sentToken) });
  const needsSetup = status.data?.needsSetup ? status.data : null;

  const run = (fn: () => Promise<void>) => fn().then(() => qc.invalidateQueries(), (e: Error) => setError(e.message));

  const register = () =>
    run(async () => {
      const partyId = form.partyId || needsSetup?.parties?.[0]?.id || "";
      const optionsJSON = (await api.auth.registerOptions({ intent: "setup", ...form, partyId })) as RegistrationOptions;
      await api.auth.registerVerify({ name: "This device", response: await startRegistration({ optionsJSON }) });
    });
  const acceptLink = () =>
    run(async () => {
      const optionsJSON = (await api.auth.registerOptions({ intent: link!.kind, token: link!.token })) as RegistrationOptions;
      await api.auth.registerVerify({ name: passkeyName, response: await startRegistration({ optionsJSON }) });
      history.replaceState(null, "", "/");
    });
  const signIn = () =>
    run(async () => {
      const optionsJSON = (await api.auth.loginOptions()) as AuthenticationOptions;
      await api.auth.loginVerify(await startAuthentication({ optionsJSON }));
    });

  return (
    <main className="pad signed-out">
      <h1>Household Ledger</h1>
      {link ? (
        <form onSubmit={(e) => (e.preventDefault(), acceptLink())}>
          <h2>{link.kind === "invite" ? "Join the Household" : "Get back in"}</h2>
          <label className="field">Name this passkey <input value={passkeyName} onChange={(e) => setPasskeyName(e.target.value)} /></label>
          <button className="btn" type="submit">{link.kind === "invite" ? "Join" : "Recover"}</button>
        </form>
      ) : (
        <>
          <p>Not signed in</p>
          <button className="btn" onClick={signIn}>Sign in</button>
          {needsSetup && (
            <form onSubmit={(e) => (e.preventDefault(), register())}>
              <h2>First time</h2>
              <label className="field">Setup token <input value={form.setupToken} onChange={(e) => setForm({ ...form, setupToken: e.target.value })} /></label>
              {!needsSetup.parties && <button className="btn ghost" type="button" onClick={() => setSentToken(form.setupToken)}>Continue</button>}
              {needsSetup.parties && (
                <>
                  <label className="field">Your name <input value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} /></label>
                  <label className="field">Party{" "}
                    <select value={form.partyId} onChange={(e) => setForm({ ...form, partyId: e.target.value })}>
                      {needsSetup.parties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                  </label>
                  <button className="btn" type="submit">Register</button>
                </>
              )}
            </form>
          )}
        </>
      )}
      {error && <p role="alert" className="error">{error}</p>}
    </main>
  );
}
