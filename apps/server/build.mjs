// Bundles the server, the operator CLI, the restore check and @hl/shared (TypeScript source) into dist/.
// Every third-party dependency stays external and is loaded from node_modules.
import { readFileSync } from "node:fs";
import { build } from "esbuild";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const external = Object.keys(pkg.dependencies ?? {}).filter((d) => !d.startsWith("@hl/"));

await build({
  entryPoints: { index: "src/index.ts", operator: "src/operator-cli.ts", "restore-check": "src/db/restore-check.ts" },
  outdir: "dist",
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  sourcemap: true,
  external,
});
