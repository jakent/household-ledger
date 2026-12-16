import { describe, expect, it } from "vitest";
import { openDb, MIGRATIONS_DIR, type Db } from "../src/db/client";
import { sql } from "drizzle-orm";

function freshDb(): Db {
  return openDb(":memory:", MIGRATIONS_DIR);
}

function run(db: Db, statement: string) {
  db.$client.exec(statement);
}

function rejects(db: Db, statement: string, pattern = /constraint/i) {
  expect(() => run(db, statement)).toThrow(pattern);
}

/** A Household with two Parties and a Category, the minimum for most rows. */
function household(db: Db) {
  run(
    db,
    `INSERT INTO household (id, name, time_zone, created_at) VALUES ('h1', 'Test', 'America/New_York', '2026-01-01T00:00:00.000Z');
     INSERT INTO party (id, household_id, name) VALUES ('p1', 'h1', 'Riverside'), ('p2', 'h1', 'Hilltop');
     INSERT INTO category (id, household_id, name) VALUES ('c1', 'h1', 'Groceries');`,
  );
}

const expenseSql = (id: string, extra: { ynab?: string | null; reason?: string | null; deleted?: string | null; scheduleId?: string | null; due?: string | null } = {}) =>
  `INSERT INTO entry (id, household_id, kind, status, payer_party_id, date, amount_cents, description, created_channel, created_at, updated_at,
     ynab_transaction_id, duplicate_reason, deleted_at, schedule_id, due_date)
   VALUES ('${id}', 'h1', 'expense', 'confirmed', 'p1', '2026-01-05', 1000, 'x', 'ui', '2026-01-05T00:00:00.000Z', '2026-01-05T00:00:00.000Z',
     ${extra.ynab ? `'${extra.ynab}'` : "NULL"}, ${extra.reason ? `'${extra.reason}'` : "NULL"}, ${extra.deleted ? `'${extra.deleted}'` : "NULL"},
     ${extra.scheduleId ? `'${extra.scheduleId}'` : "NULL"}, ${extra.due ? `'${extra.due}'` : "NULL"});`;

describe("openDb", () => {
  it("applies migrations to an in-memory database and creates every table in the spec", () => {
    const db = freshDb();
    const tables = db.all<{ name: string }>(sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite_%'`).map((r) => r.name);
    expect(tables.sort()).toEqual(
      [
        "agent_token", "category", "category_share", "entry", "flag", "history", "household", "invite", "note",
        "party", "passkey", "person", "schedule", "schedule_share", "schedule_posting", "schedule_skip", "session", "share",
      ].sort(),
    );
  });

  it("opens a file database and keeps its data across opens", async () => {
    const { mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const path = join(mkdtempSync(join(tmpdir(), "hl-")), "ledger.db");
    const first = openDb(path, MIGRATIONS_DIR);
    household(first);
    first.$client.close();
    const second = openDb(path, MIGRATIONS_DIR);
    expect(second.$client.prepare("SELECT name FROM party ORDER BY id").all()).toEqual([{ name: "Riverside" }, { name: "Hilltop" }]);
  });

  it("enforces foreign keys", () => {
    const db = freshDb();
    rejects(db, `INSERT INTO party (id, household_id, name) VALUES ('p1', 'missing', 'X');`, /FOREIGN KEY/i);
  });
});

describe("entry unique indexes", () => {
  it("allows one live Entry per YNAB id in a Household", () => {
    const db = freshDb();
    household(db);
    run(db, expenseSql("e1", { ynab: "y1" }));
    rejects(db, expenseSql("e2", { ynab: "y1" }));
  });

  it("lets a deleted Entry free its YNAB id", () => {
    const db = freshDb();
    household(db);
    run(db, expenseSql("e1", { ynab: "y1", deleted: "2026-01-06T00:00:00.000Z" }));
    run(db, expenseSql("e2", { ynab: "y1" }));
  });

  it("lets an Entry with a duplicate reason share a YNAB id", () => {
    const db = freshDb();
    household(db);
    run(db, expenseSql("e1", { ynab: "y1" }));
    run(db, expenseSql("e2", { ynab: "y1", reason: "split purchase" }));
  });

  it("allows the same YNAB id in another Household", () => {
    const db = freshDb();
    household(db);
    run(db, `INSERT INTO household (id, name, time_zone, created_at) VALUES ('h2', 'Other', 'America/New_York', 'x');
      INSERT INTO party (id, household_id, name) VALUES ('p3', 'h2', 'A'), ('p4', 'h2', 'B');`);
    run(db, expenseSql("e1", { ynab: "y1" }));
    run(db, expenseSql("e2", { ynab: "y1" }).replace("'h1'", "'h2'").replace("'p1'", "'p3'"));
  });

  it("allows one live Entry per (Schedule, Due date), and frees it on delete", () => {
    const db = freshDb();
    household(db);
    run(db, `INSERT INTO schedule (id, household_id, description, amount_cents, payer_party_id, category_id, day_of_month, first_due_date, post_from, end_kind, created_at, updated_at)
      VALUES ('s1', 'h1', 'Cleaning', 12000, 'p1', 'c1', 5, '2026-01-05', '2026-01-05', 'none', 'x', 'x');`);
    run(db, expenseSql("e1", { scheduleId: "s1", due: "2026-01-05" }));
    rejects(db, expenseSql("e2", { scheduleId: "s1", due: "2026-01-05" }));
    run(db, `UPDATE entry SET deleted_at = '2026-01-06T00:00:00.000Z' WHERE id = 'e1';`);
    run(db, expenseSql("e3", { scheduleId: "s1", due: "2026-01-05" }));
  });
});

describe("flag", () => {
  function withEntryAndNotes(db: Db) {
    household(db);
    run(db, `INSERT INTO person (id, household_id, party_id, display_name, created_at) VALUES ('u1', 'h1', 'p1', 'Alex', 'x'), ('u2', 'h1', 'p2', 'Sam', 'x');`);
    run(db, expenseSql("e1"));
    run(db, `INSERT INTO note (id, entry_id, author_person_id, channel, body, created_at) VALUES ('n1', 'e1', 'u2', 'ui', 'looks off', 'x'), ('n2', 'e1', 'u2', 'ui', 'again', 'x');`);
  }
  const flagSql = (id: string, note: string, resolved = false) =>
    `INSERT INTO flag (id, entry_id, raised_by_person_id, raised_at, note_id${resolved ? ", resolved_by_person_id, resolved_at" : ""})
     VALUES ('${id}', 'e1', 'u2', 'x', '${note}'${resolved ? ", 'u1', 'y'" : ""});`;

  it("allows only one open Flag per Entry, but any number of resolved ones", () => {
    const db = freshDb();
    withEntryAndNotes(db);
    run(db, flagSql("f1", "n1", true));
    run(db, flagSql("f2", "n1"));
    rejects(db, flagSql("f3", "n2"));
    run(db, `UPDATE flag SET resolved_by_person_id = 'u1', resolved_at = 'z' WHERE id = 'f2';`);
    run(db, flagSql("f4", "n2"));
  });

  it("requires a Note", () => {
    const db = freshDb();
    withEntryAndNotes(db);
    rejects(db, `INSERT INTO flag (id, entry_id, raised_by_person_id, raised_at) VALUES ('f1', 'e1', 'u2', 'x');`);
  });
});

describe("rule checks", () => {
  const tables = ["category_share", "schedule_share", "share"] as const;

  function parent(db: Db, table: (typeof tables)[number]) {
    household(db);
    if (table === "schedule_share") {
      run(db, `INSERT INTO schedule (id, household_id, description, amount_cents, payer_party_id, category_id, day_of_month, first_due_date, post_from, end_kind, created_at, updated_at)
        VALUES ('s1', 'h1', 'Cleaning', 12000, 'p1', 'c1', 5, '2026-01-05', '2026-01-05', 'none', 'x', 'x');`);
      return "schedule_id";
    }
    if (table === "share") {
      run(db, expenseSql("e1"));
      return "entry_id";
    }
    return "category_id";
  }
  const parentId = { category_share: "c1", schedule_share: "s1", share: "e1" } as const;

  function insert(db: Db, table: (typeof tables)[number], cols: string, vals: string) {
    const fk = parent(db, table);
    const extra = table === "share" ? ", owed_cents" : "";
    const extraVal = table === "share" ? ", 0" : "";
    return `INSERT INTO ${table} (${fk}, party_id, ${cols}${extra}) VALUES ('${parentId[table]}', 'p2', ${vals}${extraVal});`;
  }

  describe.each(tables)("%s", (table) => {
    it.each([
      ["a fraction", "rule, numerator, denominator", "'fraction', 1, 2"],
      ["a whole fraction", "rule, numerator, denominator", "'fraction', 2, 2"],
      ["a zero fraction", "rule, numerator, denominator", "'fraction', 0, 3"],
      ["an amount", "rule, amount_cents", "'amount', 4500"],
      ["a zero amount", "rule, amount_cents", "'amount', 0"],
    ])("accepts %s", (_n, cols, vals) => {
      const db = freshDb();
      run(db, insert(db, table, cols, vals));
    });

    it.each([
      ["a zero denominator", "rule, numerator, denominator", "'fraction', 0, 0"],
      ["a numerator above the denominator", "rule, numerator, denominator", "'fraction', 3, 2"],
      ["a negative numerator", "rule, numerator, denominator", "'fraction', -1, 2"],
      ["a fraction without a denominator", "rule, numerator", "'fraction', 1"],
      ["a fraction carrying an amount", "rule, numerator, denominator, amount_cents", "'fraction', 1, 2, 100"],
      ["a negative amount", "rule, amount_cents", "'amount', -1"],
      ["an amount without cents", "rule", "'amount'"],
      ["an amount carrying a fraction", "rule, amount_cents, numerator, denominator", "'amount', 100, 1, 2"],
      ["an unknown rule", "rule, amount_cents", "'percent', 50"],
    ])("rejects %s", (_n, cols, vals) => {
      const db = freshDb();
      rejects(db, insert(db, table, cols, vals));
    });
  });
});

describe("remainder rule", () => {
  it("is allowed on share only, with no numbers", () => {
    const db = freshDb();
    household(db);
    run(db, expenseSql("e1"));
    run(db, `INSERT INTO share (entry_id, party_id, rule, owed_cents) VALUES ('e1', 'p1', 'remainder', 1000);`);
    rejects(db, `INSERT INTO share (entry_id, party_id, rule, numerator, denominator, owed_cents) VALUES ('e1', 'p2', 'remainder', 1, 2, 0);`);
    rejects(db, `INSERT INTO share (entry_id, party_id, rule, amount_cents, owed_cents) VALUES ('e1', 'p2', 'remainder', 5, 0);`);
  });
  it("is refused on category_share and schedule_share", () => {
    const db = freshDb();
    household(db);
    rejects(db, `INSERT INTO category_share (category_id, party_id, rule) VALUES ('c1', 'p1', 'remainder');`);
    run(db, `INSERT INTO schedule (id, household_id, description, amount_cents, payer_party_id, category_id, day_of_month, first_due_date, post_from, end_kind, created_at, updated_at)
      VALUES ('s1', 'h1', 'Cleaning', 12000, 'p1', 'c1', 5, '2026-01-05', '2026-01-05', 'none', 'x', 'x');`);
    rejects(db, `INSERT INTO schedule_share (schedule_id, party_id, rule) VALUES ('s1', 'p1', 'remainder');`);
  });
});

describe("entry checks", () => {
  const entry = (id: string, cols: string, vals: string, kind = "expense", status = "confirmed", channel = "ui") =>
    `INSERT INTO entry (id, household_id, kind, status, payer_party_id, date, amount_cents, description, created_channel, created_at, updated_at${cols ? ", " + cols : ""})
     VALUES ('${id}', 'h1', '${kind}', '${status}', 'p1', '2026-01-05', 1000, 'x', '${channel}', 'x', 'x'${vals ? ", " + vals : ""});`;
  const settlement = (cols: string, vals: string) => entry("e1", "payee_party_id" + (cols ? ", " + cols : ""), "'p2'" + (vals ? ", " + vals : ""), "settlement");
  const sched = `INSERT INTO schedule (id, household_id, description, amount_cents, payer_party_id, category_id, day_of_month, first_due_date, post_from, end_kind, created_at, updated_at)
      VALUES ('s1', 'h1', 'Cleaning', 12000, 'p1', 'c1', 5, '2026-01-05', '2026-01-05', 'none', 'x', 'x');`;
  const fresh = () => { const db = freshDb(); household(db); run(db, sched); return db; };

  it("keeps Settlement-only columns off an Expense", () => {
    const db = fresh();
    run(db, entry("e1", "", ""));
    rejects(db, entry("e2", "payee_party_id", "'p2'"));
    rejects(db, entry("e3", "settlement_method", "'venmo'"));
  });
  it("keeps Expense-only columns off a Settlement", () => {
    const db = fresh();
    run(db, settlement("settlement_method", "'venmo'"));
    for (const [c, v] of [["category_id", "'c1'"], ["schedule_id", "'s1'"], ["due_date", "'2026-01-05'"]] as const) {
      rejects(db, settlement(c, v).replace("'e1'", "'e9'"));
    }
  });
  it("checks status", () => {
    const db = fresh();
    run(db, entry("e1", "", "", "expense", "draft"));
    rejects(db, entry("e2", "", "", "expense", "pending"));
  });
  it("checks created_channel", () => {
    const db = fresh();
    run(db, entry("e1", "", "", "expense", "confirmed", "mcp"));
    rejects(db, entry("e2", "", "", "expense", "confirmed", "fax"));
  });
  it("checks settlement_method", () => {
    const db = fresh();
    run(db, settlement("settlement_method", "'zelle'"));
    rejects(db, settlement("settlement_method", "'bitcoin'").replace("'e1'", "'e2'"));
  });
  it("needs a Schedule for a due date", () => {
    const db = fresh();
    run(db, entry("e1", "schedule_id, due_date", "'s1', '2026-01-05'"));
    rejects(db, entry("e2", "due_date", "'2026-02-05'"));
  });
  it("keeps confirmation off a Draft", () => {
    const db = fresh();
    run(db, `INSERT INTO person (id, household_id, party_id, display_name, created_at) VALUES ('u1', 'h1', 'p1', 'Alex', 'x');`);
    run(db, entry("e1", "confirmed_at, confirmed_by_person_id", "'x', 'u1'"));
    rejects(db, entry("e2", "confirmed_at", "'x'", "expense", "draft"));
    rejects(db, entry("e3", "confirmed_by_person_id", "'u1'", "expense", "draft"));
    run(db, entry("e4", "", "", "expense", "draft"));
  });
});

describe("share and schedule checks", () => {
  const sql2 = (endKind: string, cols = "", vals = "") =>
    `INSERT INTO schedule (id, household_id, description, amount_cents, payer_party_id, category_id, day_of_month, first_due_date, post_from, end_kind, created_at, updated_at${cols ? ", " + cols : ""})
     VALUES ('s1', 'h1', 'Cleaning', 12000, 'p1', 'c1', 5, '2026-01-05', '2026-01-05', '${endKind}', 'x', 'x'${vals ? ", " + vals : ""});`;

  it("rejects negative owed_cents on a Share", () => {
    const db = freshDb();
    household(db);
    run(db, expenseSql("e1"));
    run(db, `INSERT INTO share (entry_id, party_id, rule, owed_cents) VALUES ('e1', 'p1', 'remainder', 0);`);
    rejects(db, `INSERT INTO share (entry_id, party_id, rule, owed_cents) VALUES ('e1', 'p2', 'remainder', -1);`);
  });
  it("rejects a non-positive Schedule amount", () => {
    const db = freshDb();
    household(db);
    rejects(db, sql2("none").replace("12000", "0"));
    run(db, sql2("none"));
  });
  describe("end kind fields", () => {
    const ok: [string, string, string, string][] = [
      ["none", "none", "", ""],
      ["count", "count", "end_count", "3"],
      ["date", "date", "end_date", "'2026-12-05'"],
      ["total", "total", "end_total_cents", "50000"],
    ];
    it.each(ok)("accepts %s", (_n, kind, cols, vals) => {
      const db = freshDb();
      household(db);
      run(db, sql2(kind, cols, vals));
    });
    it.each([
      ["none with a count", "none", "end_count", "3"],
      ["none with a date", "none", "end_date", "'2026-12-05'"],
      ["none with a total", "none", "end_total_cents", "5"],
      ["count without a count", "count", "", ""],
      ["count of zero", "count", "end_count", "0"],
      ["count with a date", "count", "end_count, end_date", "3, '2026-12-05'"],
      ["date without a date", "date", "", ""],
      ["date with a total", "date", "end_date, end_total_cents", "'2026-12-05', 5"],
      ["total without a total", "total", "", ""],
      ["total of zero", "total", "end_total_cents", "0"],
      ["total with a count", "total", "end_total_cents, end_count", "5, 2"],
    ])("rejects %s", (_n, kind, cols, vals) => {
      const db = freshDb();
      household(db);
      rejects(db, sql2(kind, cols, vals));
    });
  });
});

describe("history and note enums", () => {
  const hist = (kind: string, action: string, channel: string) =>
    `INSERT INTO history (id, household_id, subject_kind, subject_id, action, channel, at) VALUES ('x1', 'h1', '${kind}', 's', '${action}', '${channel}', 'x');`;
  it("checks history subject_kind, action and channel", () => {
    const db = freshDb();
    household(db);
    run(db, hist("entry", "create", "ui"));
    run(db, `DELETE FROM history;`);
    rejects(db, hist("person", "create", "ui"));
    rejects(db, hist("entry", "explode", "ui"));
    rejects(db, hist("entry", "create", "fax"));
  });
  it("checks note channel", () => {
    const db = freshDb();
    household(db);
    run(db, `INSERT INTO person (id, household_id, party_id, display_name, created_at) VALUES ('u1', 'h1', 'p1', 'Alex', 'x');`);
    run(db, expenseSql("e1"));
    const note = (id: string, ch: string) => `INSERT INTO note (id, entry_id, author_person_id, channel, body, created_at) VALUES ('${id}', 'e1', 'u1', '${ch}', 'b', 'x');`;
    run(db, note("n1", "mcp"));
    rejects(db, note("n2", "fax"));
  });
});

describe("other checks", () => {
  it("rejects a non-positive Entry amount, an unknown kind and a Settlement without a payee", () => {
    const db = freshDb();
    household(db);
    rejects(db, expenseSql("e1").replace("1000", "0"));
    rejects(db, expenseSql("e1").replace("'expense'", "'gift'"));
    rejects(db, expenseSql("e1").replace("'expense'", "'settlement'"));
  });

  it("accepts a Settlement with a different payee, rejects the same Party", () => {
    const db = freshDb();
    household(db);
    const s = (payee: string) => expenseSql("e1").replace("'expense'", "'settlement'").replace("VALUES ('e1'", `VALUES ('e1'`).replace("deleted_at, schedule_id, due_date)", "deleted_at, schedule_id, due_date, payee_party_id)").replace(/NULL\);$/, `NULL, '${payee}');`);
    rejects(db, s("p1"));
    run(db, s("p2"));
  });

  it("rejects a Schedule day outside 1 to 28 and an unknown end kind", () => {
    const db = freshDb();
    household(db);
    const sched = (day: number, end: string) =>
      `INSERT INTO schedule (id, household_id, description, amount_cents, payer_party_id, category_id, day_of_month, first_due_date, post_from, end_kind, created_at, updated_at)
       VALUES ('s1', 'h1', 'Cleaning', 12000, 'p1', 'c1', ${day}, '2026-01-05', '2026-01-05', '${end}', 'x', 'x');`;
    rejects(db, sched(0, "none"));
    rejects(db, sched(29, "none"));
    rejects(db, sched(5, "forever"));
    run(db, sched(28, "none"));
  });

  it("rejects a Person text size outside 0 to 3", () => {
    const db = freshDb();
    household(db);
    const person = (size: number) => `INSERT INTO person (id, household_id, party_id, display_name, text_size, created_at) VALUES ('u1', 'h1', 'p1', 'Alex', ${size}, 'x');`;
    rejects(db, person(4));
    run(db, person(3));
  });

  it("rejects an unknown Invite kind", () => {
    const db = freshDb();
    household(db);
    const invite = (kind: string) => `INSERT INTO invite (id, token_hash, household_id, party_id, display_name, kind, expires_at) VALUES ('i1', 'h', 'h1', 'p1', 'Alex', '${kind}', 'x');`;
    rejects(db, invite("magic"));
    run(db, invite("invite"));
  });
});
