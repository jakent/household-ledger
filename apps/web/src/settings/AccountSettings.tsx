import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { api, type Passkey } from "../api/client";
import { endSession } from "../query-client";
import { useAgentTokens, useDevices, useInvites, usePasskeys, useRecoveryLinks } from "../api/account";
import { useHousehold, useMe } from "../api/hooks";
import { when } from "../lib/format";

const addedVia = (p: Passkey) =>
  p.addedVia?.kind === "recovery" ? `Added ${p.addedVia.by ? `by ${p.addedVia.by.displayName} ` : ""}via recovery` : p.addedVia?.kind === "operator_recovery" ? "Added via operator recovery" : null;

function Sub({ title, error, children }: { title: string; error?: string | undefined; children: ReactNode }) {
  return (
    <>
      <h3 className="sub-h">{title}</h3>
      {children}
      {error && <p role="alert" className="error">{error}</p>}
    </>
  );
}

/** A link or token that is shown once, with what to do with it. */
function ShownOnce({ label, value, onDone }: { label: string; value: string; onDone: () => void }) {
  return (
    <div className="card" role="status">
      <p><b>{label}</b></p>
      <p className="break mono">{value}</p>
      <p className="mute small">This is the only time it is shown. Copy it now.</p>
      <button type="button" className="btn" onClick={onDone}>Done</button>
    </div>
  );
}

export function AccountSettings() {
  const qc = useQueryClient();
  const me = useMe().data;
  const navigate = useNavigate();
  const [error, setError] = useState<string>();
  // Forget everything read or written for this Person before the next one signs in on this device.
  const signOut = () =>
    api.auth.logout().then(
      () => {
        navigate({ to: "/" });
        return endSession(qc);
      },
      (e: Error) => setError(e.message),
    );
  return (
    <section aria-labelledby="account-h" className="settings-section">
      <h2 id="account-h" className="section-h">Account</h2>
      <div className="set-row">
        <span className="grow">Signed in as {me?.person.displayName}</span>
        <button type="button" className="btn ghost" onClick={() => void signOut()}>Sign out of this device</button>
      </div>
      {error && <p role="alert" className="error">{error}</p>}
      <Devices />
      <Passkeys />
      <AgentTokens />
      <Invites />
      <RecoveryLinks />
    </section>
  );
}

function Devices() {
  const { devices, error, signOut } = useDevices();
  return (
    <Sub title="Signed-in devices" error={error}>
      <ul className="list plain">
        {devices.map((d) => (
          <li key={d.id} className="set-row stack">
            <b>{d.label}</b>
            <span className="mute small">{d.current ? "This device" : d.lastUsedAt ? `Last used ${when(d.lastUsedAt)}` : "Not used since sign-in"}</span>
            {!d.current && <button type="button" className="btn ghost" onClick={() => void signOut(d.id)}>Sign out</button>}
          </li>
        ))}
      </ul>
    </Sub>
  );
}

function Passkeys() {
  const { passkeys, error, rename, remove, add } = usePasskeys();
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [newName, setNewName] = useState("This device");
  return (
    <Sub title="Passkeys" error={error}>
      <ul className="list plain">
        {passkeys.map((p) => (
          <li key={p.id} className="set-row stack">
            {renaming?.id === p.id ? (
              <form className="form" onSubmit={(e) => (e.preventDefault(), rename(renaming.id, renaming.name.trim()).then((ok) => ok && setRenaming(null)))}>
                <label className="field">Passkey name<input value={renaming.name} onChange={(e) => setRenaming({ id: p.id, name: e.target.value })} /></label>
                <span className="actions"><button className="btn" type="submit" disabled={!renaming.name.trim()}>Save</button><button className="btn ghost" type="button" onClick={() => setRenaming(null)}>Cancel</button></span>
              </form>
            ) : (
              <>
                <b>{p.name}</b>
                <span className="mute small">{[p.current ? "This device" : null, addedVia(p), p.lastUsedAt ? `Last used ${when(p.lastUsedAt)}` : null].filter(Boolean).join(" · ")}</span>
                <span className="actions">
                  <button type="button" className="btn ghost" onClick={() => setRenaming({ id: p.id, name: p.name })}>Rename</button>
                  {passkeys.length > 1 && <button type="button" className="btn ghost" onClick={() => void remove(p.id)}>Remove</button>}
                </span>
              </>
            )}
          </li>
        ))}
      </ul>
      <form className="pad tight form" onSubmit={(e) => (e.preventDefault(), void add(newName.trim()))}>
        <label className="field">New passkey name<input value={newName} onChange={(e) => setNewName(e.target.value)} /></label>
        <button type="submit" className="btn ghost" disabled={!newName.trim()}>Add a passkey</button>
      </form>
    </Sub>
  );
}

function AgentTokens() {
  const { tokens, created, dismiss, error, create, revoke } = useAgentTokens();
  const [name, setName] = useState("");
  return (
    <Sub title="Connected agents" error={error}>
      {created && <ShownOnce label="Your new agent token" value={created} onDone={dismiss} />}
      <ul className="list plain">
        {tokens.map((t) => (
          <li key={t.id} className="set-row stack">
            <b>{t.name}</b>
            <span className="mute small">{t.revokedAt ? "Revoked" : t.lastUsedAt ? `Last used ${when(t.lastUsedAt)}` : "Never used"}</span>
            {!t.revokedAt && <button type="button" className="btn ghost" aria-label={`Revoke ${t.name}`} onClick={() => void revoke(t.id)}>Revoke</button>}
          </li>
        ))}
      </ul>
      <form className="pad tight form" onSubmit={(e) => (e.preventDefault(), create(name.trim()).then((ok) => ok && setName("")))}>
        <label className="field">Agent name<input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></label>
        <button type="submit" className="btn ghost" disabled={!name.trim()}>Create token</button>
      </form>
    </Sub>
  );
}

function Invites() {
  const household = useHousehold().data;
  const { invites, created, dismiss, error, create, cancel } = useInvites();
  const [name, setName] = useState("");
  const [party, setParty] = useState("");
  const partyId = party || household?.parties[0]?.id || "";
  return (
    <Sub title="Invites" error={error}>
      {created && <ShownOnce label="Send this link to the new Person" value={created} onDone={dismiss} />}
      <ul className="list plain">
        {invites.map((i) => (
          <li key={i.id} className="set-row stack">
            <b>{i.displayName}</b>
            <span className="mute small">{household?.parties.find((p) => p.id === i.partyId)?.name} · expires {when(i.expiresAt)}</span>
            <button type="button" className="btn ghost" aria-label={`Cancel Invite for ${i.displayName}`} onClick={() => void cancel(i.id)}>Cancel</button>
          </li>
        ))}
      </ul>
      <form className="pad tight form" onSubmit={(e) => (e.preventDefault(), create({ displayName: name.trim(), partyId }).then((ok) => ok && setName("")))}>
        <label className="field">New Person’s name<input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></label>
        <label className="field">Their Party
          <select value={partyId} onChange={(e) => setParty(e.target.value)}>{household?.parties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        </label>
        <button type="submit" className="btn ghost" disabled={!name.trim()}>Create Invite</button>
      </form>
    </Sub>
  );
}

function RecoveryLinks() {
  const me = useMe().data;
  const household = useHousehold().data;
  const { links, created, dismiss, error, create, cancel } = useRecoveryLinks();
  const people = (household?.parties ?? []).flatMap((p) => p.people).filter((p) => p.id !== me?.person.id);
  const [person, setPerson] = useState("");
  const personId = person || people[0]?.id || "";
  return (
    <Sub title="Recovery links" error={error}>
      <p className="pad tight mute small">For someone who lost every way to sign in. You can’t issue your own.</p>
      {created && <ShownOnce label="Send this recovery link" value={created} onDone={dismiss} />}
      <ul className="list plain">
        {links.map((l) => (
          <li key={l.id} className="set-row stack">
            <b>For {l.displayName}</b>
            <span className="mute small">{l.issuedBy ? `Issued by ${l.issuedBy.displayName}` : "Issued by the operator"} · expires {when(l.expiresAt)}</span>
            <button type="button" className="btn ghost" aria-label={`Cancel recovery link for ${l.displayName}`} onClick={() => void cancel(l.id)}>Cancel</button>
          </li>
        ))}
      </ul>
      <form className="pad tight form" onSubmit={(e) => (e.preventDefault(), personId && void create(personId))}>
        <label className="field">Person to recover
          <select value={personId} onChange={(e) => setPerson(e.target.value)}>{people.map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}</select>
        </label>
        <button type="submit" className="btn ghost" disabled={!personId}>Create recovery link</button>
      </form>
    </Sub>
  );
}
