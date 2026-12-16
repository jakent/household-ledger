import { hashToken } from "./tokens";
import type { AuthDb } from "../db/auth";

/**
 * Who a request is: the whole interface the rest of the server (and, in M3, MCP)
 * uses to turn a credential into a Person. Small on purpose, and the seam where
 * another way in (OAuth) joins later; everything about creating and managing the
 * ways in is `Accounts`.
 *
 * M3: `/mcp` must call only `authenticateAgent` (bearer tokens). It must never
 * read the session cookie, so a browser request carrying cookies can never act
 * on /mcp, and the cookie-bound Origin check is not what protects it.
 */
export function createIdentity(store: AuthDb) {
  return {
    /** The live session behind a cookie token, sliding it forward; null if none. */
    resolveSession(token: string | undefined) {
      return token ? store.resolveSession(hashToken(token)) : null;
    },

    /** The agent behind `Authorization: Bearer <token>`, or null. The seam where OAuth can replace tokens later. */
    authenticateAgent(request: Request): { person: { id: string; householdId: string; partyId: string; displayName: string }; agentName: string } | null {
      const token = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
      return token ? store.useAgentToken(hashToken(token)) : null;
    },
  };
}
export type Identity = ReturnType<typeof createIdentity>;
