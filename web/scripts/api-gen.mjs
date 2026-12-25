// Regenerates src/api/generated from ../api/openapi.json. Deterministic: the folder is emptied first, so a
// removed endpoint also removes its file.
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const web = resolve(fileURLToPath(import.meta.url), "../..");
rmSync(resolve(web, "src/api/generated"), { recursive: true, force: true });

const run = spawnSync("npx", ["orval", "--config", "orval.config.ts"], { cwd: web, stdio: "inherit" });
process.exit(run.status ?? 1);
