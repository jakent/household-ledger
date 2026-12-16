import { ZodError } from "zod";
import { LedgerError } from "../errors";

export interface ToolError {
  code: string;
  message: string;
  details: Record<string, unknown>;
}

/**
 * A thrown value as the error a tool reports: a `LedgerError` as its stable
 * `{code, message, details}`, anything else as a bare `internal` that says
 * nothing about what broke (no message, stack or SQL).
 */
export function toToolError(err: unknown): ToolError {
  if (err instanceof LedgerError) return { code: err.code, message: err.message, details: err.details };
  if (err instanceof ZodError) return { code: "invalid_input", message: `Invalid input: ${[...new Set(err.issues.map((i) => i.path.join(".")))].join(", ")}.`, details: {} };
  return { code: "internal", message: "Something went wrong.", details: {} };
}
