import { seedFile } from "../src/seed";

// A dev fixture only: it never reads DATABASE_PATH, so it cannot touch a real database.
const path = process.env.SEED_DATABASE_PATH ?? ".data/household.db";
seedFile(path, { reset: process.argv.includes("--reset") });
console.log(`Seeded a made-up Household into ${path}`);
