import { NameBody, NewInvite, NewRecoveryLink } from "@hl/shared";
import { Hono, type Context } from "hono";
import type { Accounts } from "../auth";
import type { Env } from "../app";
import { parseBody } from "./input";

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

  r.get("/passkeys", (c) => c.json(accounts.passkeys(me(c).person.id, me(c).passkeyId)));
  r.patch("/passkeys/:id", async (c) => {
    const { name } = await parseBody(c, NameBody);
    accounts.renamePasskey(me(c).person.id, c.req.param("id"), name);
    return c.json({ ok: true });
  });
  r.delete("/passkeys/:id", (c) => {
    accounts.removePasskey(me(c).person.id, c.req.param("id"));
    const signedOut = me(c).passkeyId === c.req.param("id");
    if (signedOut) opts.clearSession(c);
    return c.json({ ok: true, signedOut });
  });

  r.get("/invites", (c) => c.json(accounts.pendingInvites(me(c).person.id)));
  r.post("/invites", async (c) => c.json(accounts.createInvite(me(c).person, await parseBody(c, NewInvite)), 201));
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
    const { personId } = await parseBody(c, NewRecoveryLink);
    return c.json(accounts.createRecoveryLink(me(c).person, personId), 201);
  });

  r.get("/agent-tokens", (c) => c.json(accounts.agentTokens(me(c).person.id)));
  r.post("/agent-tokens", async (c) => {
    const { name } = await parseBody(c, NameBody);
    return c.json(accounts.createAgentToken(me(c).person.id, name), 201);
  });
  r.delete("/agent-tokens/:id", (c) => {
    accounts.revokeAgentToken(me(c).person.id, c.req.param("id"));
    return c.json({ ok: true });
  });
  return r;
}
