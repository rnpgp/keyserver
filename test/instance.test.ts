import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const SCRIPT = join(ROOT, "scripts", "instance-new.mjs");

function runScript(...args: string[]) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { cwd: ROOT, encoding: "utf8" });
}

describe("instance scaffold script", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("writes a validated Wrangler config for the named instance", () => {
    const dir = mkdtempSync(join(tmpdir(), "keyserver-instance-"));
    tempDirs.push(dir);
    const result = runScript("demo-keys", "--dir", dir);
    expect(result.status).toBe(0);
    const configPath = join(dir, "demo-keys", "wrangler.toml");
    expect(existsSync(configPath)).toBe(true);
    const config = readFileSync(configPath, "utf8");
    expect(config).toContain('name = "demo-keys"');
    expect(config).toContain('database_name = "demo-keys"');
    expect(config).not.toContain('name = "rnp-keyserver"');
    expect(config).toContain('binding = "DB"');
    expect(config).toContain('main = "src/index.ts"');
    expect(config).toContain('directory = "./public"');
    expect(config).toContain("migrations_dir = \"migrations\"");
    expect(config).toContain("ALLOW_DEV_TOKENS");
    expect(config).toContain("00000000-0000-0000-0000-000000000000");
    expect(config).not.toMatch(/account_id\s*=/);
    expect(result.stdout).toContain("wrangler d1 create demo-keys");
    expect(result.stdout).toContain("wrangler secret put OPS_TOKEN");
    expect(result.stdout).toContain("docs/deploy.md");
  });

  it("refuses to overwrite an existing instance and rejects invalid names", () => {
    const dir = mkdtempSync(join(tmpdir(), "keyserver-instance-"));
    tempDirs.push(dir);
    const first = runScript("existing", "--dir", dir);
    expect(first.status).toBe(0);
    const configPath = join(dir, "existing", "wrangler.toml");
    const original = readFileSync(configPath, "utf8");
    const second = runScript("existing", "--dir", dir);
    expect(second.status).not.toBe(0);
    expect(second.stderr).toContain("Refusing to overwrite");
    expect(readFileSync(configPath, "utf8")).toBe(original);

    for (const bad of ["Bad_Name", "UPPER", "-leading", "trailing-", "a", "has space"]) {
      const result = runScript(bad, "--dir", dir);
      expect(result.status, bad).not.toBe(0);
      expect(existsSync(join(dir, bad)), bad).toBe(false);
    }

    const help = runScript("--help");
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("Usage: npm run instance:new");

    const missing = runScript();
    expect(missing.status).not.toBe(0);
  });
});
