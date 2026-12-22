import { z } from "zod";

/** Per-deployment configuration, read from the environment (docs/spec/server.md § Config). */
const Env = z.object({
  DATABASE_PATH: z.string().min(1),
  PORT: z.coerce.number().int().positive().default(8080),
  /** The one origin the app is served from, e.g. https://ledger.example.com; also the WebAuthn origin. */
  ORIGIN: z.url(),
  /** WebAuthn relying-party id: defaults to ORIGIN's hostname; may be a parent domain of it. */
  RP_ID: z.string().min(1).optional(),
  /** Registers the first Person of a fresh Household. Unused once a Person exists. */
  SETUP_TOKEN: z.string().min(16).optional(),
  /** Directory of the built web app. Absent in dev (Vite serves it). */
  WEB_DIST: z.string().min(1).optional(),
  MIGRATIONS_DIR: z.string().min(1).optional(),
  /** SHA-256 (hex) of the backup token that opens GET /backup/snapshot; unset, the route is a 404 (docs/spec/auth.md § Backup token). */
  BACKUP_TOKEN_SHA256: z.string().regex(/^[0-9a-f]{64}$/, "must be 64 lowercase hex characters").optional(),
  NODE_ENV: z.string().optional(),
});

export interface Config {
  databasePath: string;
  port: number;
  origin: string;
  rpId: string;
  /** Cookies get `Secure` everywhere except plain-http localhost. */
  secureCookies: boolean;
  setupToken: string | undefined;
  webDist: string | undefined;
  migrationsDir: string | undefined;
  backupTokenSha256: string | undefined;
}

/** Validates `env` (injectable for tests). Errors name the wrong settings, never their values. */
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = Env.safeParse(env);
  const problems = parsed.success ? [] : parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
  if (parsed.success) {
    const { hostname } = new URL(parsed.data.ORIGIN);
    const rp = parsed.data.RP_ID;
    // In production nothing is guessed: the relying party and the setup token are named outright.
    if (parsed.data.NODE_ENV === "production") {
      if (!rp) problems.push("RP_ID: required in production");
      if (!parsed.data.SETUP_TOKEN) problems.push("SETUP_TOKEN: required in production");
    }
    if (rp && hostname !== rp && !hostname.endsWith(`.${rp}`)) problems.push("RP_ID: must be ORIGIN's hostname or a parent domain of it");
  }
  if (!parsed.success || problems.length) throw new Error(`Invalid configuration:\n  ${problems.join("\n  ")}`);
  const e = parsed.data;
  const url = new URL(e.ORIGIN);
  return {
    databasePath: e.DATABASE_PATH,
    port: e.PORT,
    origin: url.origin,
    rpId: e.RP_ID ?? url.hostname,
    secureCookies: !(url.protocol === "http:" && url.hostname === "localhost"),
    setupToken: e.SETUP_TOKEN,
    webDist: e.WEB_DIST,
    migrationsDir: e.MIGRATIONS_DIR,
    backupTokenSha256: e.BACKUP_TOKEN_SHA256,
  };
}
