import type { Context } from "hono";
import type { z } from "zod";
import { LedgerError } from "../errors";

const JSON_TYPE = /^application\/json\s*(;|$)/i;

/**
 * The request body parsed with `schema`: a missing body is `{}`; a body that is not
 * `application/json` is `unsupported_media_type` (415), beside the Origin check, so a
 * cross-site form or text/plain post cannot reach a route; malformed JSON or a schema
 * miss is `invalid_input` (400).
 */
export async function parseBody<S extends z.ZodType>(c: Context, schema: S): Promise<z.output<S>> {
  const text = await c.req.text();
  let json: unknown = {};
  if (text.trim()) {
    if (!JSON_TYPE.test(c.req.header("content-type") ?? "")) {
      throw new LedgerError("unsupported_media_type", "Send the body as application/json.");
    }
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
