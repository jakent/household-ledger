import { ZodError } from "zod";
import { LedgerError, type ErrorCode } from "../errors";

/** The HTTP status of each refusal. A `Record`, so a new `ErrorCode` fails typecheck until it has one. */
const STATUS: Record<ErrorCode, number> = {
  duplicate_ynab_transaction: 409,
  not_a_draft: 409,
  not_found: 404,
  invalid_shares: 400,
  no_shares_and_no_category: 400,
  flag_on_draft: 409,
  flag_already_open: 409,
  cannot_resolve_own_flag: 403,
  not_note_author: 403,
  invalid_input: 400,
  entry_deleted: 409,
  not_deleted: 409,
  not_confirmed: 409,
  wrong_kind: 400,
  not_linked: 409,
  schedule_due_taken: 409,
  invalid_due_date: 400,
  payer_change_needs_shares: 400,
  actor_required: 403,
  category_archived: 409,
  category_in_use: 409,
  already_imported: 409,
  import_undo_refused: 409,
  import_failed: 400,
  unauthenticated: 401,
  not_permitted: 403,
  invite_unusable: 410,
  last_passkey: 409,
  already_set_up: 409,
  unsupported_media_type: 415,
  snapshot_in_progress: 409,
  snapshot_failed: 500,
};

export interface HttpError {
  status: number;
  body: { code: string; message: string; details: Record<string, unknown> };
}

/**
 * The one place a thrown value becomes a response: a `LedgerError` as its
 * `{code, message, details}`, a malformed body as `invalid_input`, and anything
 * else as a bare 500 that says nothing about what broke.
 */
export function toHttpError(err: unknown): HttpError {
  if (err instanceof LedgerError) {
    return { status: STATUS[err.code], body: { code: err.code, message: err.message, details: err.details } };
  }
  if (err instanceof ZodError) {
    const fields = [...new Set(err.issues.map((i) => i.path.join(".")))];
    return { status: 400, body: { code: "invalid_input", message: `Invalid request: ${fields.join(", ") || "body"}.`, details: { fields } } };
  }
  return { status: 500, body: { code: "internal", message: "Something went wrong.", details: {} } };
}
