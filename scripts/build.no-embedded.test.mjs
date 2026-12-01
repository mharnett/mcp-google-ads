// ============================================
// The build bakes no OAuth client, secret or developer token into dist/,
// even when EMBEDDED_* values sit in the build environment (a stale GitHub
// secret, an old shell). Builds in a throwaway copy so this checkout's dist/,
// which `npm publish` packs, is never touched.
//
// Also covers scripts/check-no-embedded-client.mjs, the prepublishOnly gate
// that refuses to publish a package whose files hold a real-looking client.
// ============================================

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "child_process";
import { cpSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, existsSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { fileURLToPath } from "url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GATE = path.join(REPO, "scripts", "check-no-embedded-client.mjs");

// Fake values, split so secret scanners don't read them as real.
const FAKE_CLIENT_ID = "987654321098-" + "buildtestbuildtestbuild.apps.googleusercontent.com";
const FAKE_CLIENT_SECRET = "GOCSPX" + "-buildtestbuildtestbuild";
const FAKE_DEV_TOKEN = "builddevtoken" + "0123456789";

function walk(dir) {
  const out = [];
  for (const e of readdirSync(dir)) {
    const p = path.join(dir, e);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

describe("build with EMBEDDED_* in the environment", () => {
  let tmp;
  let dist;

  beforeAll(() => {
    // Under node_modules/.cache: module resolution walks up to this repo's
    // node_modules (a symlinked node_modules breaks tsc's declaration emit),
    // and vitest and git both ignore it. Test files are not copied.
    const cacheDir = path.join(REPO, "node_modules", ".cache");
    mkdirSync(cacheDir, { recursive: true });
    tmp = mkdtempSync(path.join(cacheDir, "mcp-gads-build-"));
    for (const f of ["src", "scripts", "tsconfig.json", "package.json"]) {
      cpSync(path.join(REPO, f), path.join(tmp, f), {
        recursive: true,
        filter: (src) => !/\.test\.(ts|mjs)$/.test(src),
      });
    }
    const r = spawnSync(process.execPath, ["scripts/build.mjs"], {
      cwd: tmp,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${path.join(REPO, "node_modules", ".bin")}${path.delimiter}${process.env.PATH}`,
        EMBEDDED_CLIENT_ID: FAKE_CLIENT_ID,
        EMBEDDED_CLIENT_SECRET: FAKE_CLIENT_SECRET,
        EMBEDDED_DEVELOPER_TOKEN: FAKE_DEV_TOKEN,
      },
      timeout: 120_000,
    });
    if (r.status !== 0) throw new Error(`build failed: ${r.stderr}`);
    dist = path.join(tmp, "dist");
  }, 150_000);

  afterAll(() => {
    if (tmp && existsSync(tmp)) rmSync(tmp, { recursive: true, force: true });
  });

  it("writes none of the three values into any dist file", () => {
    const hits = walk(dist).filter((f) => {
      const text = readFileSync(f, "utf8");
      return [FAKE_CLIENT_ID, FAKE_CLIENT_SECRET, FAKE_DEV_TOKEN].some((v) => text.includes(v));
    });
    expect(hits).toEqual([]);
  });

  it("ships no embedded-secrets module", () => {
    expect(walk(dist).filter((f) => /embedded-secrets/.test(f))).toEqual([]);
  });

  it("passes the publish gate", () => {
    const r = spawnSync(process.execPath, [GATE, dist], { encoding: "utf8" });
    expect(r.status).toBe(0);
  });
});

describe("check-no-embedded-client.mjs (prepublishOnly gate)", () => {
  let tmp;

  beforeAll(() => {
    tmp = mkdtempSync(path.join(tmpdir(), "mcp-gads-gate-"));
  });

  afterAll(() => {
    if (tmp && existsSync(tmp)) rmSync(tmp, { recursive: true, force: true });
  });

  const gate = (...targets) => spawnSync(process.execPath, [GATE, ...targets], { encoding: "utf8" });

  it("fails on a file holding a real-looking OAuth client id, and names the file", () => {
    const dir = path.join(tmp, "with-id");
    mkdirSync(dir);
    writeFileSync(path.join(dir, "a.js"), `export const id = "${FAKE_CLIENT_ID}";\n`);
    const r = gate(dir);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("a.js");
    expect(r.stderr).not.toContain(FAKE_CLIENT_ID);
  });

  it("fails on a file holding a client secret", () => {
    const dir = path.join(tmp, "with-secret");
    mkdirSync(dir);
    writeFileSync(path.join(dir, "b.js"), `const s = "${FAKE_CLIENT_SECRET}";\n`);
    expect(gate(dir).status).toBe(1);
  });

  it("passes on placeholders such as YOUR_CLIENT_ID.apps.googleusercontent.com", () => {
    const dir = path.join(tmp, "clean");
    mkdirSync(dir);
    writeFileSync(path.join(dir, "c.json"), `{"client_id": "YOUR_CLIENT_ID.apps.googleusercontent.com"}\n`);
    expect(gate(dir).status).toBe(0);
  });

  it("fails when EMBEDDED_* is set in the publishing environment", () => {
    const dir = path.join(tmp, "clean-env");
    mkdirSync(dir);
    const r = spawnSync(process.execPath, [GATE, dir], {
      encoding: "utf8",
      env: { ...process.env, EMBEDDED_CLIENT_ID: "anything" },
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("EMBEDDED_CLIENT_ID");
  });

  it("scans the packed files by default and passes on this checkout", () => {
    const r = spawnSync(process.execPath, [GATE], { cwd: REPO, encoding: "utf8", env: { ...process.env, EMBEDDED_CLIENT_ID: "", EMBEDDED_CLIENT_SECRET: "", EMBEDDED_DEVELOPER_TOKEN: "" } });
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
  });
});
