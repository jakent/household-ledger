import { MAX_PAGE } from "@hl/shared";
import { and, desc, eq, gte, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import { LedgerError } from "../../errors";
import * as t from "../schema";
import { assertDate, inTransaction, type Ctx } from "./context";
import type { NeedsALook, SearchQuery, SearchResult } from "./types";
import { entryView } from "./views";

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
const E = t.entry;

/** One word must match at least one of the searchable fields (ledger.md § Search). */
function wordMatches(word: string): SQL {
  const p = `%${escapeLike(word.toLowerCase())}%`;
  const like = (expr: SQL) => sql`${expr} LIKE ${p} ESCAPE '\\'`;
  return sql`(
    ${like(sql`fold(${E.description})`)}
    OR ${like(sql`fold(coalesce(${E.sourceChat}, ''))`)}
    OR ${like(sql`${E.date}`)}
    OR ${like(sql`printf('%d.%02d', ${E.amountCents} / 100, ${E.amountCents} % 100)`)}
    OR EXISTS (SELECT 1 FROM category AS c WHERE c.id = ${E.categoryId} AND ${like(sql`fold(c.name)`)})
    OR EXISTS (SELECT 1 FROM party AS pty WHERE pty.id = ${E.payerPartyId} AND ${like(sql`fold(pty.name)`)})
    OR EXISTS (SELECT 1 FROM note AS n LEFT JOIN person AS au ON au.id = n.author_person_id
               WHERE n.entry_id = ${E.id} AND n.deleted_at IS NULL
                 AND (${like(sql`fold(n.body)`)} OR ${like(sql`fold(au.display_name)`)}))
  )`;
}

const encodeCursor = (date: string, id: string) => Buffer.from(JSON.stringify([date, id])).toString("base64url");
function decodeCursor(cursor: string): [string, string] {
  try {
    const v = JSON.parse(Buffer.from(cursor, "base64url").toString());
    if (Array.isArray(v) && typeof v[0] === "string" && typeof v[1] === "string") return [v[0], v[1]];
  } catch { /* fall through */ }
  throw new LedgerError("invalid_input", "That cursor is not valid.");
}

const exists = (table: string, col: string, extra = "") =>
  sql.raw(`EXISTS (SELECT 1 FROM ${table} WHERE ${table}.${col} = "entry"."id"${extra})`);

/** Drafts and open-Flag Entries, newest first (at most 200 of each). */
export function needsALook(ctx: Ctx): NeedsALook {
  return {
    drafts: search(ctx, { status: "draft", limit: MAX_PAGE }).entries,
    flagged: search(ctx, { hasOpenFlag: true, limit: MAX_PAGE }).entries,
  };
}

/** Newest first (date, then id), cursor paginated; deleted Entries only on request. */
export function search(ctx: Ctx, q: SearchQuery): SearchResult {
  const limit = q.limit ?? 50;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE) throw new LedgerError("invalid_input", `limit must be a whole number from 1 to ${MAX_PAGE}.`);
  if (q.dateFrom !== undefined) assertDate(q.dateFrom, "dateFrom");
  if (q.dateTo !== undefined) assertDate(q.dateTo, "dateTo");
  return inTransaction(ctx, (tx) => {
    const words = (q.text ?? "").replace(/[$,]/g, "").split(/\s+/).filter(Boolean);
    const cursor = q.cursor ? decodeCursor(q.cursor) : null;
    const where = and(
      eq(E.householdId, ctx.householdId),
      q.includeDeleted ? undefined : isNull(E.deletedAt),
      q.kind ? eq(E.kind, q.kind) : undefined,
      q.status ? eq(E.status, q.status) : undefined,
      q.categoryId ? eq(E.categoryId, q.categoryId) : undefined,
      q.scheduleId ? eq(E.scheduleId, q.scheduleId) : undefined,
      q.dateFrom ? gte(E.date, q.dateFrom) : undefined,
      q.dateTo ? lte(E.date, q.dateTo) : undefined,
      q.hasOpenFlag === undefined ? undefined : q.hasOpenFlag ? exists("flag", "entry_id", " AND flag.resolved_at IS NULL") : sql`NOT ${exists("flag", "entry_id", " AND flag.resolved_at IS NULL")}`,
      q.hasSourceAgent === undefined ? undefined : q.hasSourceAgent ? sql`${E.sourceAgent} IS NOT NULL` : sql`${E.sourceAgent} IS NULL`,
      q.hasNotes === undefined ? undefined : q.hasNotes ? exists("note", "entry_id", " AND note.deleted_at IS NULL") : sql`NOT ${exists("note", "entry_id", " AND note.deleted_at IS NULL")}`,
      ...words.map(wordMatches),
      cursor ? or(sql`${E.date} < ${cursor[0]}`, and(eq(E.date, cursor[0]), sql`${E.id} < ${cursor[1]}`)) : undefined,
    );
    const rows = tx.select().from(E).where(where).orderBy(desc(E.date), desc(E.id)).limit(limit + 1).all();
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      entries: page.map((r) => entryView(tx, r)),
      nextCursor: rows.length > limit && last ? encodeCursor(last.date, last.id) : null,
    };
  });
}
