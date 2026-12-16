import { z } from "zod";
import { Hono, type Context } from "hono";
import type { Accounts } from "../auth";
import type { Env } from "../app";

/** Settings → Account (docs/spec/accounts.md). Mounted behind the session check: every handler acts for the signed-in Person only. */
export function accountRoutes(accounts: Accounts, opts: { clearSession: (c: Context<Env>) => void }) {
  const r = new Hono<Env>();
  const me = (c: Context<Env>) => c.get("session")!;

  r.get("/devices", (c) => c.json(accounts.devices(me(c).person.id, me(c).sessionId)));
  r.delete("/devices/:id", (c) => {
    accounts.signOutDevice(me(c).person.id, c.req.param("id"));
    if (c.req.param("id") === me(c).sessionId) opts.clearSession(c);
    return c.json({ ok: true });
  });

  const PasskeyName = z.object({ name: z.string().trim().min(1).max(60) });
  r.get("/passkeys", (c) => c.json(accounts.passkeys(me(c).person.id, me(c).passkeyId)));
  r.patch("/passkeys/:id", async (c) => {
    const { name } = PasskeyName.parse(await c.req.json().catch(() => ({})));
    accounts.renamePasskey(me(c).person.id, c.req.param("id"), name);
    return c.json({ ok: true });
  });
  r.delete("/passkeys/:id", (c) => {
    accounts.removePasskey(me(c).person.id, c.req.param("id"));
    const signedOut = me(c).passkeyId === c.req.param("id");
    if (signedOut) opts.clearSession(c);
    return c.json({ ok: true, signedOut });
  });

  const NewInvite = z.object({ partyId: z.string(), displayName: z.string().trim().min(1).max(60) });
  r.get("/invites", (c) => c.json(accounts.pendingInvites(me(c).person.id)));
  r.post("/invites", async (c) => c.json(accounts.createInvite(me(c).person, NewInvite.parse(await c.req.json().catch(() => ({})))), 201));
  r.delete("/invites/:id", (c) => {
    accounts.cancelInvite(me(c).person.id, c.req.param("id"));
    return c.json({ ok: true });
  });

  r.get("/recovery-links", (c) => c.json(accounts.recoveryLinks(me(c).person.id)));
  r.delete("/recovery-links/:id", (c) => {
    accounts.cancelRecoveryLink(me(c).person.id, c.req.param("id"));
    return c.json({ ok: true });
  });
  r.post("/recovery-links", async (c) => {
    const { personId } = z.object({ personId: z.string() }).parse(await c.req.json().catch(() => ({})));
    return c.json(accounts.createRecoveryLink(me(c).person, personId), 201);
  });

  r.get("/agent-tokens", (c) => c.json(accounts.agentTokens(me(c).person.id)));
  r.post("/agent-tokens", async (c) => {
    const { name } = PasskeyName.parse(await c.req.json().catch(() => ({})));
    return c.json(accounts.createAgentToken(me(c).person.id, name), 201);
  });
  r.delete("/agent-tokens/:id", (c) => {
    accounts.revokeAgentToken(me(c).person.id, c.req.param("id"));
    return c.json({ ok: true });
  });
  return r;
}
