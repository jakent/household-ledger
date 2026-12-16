import type { Config } from "../config";
import { authDb } from "../db/auth";
import type { Db } from "../db/client";
import { createAccounts } from "./accounts";
import { createIdentity } from "./identity";

export type { Accounts } from "./accounts";
export type { Caller, RegistrationIntent } from "./accounts";
export type { Identity } from "./identity";

export interface AuthDeps {
  db: Db;
  config: Pick<Config, "rpId" | "origin" | "setupToken">;
  /** Epoch milliseconds; a seam for tests. */
  now: () => number;
}

/**
 * Two small interfaces over one auth store: `identity` (who is this request?)
 * and `accounts` (create and manage the ways in). `authDb` is the one module
 * that reads and writes the auth tables, and it also writes `person` for
 * creation (first Person, Invite acceptance) and deactivation: a deliberate
 * exception to one-owner-per-table, because those writes must be atomic with
 * the passkey/session/link rows they accompany (docs/spec/auth.md).
 */
export function createAuth({ db, config, now }: AuthDeps) {
  const store = authDb(db, () => new Date(now()).toISOString());
  return { identity: createIdentity(store), accounts: createAccounts({ store, config, now }) };
}
export type Auth = ReturnType<typeof createAuth>;
