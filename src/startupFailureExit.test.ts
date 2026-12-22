/**
 * A startup failure exits non-zero, after its log line is written.
 *
 * main()'s catch used to log the error and nothing else. The process then
 * exited 0, or did not exit at all if something kept the event loop alive, so
 * a supervisor could not tell a crash from a normal shutdown.
 *
 * The failure is injected in the stdio transport. A missing setting does not
 * reach that catch: the startup auth check reports it and the server runs on.
 *
 * Containment: the child gets a fixed env (a throwaway HOME, no credentials),
 * not this process's, and networkJail.mjs refuses any connection that is not
 * loopback.
 */

import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(REPO_ROOT, "dist");
const DIST_INDEX = path.join(DIST, "index.js");
const NETWORK_JAIL = path.join(REPO_ROOT, "tests", "helpers", "networkJail.mjs");
const EXIT_WITHIN_MS = 10_000;

// StdioServerTransport.start() subscribes to stdin, so this rejects the transport start in main().
const FAIL_STARTUP = `
const on = process.stdin.on;
process.stdin.on = function (event, ...rest) {
  if (event === "data") throw new Error("injected startup failure");
  return on.call(this, event, ...rest);
};
`;
const HOLD_EVENT_LOOP = `setInterval(() => {}, 1_000);\n`;

let home: string;

beforeAll(() => {
  if (!existsSync(DIST_INDEX)) throw new Error(`${DIST_INDEX} is missing: run \`npm test\`, which builds first`);
  home = mkdtempSync(path.join(tmpdir(), "startup-failure-"));
});

afterAll(() => {
  if (home) rmSync(home, { recursive: true, force: true });
});

/** Runs the server with `preloadSource` loaded first. `code` is null if it had to be killed. */
function runServer(name: string, preloadSource: string): Promise<{ code: number | null; stderr: string }> {
  const preload = path.join(home, `${name}.mjs`);
  writeFileSync(preload, preloadSource);

  const env: Record<string, string> = {};
  // process.env lookups are case-insensitive on Windows, so these two cover it.
  for (const key of ["PATH", "SystemRoot"]) if (process.env[key]) env[key] = process.env[key]!;
  Object.assign(env, {
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_CACHE_HOME: path.join(home, ".cache"),
    LOCALAPPDATA: path.join(home, "AppData"),
    MCP_DISABLE_UPDATE_CHECK: "1",
    MCP_TEST_JAIL_ROOT: DIST,
    MCP_TEST_JAIL_LOG: path.join(home, `${name}.jsonl`),
  });

  return new Promise((resolve, reject) => {
    const imports = [NETWORK_JAIL, preload].flatMap((file) => ["--import", pathToFileURL(file).href]);
    const proc = spawn(process.execPath, [...imports, DIST_INDEX], { cwd: home, env, stdio: ["pipe", "pipe", "pipe"] });
    proc.stdin.on("error", () => {});
    proc.stdout.resume();
    let stderr = "";
    proc.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    const killTimer = setTimeout(() => proc.kill("SIGKILL"), EXIT_WITHIN_MS);
    proc.once("error", reject);
    // "close", not "exit": stderr has been read to the end by then.
    proc.once("close", (code) => {
      clearTimeout(killTimer);
      resolve({ code, stderr });
    });
  });
}

describe("a startup failure", () => {
  it.each([
    ["exits 1 after logging the error", "idle", FAIL_STARTUP],
    ["exits 1 even when an open handle keeps the event loop alive", "held", FAIL_STARTUP + HOLD_EVENT_LOOP],
  ])("%s", async (_title, name, preloadSource) => {
    const { code, stderr } = await runServer(name, preloadSource);

    // The server got as far as the injected failure, and the log line flushed.
    expect(stderr).toContain("Fatal startup error");
    expect(stderr).toContain("injected startup failure");
    expect(code, `stderr:\n${stderr}`).toBe(1);
  }, EXIT_WITHIN_MS + 10_000);
});
