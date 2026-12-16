import type { Context } from "hono";
import type { z } from "zod";
import { LedgerError } from "../errors";

/** The request body parsed with `schema`; a missing body is `{}`, malformed JSON or a schema miss is `invalid_input` (400). */
export async function parseBody<S extends z.ZodType>(c: Context, schema: S): Promise<z.output<S>> {
  const text = await c.req.text();
  let json: unknown = {};
  if (text.trim()) {
    try {
      json = JSON.parse(text);
    } catch {
      throw new LedgerError("invalid_input", "The request body is not valid JSON.");
    }
  }
  return schema.parse(json);
}

/** The query string parsed with `schema`: unknown parameters are refused. */
export function parseQuery<S extends z.ZodType>(c: Context, schema: S): z.output<S> {
  return schema.parse(c.req.query());
}
