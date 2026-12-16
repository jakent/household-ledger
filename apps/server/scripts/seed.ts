import { existsSync, rmSync } from "node:fs";
import { openDb } from "../src/db/client";
import { seedHousehold } from "../src/seed";

const path = process.env.DATABASE_PATH ?? ".data/household.db";
for (const f of [path, `${path}-wal`, `${path}-shm`]) if (existsSync(f)) rmSync(f);
const db = openDb(path);
seedHousehold(db);
db.$client.close();
console.log(`Seeded a made-up Household into ${path}`);
