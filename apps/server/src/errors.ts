/**
 * The one error the ledger services raise for a request they refuse.
 *
 * Convention: services THROW a `LedgerError`; they never return one. Every
 * public `HouseholdDb` method runs in one transaction, so a throw leaves nothing
 * stored. The `code` is stable (it is the contract MCP tools and HTTP routes map:
 * docs/spec/mcp-tools.md § Errors); the message says what to fix and is safe to
 * relay to a Person or an agent. Anything else thrown is a bug (a 500), not a refusal.
 * A batch (`draft_expenses`) catches per item and reports the code.
 */
export const ERROR_CODES = [
  // docs/spec/mcp-tools.md § Errors
  "duplicate_ynab_transaction",
  "not_a_draft",
  "not_found",
  "invalid_shares",
  "no_shares_and_no_category",
  "flag_on_draft",
  "flag_already_open",
  "cannot_resolve_own_flag",
  "not_note_author",
  // Added by the services (docs/spec/ledger.md § Errors)
  "invalid_input",
  "entry_deleted",
  "not_deleted",
  "not_confirmed",
  "wrong_kind",
  "not_linked",
  "schedule_due_taken",
  "payer_change_needs_shares",
  "actor_required",
  "category_archived",
  "category_in_use",
  // Schedules (docs/spec/schedules.md)
  "invalid_due_date",
  // The Splitwise import (docs/spec/import.md)
  "already_imported",
  "import_undo_refused",
  "import_failed",
  // Added by auth (docs/spec/auth.md)
  "unauthenticated",
  "not_permitted",
  "invite_unusable",
  "last_passkey",
  "already_set_up",
  // Added by the HTTP adapter (docs/spec/api.md)
  "unsupported_media_type",
  // The Snapshot route (docs/spec/server.md § Snapshot route)
  "snapshot_in_progress",
  "snapshot_failed",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export class LedgerError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    /** Structured facts for the caller, e.g. the Entry that holds a duplicate YNAB id. */
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "LedgerError";
  }
}
