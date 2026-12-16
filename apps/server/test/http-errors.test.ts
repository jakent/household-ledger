import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ERROR_CODES, LedgerError } from "../src/errors";
import { toHttpError } from "../src/http/errors";

describe("toHttpError", () => {
  it("answers a LedgerError with its code, message and details", () => {
    const r = toHttpError(new LedgerError("duplicate_ynab_transaction", "Already recorded.", { entryId: "e1" }));
    expect(r).toEqual({ status: 409, body: { code: "duplicate_ynab_transaction", message: "Already recorded.", details: { entryId: "e1" } } });
  });

  it.each([
    ["not_found", 404],
    ["invalid_input", 400],
    ["invalid_shares", 400],
    ["not_permitted", 403],
    ["unauthenticated", 401],
    ["flag_already_open", 409],
    ["last_passkey", 409],
    ["invite_unusable", 410],
  ] as const)("maps %s to %i", (code, status) => {
    expect(toHttpError(new LedgerError(code, "x")).status).toBe(status);
  });

  it("gives every code a status", () => {
    for (const code of ERROR_CODES) expect(toHttpError(new LedgerError(code, "x")).status).toBeGreaterThanOrEqual(400);
  });

  it("answers a malformed request as invalid_input, with the fields at fault", () => {
    const bad = z.object({ name: z.string() }).safeParse({});
    const r = toHttpError(bad.error!);
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ code: "invalid_input", details: { fields: ["name"] } });
  });

  it("answers anything else as a bare 500 that leaks nothing", () => {
    const r = toHttpError(new Error("SQLITE_ERROR: no such table secret_table"));
    expect(r).toEqual({ status: 500, body: { code: "internal", message: "Something went wrong.", details: {} } });
  });
});
