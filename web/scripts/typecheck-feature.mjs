// Type-checks one folder under src/features plus whatever it imports, and nothing else.
// Usage: npm run typecheck:feature -- <feature-name>
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const web = resolve(fileURLToPath(import.meta.url), "../..");
const features = join(web, "src/features");
const name = process.argv[2];

const available = () =>
  existsSync(features)
    ? readdirSync(features).filter((entry) => statSync(join(features, entry)).isDirectory())
    : [];
const fail = (message) => {
  console.error(message);
  process.exit(1);
};

if (!name)
  fail(`Usage: npm run typecheck:feature -- <feature>\nFeatures: ${available().join(", ") || "(none yet)"}`);
if (!/^[a-z0-9][a-z0-9_-]*$/i.test(name)) fail(`"${name}" is not a feature folder name.`);
const dir = join(features, name);
if (!existsSync(dir) || !statSync(dir).isDirectory()) {
  fail(`There is no feature "${name}" in src/features. Features: ${available().join(", ") || "(none yet)"}`);
}
const hasSource = (current) =>
  readdirSync(current).some((entry) => {
    const path = join(current, entry);
    return statSync(path).isDirectory() ? hasSource(path) : /\.(ts|tsx)$/.test(entry);
  });
if (!hasSource(dir)) fail(`src/features/${name} has no .ts or .tsx files, so there is nothing to check.`);

// A throw-away tsconfig that extends the real one, so every compiler option is shared.
const config = join(web, `tsconfig.feature-${name}.tmp.json`);
writeFileSync(
  config,
  JSON.stringify({
    extends: "./tsconfig.json",
    include: [`src/features/${name}`, "src/vite-env.d.ts", "src/test/setup.ts"],
  }),
);
let status = 1;
try {
  status = spawnSync("npx", ["tsc", "-p", config], { cwd: web, stdio: "inherit" }).status ?? 1;
} finally {
  rmSync(config, { force: true });
}
if (status === 0) console.log(`src/features/${name}: no type errors.`);
process.exit(status);
