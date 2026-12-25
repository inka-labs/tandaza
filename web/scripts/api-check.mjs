// Fails when src/api/generated differs from what `npm run api:gen` would produce now. Generates into a scratch
// copy under node_modules/.cache and compares; the working tree is never touched.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const web = resolve(fileURLToPath(import.meta.url), "../..");
const scratch = join(web, "node_modules/.cache/tandaza-api-check");
rmSync(scratch, { recursive: true, force: true });
mkdirSync(join(scratch, "src/api"), { recursive: true });
// The generated files import these by relative path, so the scratch copy needs the same layout.
for (const file of ["http.ts", "params.ts"])
  cpSync(join(web, "src/api", file), join(scratch, "src/api", file));

const run = spawnSync("npx", ["orval", "--config", "orval.config.ts", "--log-level", "error"], {
  cwd: web,
  stdio: ["ignore", "ignore", "inherit"],
  env: { ...process.env, TANDAZA_API_ROOT: scratch },
});
if (run.status !== 0) {
  console.error("api:check could not run orval; see the error above.");
  process.exit(1);
}

function files(dir) {
  if (!existsSync(dir)) return new Map();
  const found = new Map();
  const walk = (current) => {
    for (const name of readdirSync(current)) {
      const path = join(current, name);
      if (statSync(path).isDirectory()) walk(path);
      else found.set(relative(dir, path), readFileSync(path, "utf8"));
    }
  };
  walk(dir);
  return found;
}

const expected = files(join(scratch, "src/api/generated"));
const actual = files(join(web, "src/api/generated"));
rmSync(scratch, { recursive: true, force: true });

const problems = [];
for (const [name, text] of expected) {
  if (!actual.has(name)) problems.push(`missing:  ${name}`);
  else if (actual.get(name) !== text) problems.push(`changed:  ${name}`);
}
for (const name of actual.keys()) if (!expected.has(name)) problems.push(`stale:    ${name}`);

if (expected.size === 0) problems.push("orval produced no files");
if (problems.length > 0) {
  console.error(
    `src/api/generated is out of date with ../api/openapi.json (${problems.length} files differ):`,
  );
  for (const line of problems.slice(0, 20)) console.error(`  ${line}`);
  if (problems.length > 20) console.error(`  ... and ${problems.length - 20} more`);
  console.error("Run `npm run api:gen` and commit the result.");
  process.exit(1);
}
console.log(`src/api/generated is up to date (${expected.size} files).`);
