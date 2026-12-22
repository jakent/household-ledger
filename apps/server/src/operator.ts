import { parseArgs } from "node:util";
import { createAuth } from "./auth";
import { generateToken, hashToken } from "./auth/tokens";
import type { Config } from "./config";
import { createHousehold, householdExists } from "./db/bootstrap";
import type { Db } from "./db/client";
import { LedgerError } from "./errors";
import { importSplitwise, linkSchedule, undoImport } from "./import/run";

export interface OperatorDeps {
  db: Db;
  config: Config;
  now?: () => number;
}

const USAGE = `Usage:
  operator create-household --name <name> --time-zone <IANA zone> --party <name> --party <name>
  operator recovery-link <person-id>
  operator deactivate <person-id>
  operator import-splitwise <export.csv> --map <mapping.json> [--commit]
  operator undo-import
  operator link-schedule <schedule-id> --description <text> [--commit]
  operator backup-token`;

const bad = (message: string) => new LedgerError("invalid_input", `${message}\n${USAGE}`);

/** The operator's commands (docs/spec/auth.md): runs one and returns what to print. Refusals are thrown as `LedgerError`. */
export function runOperator(argv: string[], { db, config, now = Date.now }: OperatorDeps): string {
  const [command, ...rest] = argv;
  const auth = () => createAuth({ db, config, now });
  switch (command) {
    case "create-household": {
      const { values } = parseArgs({ args: rest, options: { name: { type: "string" }, "time-zone": { type: "string" }, party: { type: "string", multiple: true } }, strict: true });
      const name = values.name?.trim();
      const timeZone = values["time-zone"];
      const parties = (values.party ?? []).map((p) => p.trim()).filter(Boolean);
      if (!name) throw bad("--name is required.");
      if (!timeZone || !isTimeZone(timeZone)) throw bad("--time-zone must be an IANA zone such as America/New_York.");
      if (parties.length < 2 || new Set(parties).size !== parties.length) throw bad("Give at least two different --party names.");
      if (householdExists(db)) throw new LedgerError("already_set_up", "A Household already exists in this database.");
      createHousehold(db, { name, timeZone, parties: parties.map((p) => ({ name: p, people: [] })), now: new Date(now()).toISOString() });
      return `Created Household "${name}" with Parties ${parties.join(", ")}. The first Person registers with the setup token at ${config.origin}.`;
    }
    case "recovery-link": {
      const [personId] = rest;
      if (!personId) throw bad("A person id is required.");
      const { link, expiresAt } = auth().accounts.operatorRecoveryLink(personId);
      return `${link}\nSingle use; expires ${expiresAt}.`;
    }
    case "deactivate": {
      const [personId] = rest;
      if (!personId) throw bad("A person id is required.");
      auth().accounts.deactivate(personId);
      return `Deactivated ${personId}: sessions, passkeys and agent tokens revoked.`;
    }
    case "import-splitwise": {
      const { values, positionals } = parseArgs({ args: rest, options: { map: { type: "string" }, commit: { type: "boolean" } }, allowPositionals: true, strict: true });
      if (positionals.length !== 1) throw bad("One export.csv path is required.");
      if (!values.map) throw bad("--map <mapping.json> is required.");
      return importSplitwise(db, { csvPath: positionals[0]!, mappingPath: values.map, commit: !!values.commit });
    }
    case "link-schedule": {
      const { values, positionals } = parseArgs({ args: rest, options: { description: { type: "string" }, commit: { type: "boolean" } }, allowPositionals: true, strict: true });
      if (positionals.length !== 1) throw bad("A schedule id is required.");
      if (!values.description?.trim()) throw bad("--description <text> is required.");
      return linkSchedule(db, { scheduleId: positionals[0]!, text: values.description, commit: !!values.commit });
    }
    case "undo-import":
      return undoImport(db);
    case "backup-token": {
      // Stores nothing: the hash goes in the env file, the token in the backup job's secrets (docs/spec/auth.md § Backup token).
      const token = generateToken();
      return [
        `token: ${token}`,
        `BACKUP_TOKEN_SHA256=${hashToken(token)}`,
        "",
        "Put the BACKUP_TOKEN_SHA256 line in the env file and restart the app; give the token to the nightly Snapshot job. Shown once.",
      ].join("\n");
    }
    default:
      throw bad(command ? `Unknown command ${command}.` : "A command is required.");
  }
}

function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
