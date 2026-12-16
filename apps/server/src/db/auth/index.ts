import type { DisplayPreferencesPatch, DisplayPreferences, HouseholdView } from "@hl/shared";
import type { z } from "zod";
import { alias } from "drizzle-orm/sqlite-core";
import { and, asc, count, eq, gt, inArray, isNull, like, or, sql } from "drizzle-orm";
import { ulid } from "ulid";
import type { Db } from "../client";
import * as t from "../schema";

export interface NewPasskey {
  id: string;
  publicKey: string;
  counter: number;
  transports: string | null;
  name: string;
  /** The recovery link this passkey is added through, if any. */
  addedViaInviteId?: string | null;
}

export interface SessionPerson {
  sessionId: string;
  passkeyId: string | null;
  person: { id: string; householdId: string; partyId: string; displayName: string };
}

export type LinkKind = "invite" | "recovery" | "operator_recovery";
export const RECOVERY_KINDS = ["recovery", "operator_recovery"] as const;
export const OPERATOR_LINK_TTL_MS = 60 * 60 * 1000;
export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export const SESSION_TTL_MS = 60 * 24 * 60 * 60 * 1000;

/** A link counts only while the Person who made it is still active; operator links have no creator. */
const targetActive = sql`(${t.invite.personId} IS NULL OR EXISTS (SELECT 1 FROM person target WHERE target.id = ${t.invite.personId} AND target.deactivated_at IS NULL))`;
const creatorActive = sql`(${t.invite.createdByPersonId} IS NULL OR EXISTS (SELECT 1 FROM person WHERE person.id = ${t.invite.createdByPersonId} AND person.deactivated_at IS NULL))`;

/**
 * Everything the auth module reads or writes in the auth tables (passkey,
 * session, agent_token, invite) and the person rows they hang off. Multi-row
 * changes are one transaction, so a refusal leaves nothing stored.
 */
export function authDb(db: Db, now: () => string) {
  return {
    /** The Household a setup token registers into, and its Parties: only while no Person exists anywhere. */
    setupTarget() {
      if (db.select({ n: count() }).from(t.person).get()!.n > 0) return null;
      const h = db.select().from(t.household).orderBy(asc(t.household.id)).get();
      if (!h) return null;
      const parties = db.select({ id: t.party.id, name: t.party.name }).from(t.party).where(eq(t.party.householdId, h.id)).orderBy(asc(t.party.name)).all();
      return { householdId: h.id, parties };
    },

    /** Creates the first Person with their passkey; false if a Person has appeared meanwhile. */
    createFirstPerson(input: { personId: string; householdId: string; partyId: string; displayName: string; passkey: NewPasskey }): boolean {
      return db.transaction((tx) => {
        if (tx.select({ n: count() }).from(t.person).get()!.n > 0) return false;
        const at = now();
        tx.insert(t.person).values({ id: input.personId, householdId: input.householdId, partyId: input.partyId, displayName: input.displayName, createdAt: at }).run();
        tx.insert(t.passkey).values({ ...input.passkey, personId: input.personId, createdAt: at }).run();
        return true;
      });
    },

    /** A Person's passkeys, oldest first. */
    listPasskeys(personId: string) {
      return db.select().from(t.passkey).where(eq(t.passkey.personId, personId)).orderBy(asc(t.passkey.createdAt), asc(t.passkey.id)).all();
    },

    /** Adds a passkey to an active Person; false if the Person is deactivated. */
    addPasskey(personId: string, passkey: NewPasskey): boolean {
      return db.transaction((tx) => {
        if (!tx.select({ id: t.person.id }).from(t.person).where(and(eq(t.person.id, personId), isNull(t.person.deactivatedAt))).get()) return false;
        tx.insert(t.passkey).values({ ...passkey, personId, createdAt: now() }).run();
        return true;
      });
    },

    /** A Person's passkeys with where each came from: the recovery link that added it and whoever issued it. */
    listPasskeysWithOrigin(personId: string) {
      const issuer = alias(t.person, "issuer");
      return db
        .select({ k: t.passkey, kind: t.invite.kind, issuerId: issuer.id, issuerName: issuer.displayName })
        .from(t.passkey)
        .leftJoin(t.invite, eq(t.passkey.addedViaInviteId, t.invite.id))
        .leftJoin(issuer, eq(t.invite.createdByPersonId, issuer.id))
        .where(eq(t.passkey.personId, personId))
        .orderBy(asc(t.passkey.createdAt), asc(t.passkey.id))
        .all()
        .map((r) => ({ ...r.k, addedVia: r.kind ? { kind: r.kind, by: r.issuerId ? { id: r.issuerId, displayName: r.issuerName! } : null } : null }));
    },

    /** Whether the session with this public id is live (unexpired) and is the Person's. */
    sessionLive(personId: string, sessionId: string): boolean {
      if (!/^[0-9a-f]{16}$/.test(sessionId)) return false;
      return !!db.select({ h: t.session.tokenHash }).from(t.session).where(and(eq(t.session.personId, personId), like(t.session.tokenHash, `${sessionId}%`), gt(t.session.expiresAt, now()))).get();
    },

    /** Open recovery links a Person issued or is the target of, soonest to expire first. */
    listRecoveryLinks(personId: string) {
      const issuer = alias(t.person, "issuer");
      return db
        .select({ l: t.invite, issuerId: issuer.id, issuerName: issuer.displayName })
        .from(t.invite)
        .leftJoin(issuer, eq(t.invite.createdByPersonId, issuer.id))
        .where(and(inArray(t.invite.kind, [...RECOVERY_KINDS]), or(eq(t.invite.createdByPersonId, personId), eq(t.invite.personId, personId)), isNull(t.invite.usedAt), isNull(t.invite.cancelledAt), gt(t.invite.expiresAt, now())))
        .orderBy(asc(t.invite.expiresAt), asc(t.invite.id))
        .all()
        .map((r) => ({ id: r.l.id, personId: r.l.personId!, displayName: r.l.displayName, issuedBy: r.issuerId ? { id: r.issuerId, displayName: r.issuerName! } : null, expiresAt: r.l.expiresAt }));
    },

    /** Cancels an open recovery link the Person issued or is the target of. */
    cancelRecoveryLink(personId: string, id: string): boolean {
      return (
        db
          .update(t.invite)
          .set({ cancelledAt: now() })
          .where(and(eq(t.invite.id, id), inArray(t.invite.kind, [...RECOVERY_KINDS]), or(eq(t.invite.createdByPersonId, personId), eq(t.invite.personId, personId)), isNull(t.invite.usedAt), isNull(t.invite.cancelledAt)))
          .run().changes > 0
      );
    },

    renamePasskey(personId: string, id: string, name: string): boolean {
      return db.update(t.passkey).set({ name }).where(and(eq(t.passkey.id, id), eq(t.passkey.personId, personId))).run().changes > 0;
    },

    /** Removes a passkey and the sessions it signed in. "missing" if it is not the Person's; "last" if it is their only one. */
    removePasskey(personId: string, id: string): "removed" | "missing" | "last" {
      return db.transaction((tx) => {
        const mine = tx.select({ id: t.passkey.id }).from(t.passkey).where(eq(t.passkey.personId, personId)).all();
        if (!mine.some((p) => p.id === id)) return "missing";
        if (mine.length === 1) return "last";
        tx.delete(t.session).where(eq(t.session.passkeyId, id)).run();
        tx.delete(t.passkey).where(eq(t.passkey.id, id)).run();
        return "removed";
      });
    },

    partyInHousehold(householdId: string, partyId: string): boolean {
      return !!db.select({ id: t.party.id }).from(t.party).where(and(eq(t.party.id, partyId), eq(t.party.householdId, householdId))).get();
    },

    /** Stores a single-use link (an Invite, a recovery link, an operator recovery link) by the hash of its token. */
    createLink(input: { kind: LinkKind; tokenHash: string; householdId: string; partyId: string; personId?: string; displayName: string; createdByPersonId: string | null; ttlMs: number }) {
      const id = ulid();
      const { ttlMs, ...row } = input;
      const expiresAt = new Date(Date.parse(now()) + ttlMs).toISOString();
      db.insert(t.invite).values({ id, ...row, expiresAt }).run();
      return { id, expiresAt };
    },

    /** A link of the given kind that can still be opened: unused, not cancelled, not expired. */
    findOpenLink(tokenHash: string, kinds: readonly LinkKind[]) {
      return db
        .select()
        .from(t.invite)
        .where(and(eq(t.invite.tokenHash, tokenHash), inArray(t.invite.kind, [...kinds]), isNull(t.invite.usedAt), isNull(t.invite.cancelledAt), gt(t.invite.expiresAt, now()), creatorActive, targetActive))
        .get() ?? null;
    },

    /** An active (not deactivated) Person of the Household. */
    findPerson(householdId: string, personId: string) {
      return db.select().from(t.person).where(and(eq(t.person.id, personId), eq(t.person.householdId, householdId), isNull(t.person.deactivatedAt))).get() ?? null;
    },

    /** Any active Person, whichever Household (the operator names them by id). */
    findPersonAnywhere(personId: string) {
      return db.select().from(t.person).where(and(eq(t.person.id, personId), isNull(t.person.deactivatedAt))).get() ?? null;
    },

    /** Pending Invites a Person created, soonest to expire first. */
    listPendingInvites(personId: string) {
      return db
        .select()
        .from(t.invite)
        .where(and(eq(t.invite.createdByPersonId, personId), eq(t.invite.kind, "invite"), isNull(t.invite.usedAt), isNull(t.invite.cancelledAt), gt(t.invite.expiresAt, now())))
        .orderBy(asc(t.invite.expiresAt), asc(t.invite.id))
        .all();
    },

    cancelInvite(personId: string, id: string): boolean {
      return (
        db
          .update(t.invite)
          .set({ cancelledAt: now() })
          .where(and(eq(t.invite.id, id), eq(t.invite.createdByPersonId, personId), isNull(t.invite.usedAt), isNull(t.invite.cancelledAt)))
          .run().changes > 0
      );
    },

    /**
     * Opens an Invite: marks it used, creates the Person it names and their
     * passkey, in one transaction. The mark is a conditional update, so of two
     * simultaneous openings exactly one wins; false for the other.
     */
    acceptInvite(input: { tokenHash: string; personId: string; passkey: NewPasskey }): boolean {
      return db.transaction((tx) => {
        const at = now();
        const claimed = tx
          .update(t.invite)
          .set({ usedAt: at })
          .where(and(eq(t.invite.tokenHash, input.tokenHash), eq(t.invite.kind, "invite"), isNull(t.invite.usedAt), isNull(t.invite.cancelledAt), gt(t.invite.expiresAt, at), creatorActive))
          .returning()
          .get();
        if (!claimed) return false;
        tx.insert(t.person).values({ id: input.personId, householdId: claimed.householdId, partyId: claimed.partyId, displayName: claimed.displayName, createdAt: at }).run();
        tx.insert(t.passkey).values({ ...input.passkey, personId: input.personId, createdAt: at }).run();
        return true;
      });
    },

    /** Opens a recovery link: marks it used and adds the passkey to the Person it is bound to, atomically. Returns that Person, or null if the link is no longer open. */
    acceptRecovery(input: { tokenHash: string; passkey: NewPasskey }): string | null {
      return db.transaction((tx) => {
        const at = now();
        const claimed = tx
          .update(t.invite)
          .set({ usedAt: at })
          .where(and(eq(t.invite.tokenHash, input.tokenHash), inArray(t.invite.kind, [...RECOVERY_KINDS]), isNull(t.invite.usedAt), isNull(t.invite.cancelledAt), gt(t.invite.expiresAt, at), creatorActive, targetActive))
          .returning()
          .get();
        if (!claimed?.personId) return null;
        tx.insert(t.passkey).values({ ...input.passkey, personId: claimed.personId, createdAt: at, addedViaInviteId: claimed.id }).run();
        return claimed.personId;
      });
    },

    createAgentToken(input: { personId: string; name: string; tokenHash: string }) {
      const id = ulid();
      db.insert(t.agentToken).values({ id, ...input, createdAt: now() }).run();
      return id;
    },

    listAgentTokens(personId: string) {
      return db.select().from(t.agentToken).where(eq(t.agentToken.personId, personId)).orderBy(asc(t.agentToken.createdAt), asc(t.agentToken.id)).all();
    },

    revokeAgentToken(personId: string, id: string): boolean {
      return db.update(t.agentToken).set({ revokedAt: now() }).where(and(eq(t.agentToken.id, id), eq(t.agentToken.personId, personId), isNull(t.agentToken.revokedAt))).run().changes > 0;
    },

    /** The Person and token name behind an unrevoked token, noting the use. */
    useAgentToken(tokenHash: string) {
      const row = db
        .select({ k: t.agentToken, p: t.person })
        .from(t.agentToken)
        .innerJoin(t.person, eq(t.agentToken.personId, t.person.id))
        .where(and(eq(t.agentToken.tokenHash, tokenHash), isNull(t.agentToken.revokedAt), isNull(t.person.deactivatedAt)))
        .get();
      if (!row) return null;
      db.update(t.agentToken).set({ lastUsedAt: now() }).where(eq(t.agentToken.id, row.k.id)).run();
      const { id, householdId, partyId, displayName } = row.p;
      return { person: { id, householdId, partyId, displayName }, agentName: row.k.name };
    },

    /** Deactivates a Person and ends every way they could get in: sessions, passkeys, agent tokens and open links bound to them. */
    deactivatePerson(personId: string) {
      db.transaction((tx) => {
        const at = now();
        tx.update(t.person).set({ deactivatedAt: at }).where(eq(t.person.id, personId)).run();
        tx.delete(t.session).where(eq(t.session.personId, personId)).run();
        tx.delete(t.passkey).where(eq(t.passkey.personId, personId)).run();
        tx.update(t.agentToken).set({ revokedAt: at }).where(and(eq(t.agentToken.personId, personId), isNull(t.agentToken.revokedAt))).run();
        tx.update(t.invite).set({ cancelledAt: at }).where(and(or(eq(t.invite.personId, personId), eq(t.invite.createdByPersonId, personId)), isNull(t.invite.usedAt), isNull(t.invite.cancelledAt))).run();
      });
    },

    createSession(input: { personId: string; passkeyId: string | null; label: string; tokenHash: string }) {
      const at = now();
      const expiresAt = new Date(Date.parse(at) + SESSION_TTL_MS).toISOString();
      db.insert(t.session).values({ tokenHash: input.tokenHash, personId: input.personId, passkeyId: input.passkeyId, label: input.label, createdAt: at, lastUsedAt: at, expiresAt }).run();
      return { expiresAt };
    },

    /** The session's Person if it is live, sliding its expiry to now + 60 days. */
    resolveSession(tokenHash: string): (SessionPerson & { expiresAt: string }) | null {
      const at = now();
      const row = db
        .select({ s: t.session, p: t.person })
        .from(t.session)
        .innerJoin(t.person, eq(t.session.personId, t.person.id))
        .where(and(eq(t.session.tokenHash, tokenHash), gt(t.session.expiresAt, at), isNull(t.person.deactivatedAt)))
        .get();
      if (!row) return null;
      const expiresAt = new Date(Date.parse(at) + SESSION_TTL_MS).toISOString();
      db.update(t.session).set({ lastUsedAt: at, expiresAt }).where(eq(t.session.tokenHash, tokenHash)).run();
      const { id, householdId, partyId, displayName } = row.p;
      return { sessionId: tokenHash.slice(0, 16), passkeyId: row.s.passkeyId, person: { id, householdId, partyId, displayName }, expiresAt };
    },

    /** An active passkey and its Person; a deactivated Person's passkeys are gone, but check anyway. */
    findPasskey(id: string) {
      const row = db
        .select({ k: t.passkey, p: t.person })
        .from(t.passkey)
        .innerJoin(t.person, eq(t.passkey.personId, t.person.id))
        .where(and(eq(t.passkey.id, id), isNull(t.person.deactivatedAt)))
        .get();
      return row ? { ...row.k } : null;
    },

    touchPasskey(id: string, counter: number) {
      db.update(t.passkey).set({ counter, lastUsedAt: now() }).where(eq(t.passkey.id, id)).run();
    },

    /** A Person's live sessions, oldest first. A session's public id is the start of its token hash. */
    listSessions(personId: string) {
      return db
        .select()
        .from(t.session)
        .where(and(eq(t.session.personId, personId), gt(t.session.expiresAt, now())))
        .orderBy(asc(t.session.createdAt))
        .all()
        .map((s) => ({ id: s.tokenHash.slice(0, 16), label: s.label, createdAt: s.createdAt, lastUsedAt: s.lastUsedAt }));
    },

    /** Ends one of the Person's own sessions by its public id; false if they have no such session. */
    endSessionById(personId: string, id: string): boolean {
      if (!/^[0-9a-f]{16}$/.test(id)) return false;
      return db.delete(t.session).where(and(eq(t.session.personId, personId), like(t.session.tokenHash, `${id}%`))).run().changes > 0;
    },

    endSession(tokenHash: string) {
      db.delete(t.session).where(eq(t.session.tokenHash, tokenHash)).run();
    },

    /** Text size, bold and contrast, saved on the Person (docs/spec/ui.md § Settings). */
    displayPreferences(personId: string): DisplayPreferences {
      const row = db.select({ textSize: t.person.textSize, bold: t.person.bold, highContrast: t.person.highContrast }).from(t.person).where(eq(t.person.id, personId)).get();
      return row ?? { textSize: 0, bold: false, highContrast: false };
    },

    setDisplayPreferences(personId: string, patch: z.output<typeof DisplayPreferencesPatch>): DisplayPreferences {
      if (Object.keys(patch).length > 0) db.update(t.person).set(patch).where(eq(t.person.id, personId)).run();
      return this.displayPreferences(personId);
    },

    /** The Household with its Parties and their active People. */
    household(householdId: string): HouseholdView | null {
      const h = db.select().from(t.household).where(eq(t.household.id, householdId)).get();
      if (!h) return null;
      const people = db.select().from(t.person).where(and(eq(t.person.householdId, householdId), isNull(t.person.deactivatedAt))).orderBy(asc(t.person.displayName)).all();
      const parties = db.select().from(t.party).where(eq(t.party.householdId, householdId)).orderBy(asc(t.party.name)).all();
      return {
        id: h.id,
        name: h.name,
        timeZone: h.timeZone,
        parties: parties.map((p) => ({ id: p.id, name: p.name, people: people.filter((x) => x.partyId === p.id).map((x) => ({ id: x.id, displayName: x.displayName })) })),
      };
    },
  };
}
export type AuthDb = ReturnType<typeof authDb>;
export const newId = ulid;
