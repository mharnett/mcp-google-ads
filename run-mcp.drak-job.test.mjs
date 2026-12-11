// ============================================
// run-mcp.sh names the MCP in the request log.
// ============================================
// src/requestLog.ts logs `caller` as DRAK_JOB, else the script name, which for
// this server is the generic `index.js`. quality-control's unregistered-writer
// alert (cron/write_log_silence_check.py) keys its allowlist on (lib, caller),
// so run-mcp.sh exports DRAK_JOB=google-ads-mcp. Always, not as a default: a
// Claude session launched by a job that set its own DRAK_JOB must still log
// the MCP's writes as the MCP.
//
// Same stub-PATH approach as run-mcp.override-webhook.test.mjs: a fake
// `security` answers every Keychain lookup, a fake `python3` resolves the
// helper to tests/fixtures/keychain_get.sh, and a fake `node` prints DRAK_JOB
// instead of starting a server.

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "child_process";
import { fileURLToPath } from "url";
import { mkdtempSync, writeFileSync, chmodSync, rmSync } from "fs";
import { tmpdir } from "os";
import path from "path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(__dirname, "run-mcp.sh");
const FIXTURE_HELPER = path.join(__dirname, "tests", "fixtures", "keychain_get.sh");

let binDir;

beforeAll(() => {
  binDir = mkdtempSync(path.join(tmpdir(), "run-mcp-drak-job-stub-bin-"));
  writeFileSync(path.join(binDir, "python3"), `#!/bin/bash\necho "${FIXTURE_HELPER}"\n`);
  writeFileSync(path.join(binDir, "security"), `#!/bin/bash\necho "stub-value"\n`);
  writeFileSync(path.join(binDir, "node"), `#!/bin/bash\necho "drak_job=[$DRAK_JOB]"\n`);
  for (const f of ["python3", "security", "node"]) chmodSync(path.join(binDir, f), 0o755);
});

afterAll(() => {
  rmSync(binDir, { recursive: true, force: true });
});

function run(extraEnv = {}) {
  const env = { ...process.env, PATH: `${binDir}:${process.env.PATH}` };
  delete env.DRAK_JOB;
  return spawnSync("bash", [SCRIPT], { env: { ...env, ...extraEnv }, encoding: "utf8" });
}

describe("run-mcp.sh DRAK_JOB", () => {
  it("launches the server as google-ads-mcp", () => {
    const r = run();
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe("drak_job=[google-ads-mcp]");
  });

  it("names the MCP even when the launching session set its own DRAK_JOB", () => {
    const r = run({ DRAK_JOB: "code-task-lane" });
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe("drak_job=[google-ads-mcp]");
  });

  it("the write branch is the same MCP", () => {
    const r = run({ GOOGLE_ADS_MCP_WRITE: "true" });
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe("drak_job=[google-ads-mcp]");
  });
});
