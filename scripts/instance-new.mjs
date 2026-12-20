#!/usr/bin/env node
// Scaffolds a self-hosted keyserver instance Wrangler config from
// wrangler.example.toml. Refuses to overwrite an existing config.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/;

function usage() {
  console.log(`Usage: npm run instance:new -- <name> [--dir <directory>]

Creates <directory>/<name>/wrangler.toml from wrangler.example.toml.
The default directory is ./instances (gitignored).`);
}

function fail(message) {
  console.error(`instance:new: ${message}`);
  process.exit(1);
}

const args = process.argv.slice(2);
let name = null;
let dir = null;

for (let index = 0; index < args.length; index++) {
  const arg = args[index];
  if (arg === "--help" || arg === "-h") {
    usage();
    process.exit(0);
  }
  if (arg === "--dir") {
    const value = args[index + 1];
    if (!value) fail("--dir needs a directory value.");
    dir = value;
    index++;
    continue;
  }
  if (arg.startsWith("-")) fail(`Unknown option: ${arg}`);
  if (name === null) name = arg;
  else fail(`Unexpected argument: ${arg}`);
}

if (name === null) {
  usage();
  process.exit(1);
}
if (!NAME_PATTERN.test(name)) {
  fail("Instance name must be 2-63 characters: lowercase letters, digits, and hyphens (no leading/trailing hyphen).");
}

const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const templatePath = join(repoRoot, "wrangler.example.toml");
if (!existsSync(templatePath)) {
  fail(`Template not found at ${templatePath}.`);
}
const template = readFileSync(templatePath, "utf8");
const outputBase = dir === null ? join(repoRoot, "instances") : resolve(process.cwd(), dir);
const targetDir = join(outputBase, name);
const targetPath = join(targetDir, "wrangler.toml");

if (existsSync(targetPath)) {
  fail(`Refusing to overwrite existing ${targetPath}.`);
}

const config = template
  .replace(/^name = "rnp-keyserver"$/m, `name = "${name}"`)
  .replace(/^database_name = "rnp-keyserver"$/m, `database_name = "${name}"`);

mkdirSync(targetDir, { recursive: true });
writeFileSync(targetPath, config, { flag: "wx", encoding: "utf8" });

const shown = relative(process.cwd(), targetPath) || targetPath;
console.log(`Created ${shown}`);
console.log(`
Next steps:
  1. Create the D1 database:
       wrangler d1 create ${name}
     Paste the printed database_id into ${shown}.
  2. Apply migrations:
       wrangler d1 migrations apply ${name} --remote --config ${shown}
  3. Store the operator token as a secret (never in the config file):
       wrangler secret put OPS_TOKEN --config ${shown}
  4. Optional: configure EMAIL_FROM and the EMAIL send_email binding for
     verification mail. Do not set ALLOW_DEV_TOKENS in production.
  5. Deploy:
       wrangler deploy --config ${shown}

See docs/deploy.md for the full guide.`);
