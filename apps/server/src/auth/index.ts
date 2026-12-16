import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { ulid } from "ulid";
import type { Config } from "../config";
import { authDb, INVITE_TTL_MS, OPERATOR_LINK_TTL_MS, RECOVERY_KINDS } from "../db/auth";
import type { Db } from "../db/client";
import { LedgerError } from "../errors";
import { ChallengeStore } from "./challenges";
import { describeUserAgent } from "./devices";
import { generateToken, hashToken, secretEquals } from "./tokens";

/** What a registration ceremony will create once the authenticator answers. */
type Plan =
  | { kind: "setup"; personId: string; householdId: string; partyId: string; displayName: string }
  | { kind: "invite"; personId: string; displayName: string; tokenHash: string }
  | { kind: "recovery"; personId: string; displayName: string; tokenHash: string }
  | { kind: "addPasskey"; personId: string; displayName: string; sessionId: string };
type Pending = { purpose: "register"; challenge: string; plan: Plan } | { purpose: "login"; challenge: string };

export type RegistrationIntent =
  | { intent: "setup"; setupToken: string; partyId: string; displayName: string }
  | { intent: "invite"; token: string }
  | { intent: "recovery"; token: string }
  | { intent: "addPasskey" };

/** Who is asking, when someone is signed in, and by which session. */
export interface Caller {
  person: { id: string; displayName: string };
  sessionId: string;
}

export interface AuthDeps {
  db: Db;
  config: Pick<Config, "rpId" | "origin" | "setupToken">;
  /** Epoch milliseconds; a seam for tests. */
  now: () => number;
}

/**
 * Who a request is: passkey ceremonies, sessions, Invites, recovery and agent
 * tokens, behind one small interface so another way in (OAuth) can join later.
 * Knows nothing of HTTP; throws `LedgerError` for every refusal.
 */
export function createAuth({ db, config, now }: AuthDeps) {
  const store = authDb(db, () => new Date(now()).toISOString());
  const challenges = new ChallengeStore<Pending>(now);

  const startSession = (personId: string, passkeyId: string, passkeyName: string, userAgent: string) => {
    const token = generateToken();
    const label = `${passkeyName} · ${describeUserAgent(userAgent)}`;
    const { expiresAt } = store.createSession({ personId, passkeyId, label, tokenHash: hashToken(token) });
    return { token, expiresAt: new Date(expiresAt) };
  };

  const unusable = () => new LedgerError("invite_unusable", "This link has been used, cancelled or has expired. Ask for a new one.");

  function planFor(req: RegistrationIntent, caller: Caller | null): Plan {
    if (req.intent === "addPasskey") {
      if (!caller) throw new LedgerError("unauthenticated", "Sign in to add a passkey.");
      return { kind: "addPasskey", personId: caller.person.id, displayName: caller.person.displayName, sessionId: caller.sessionId };
    }
    if (req.intent === "invite") {
      const invite = store.findOpenLink(hashToken(req.token), ["invite"]);
      if (!invite) throw unusable();
      return { kind: "invite", personId: ulid(), displayName: invite.displayName, tokenHash: invite.tokenHash };
    }
    if (req.intent === "recovery") {
      const link = store.findOpenLink(hashToken(req.token), RECOVERY_KINDS);
      if (!link?.personId) throw unusable();
      return { kind: "recovery", personId: link.personId, displayName: link.displayName, tokenHash: link.tokenHash };
    }
    if (!config.setupToken || !secretEquals(req.setupToken, config.setupToken)) throw new LedgerError("not_permitted", "The setup token is not valid.");
    const target = store.setupTarget();
    if (!target) throw new LedgerError("already_set_up", "This Household is already set up; ask someone in it for an Invite.");
    if (!target.parties.some((p) => p.id === req.partyId)) throw new LedgerError("not_found", `Party ${req.partyId} not found.`);
    return { kind: "setup", personId: ulid(), householdId: target.householdId, partyId: req.partyId, displayName: req.displayName };
  }

  return {
    /** Whether setup is open. The Party names go only to whoever presents the setup token. */
    status(setupToken?: string) {
      const target = store.setupTarget();
      if (!target) return { needsSetup: false as const };
      const holdsToken = !!setupToken && !!config.setupToken && secretEquals(setupToken, config.setupToken);
      return holdsToken ? { needsSetup: true as const, parties: target.parties } : { needsSetup: true as const };
    },

    async beginRegistration(req: RegistrationIntent, caller: Caller | null) {
      const plan = planFor(req, caller);
      const options = await generateRegistrationOptions({
        rpName: "Household Ledger",
        rpID: config.rpId,
        userName: plan.displayName,
        userID: new TextEncoder().encode(plan.personId),
        excludeCredentials: store.listPasskeys(plan.personId).map((p) => ({ id: p.id })),
        attestationType: "none",
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
      });
      return { options, challengeId: challenges.put({ purpose: "register", challenge: options.challenge, plan }) };
    },

    async finishRegistration(opts: { challengeId: string | undefined; response: RegistrationResponseJSON; name: string; userAgent: string }) {
      const pending = challenges.take(opts.challengeId);
      if (pending?.purpose !== "register") throw new LedgerError("invalid_input", "Registration expired; try again.");
      const verified = await verifyRegistrationResponse({
        response: opts.response,
        expectedChallenge: pending.challenge,
        expectedOrigin: config.origin,
        expectedRPID: config.rpId,
        requireUserVerification: true,
      }).catch((e: Error) => {
        throw new LedgerError("invalid_input", `Passkey not accepted: ${e.message}`);
      });
      if (!verified.verified) throw new LedgerError("invalid_input", "Passkey not accepted.");
      const { credential: c } = verified.registrationInfo;
      const passkey = { id: c.id, publicKey: Buffer.from(c.publicKey).toString("base64url"), counter: c.counter, transports: c.transports?.join(",") ?? null, name: opts.name };
      const { plan } = pending;
      if (plan.kind === "addPasskey") {
        // Signed out (or removed from another device) since the options were asked for: the ceremony is void.
        if (!store.sessionLive(plan.personId, plan.sessionId)) throw new LedgerError("unauthenticated", "Your session ended; sign in and try again.");
        if (!store.addPasskey(plan.personId, passkey)) throw new LedgerError("unauthenticated", "Your session ended; sign in and try again.");
        return { personId: plan.personId, session: null };
      }
      if (plan.kind === "invite") {
        if (!store.acceptInvite({ tokenHash: plan.tokenHash, personId: plan.personId, passkey })) throw unusable();
        return { personId: plan.personId, session: startSession(plan.personId, passkey.id, passkey.name, opts.userAgent) };
      }
      if (plan.kind === "recovery") {
        if (!store.acceptRecovery({ tokenHash: plan.tokenHash, passkey })) throw unusable();
        return { personId: plan.personId, session: startSession(plan.personId, passkey.id, passkey.name, opts.userAgent) };
      }
      if (!store.createFirstPerson({ ...plan, passkey })) throw new LedgerError("already_set_up", "This Household is already set up; ask someone in it for an Invite.");
      return { personId: plan.personId, session: startSession(plan.personId, passkey.id, passkey.name, opts.userAgent) };
    },

    async beginSignIn() {
      // Discoverable credentials: the authenticator offers the passkey, so no allow-list.
      const options = await generateAuthenticationOptions({ rpID: config.rpId, userVerification: "required" });
      return { options, challengeId: challenges.put({ purpose: "login", challenge: options.challenge }) };
    },

    async finishSignIn(opts: { challengeId: string | undefined; response: AuthenticationResponseJSON; userAgent: string }) {
      const pending = challenges.take(opts.challengeId);
      if (pending?.purpose !== "login") throw new LedgerError("unauthenticated", "Sign-in expired; try again.");
      const stored = store.findPasskey(opts.response.id);
      if (!stored) throw new LedgerError("unauthenticated", "Unknown passkey.");
      const result = await verifyAuthenticationResponse({
        response: opts.response,
        expectedChallenge: pending.challenge,
        expectedOrigin: config.origin,
        expectedRPID: config.rpId,
        requireUserVerification: true,
        credential: {
          id: stored.id,
          publicKey: new Uint8Array(Buffer.from(stored.publicKey, "base64url")),
          counter: stored.counter,
          transports: (stored.transports?.split(",") as AuthenticatorTransport[] | undefined) ?? undefined,
        },
      }).catch((e: Error) => {
        throw new LedgerError("unauthenticated", `Sign-in not accepted: ${e.message}`);
      });
      if (!result.verified) throw new LedgerError("unauthenticated", "Sign-in not accepted.");
      store.touchPasskey(stored.id, result.authenticationInfo.newCounter);
      return { personId: stored.personId, session: startSession(stored.personId, stored.id, stored.name, opts.userAgent) };
    },

    endSession(token: string | undefined) {
      if (token) store.endSession(hashToken(token));
    },

    /** The Person's signed-in devices; `currentSessionId` marks the one asking. */
    devices(personId: string, currentSessionId: string) {
      return store.listSessions(personId).map((d) => ({ ...d, current: d.id === currentSessionId }));
    },

    signOutDevice(personId: string, id: string) {
      if (!store.endSessionById(personId, id)) throw new LedgerError("not_found", `Device ${id} not found.`);
    },

    passkeys(personId: string, currentPasskeyId: string | null) {
      return store.listPasskeysWithOrigin(personId).map((p) => ({ id: p.id, name: p.name, createdAt: p.createdAt, lastUsedAt: p.lastUsedAt, current: p.id === currentPasskeyId, addedVia: p.addedVia }));
    },

    /** Open recovery links the Person issued or is the target of; never the token. */
    recoveryLinks(personId: string) {
      return store.listRecoveryLinks(personId);
    },

    cancelRecoveryLink(personId: string, id: string) {
      if (!store.cancelRecoveryLink(personId, id)) throw new LedgerError("not_found", `Recovery link ${id} not found.`);
    },

    renamePasskey(personId: string, id: string, name: string) {
      if (!store.renamePasskey(personId, id, name)) throw new LedgerError("not_found", `Passkey ${id} not found.`);
    },

    /** Ends the sessions the passkey signed in. The last passkey stays: without it nobody could sign in. */
    removePasskey(personId: string, id: string) {
      const outcome = store.removePasskey(personId, id);
      if (outcome === "missing") throw new LedgerError("not_found", `Passkey ${id} not found.`);
      if (outcome === "last") throw new LedgerError("last_passkey", "Add another passkey before removing the last one.");
    },

    /** A new Invite for a named Person to join `partyId`. The token is returned once; only its hash is kept. */
    createInvite(creator: { id: string; householdId: string }, input: { partyId: string; displayName: string }) {
      if (!store.partyInHousehold(creator.householdId, input.partyId)) throw new LedgerError("not_found", `Party ${input.partyId} not found.`);
      const token = generateToken();
      const { id, expiresAt } = store.createLink({ kind: "invite", tokenHash: hashToken(token), householdId: creator.householdId, createdByPersonId: creator.id, ttlMs: INVITE_TTL_MS, ...input });
      return { id, token, link: `${config.origin}/join#token=${token}`, displayName: input.displayName, partyId: input.partyId, expiresAt };
    },

    /** A link letting `personId` add a passkey to their own account after losing every other way in. Another Person issues it. */
    createRecoveryLink(creator: { id: string; householdId: string }, personId: string) {
      if (personId === creator.id) throw new LedgerError("not_permitted", "Ask someone else in the Household to issue your recovery link.");
      const person = store.findPerson(creator.householdId, personId);
      if (!person) throw new LedgerError("not_found", `Person ${personId} not found.`);
      const token = generateToken();
      const { id, expiresAt } = store.createLink({ kind: "recovery", tokenHash: hashToken(token), householdId: person.householdId, partyId: person.partyId, personId, displayName: person.displayName, createdByPersonId: creator.id, ttlMs: INVITE_TTL_MS });
      return { id, token, link: `${config.origin}/recover#token=${token}`, personId, expiresAt };
    },

    /** Operator: a recovery link for any Person, valid for an hour. Recorded with no creating Person. */
    operatorRecoveryLink(personId: string) {
      const person = store.findPersonAnywhere(personId);
      if (!person) throw new LedgerError("not_found", `Person ${personId} not found.`);
      const token = generateToken();
      const { expiresAt } = store.createLink({ kind: "operator_recovery", tokenHash: hashToken(token), householdId: person.householdId, partyId: person.partyId, personId, displayName: person.displayName, createdByPersonId: null, ttlMs: OPERATOR_LINK_TTL_MS });
      return { link: `${config.origin}/recover#token=${token}`, expiresAt };
    },

    /** Operator: revokes the Person's sessions, passkeys and agent tokens. Their History stays. */
    deactivate(personId: string) {
      if (!store.findPersonAnywhere(personId)) throw new LedgerError("not_found", `Person ${personId} not found.`);
      store.deactivatePerson(personId);
    },

    /** A bearer token for an agent acting as `personId`, shown once; only its hash is kept. */
    createAgentToken(personId: string, name: string) {
      const token = generateToken();
      const id = store.createAgentToken({ personId, name, tokenHash: hashToken(token) });
      return { id, name, token };
    },

    agentTokens(personId: string) {
      return store.listAgentTokens(personId).map((k) => ({ id: k.id, name: k.name, createdAt: k.createdAt, lastUsedAt: k.lastUsedAt, revokedAt: k.revokedAt }));
    },

    revokeAgentToken(personId: string, id: string) {
      if (!store.revokeAgentToken(personId, id)) throw new LedgerError("not_found", `Agent token ${id} not found.`);
    },

    /** The agent behind `Authorization: Bearer <token>`, or null. The seam where OAuth can replace tokens later. */
    authenticateAgent(request: Request): { person: { id: string; householdId: string; partyId: string; displayName: string }; agentName: string } | null {
      const token = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
      return token ? store.useAgentToken(hashToken(token)) : null;
    },

    pendingInvites(personId: string) {
      return store.listPendingInvites(personId).map((i) => ({ id: i.id, displayName: i.displayName, partyId: i.partyId, expiresAt: i.expiresAt }));
    },

    cancelInvite(personId: string, id: string) {
      if (!store.cancelInvite(personId, id)) throw new LedgerError("not_found", `Invite ${id} not found.`);
    },

    /** The live session behind a cookie token, sliding it forward; null if none. */
    resolveSession(token: string | undefined) {
      return token ? store.resolveSession(hashToken(token)) : null;
    },

    household: (householdId: string) => store.household(householdId),
  };
}
export type Auth = ReturnType<typeof createAuth>;
