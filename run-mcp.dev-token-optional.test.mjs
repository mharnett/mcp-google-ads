// ============================================
// run-mcp.sh starts without a developer token.
// ============================================
// Google sunset developer tokens on 2026-09-09; the server no longer needs
// one. run-mcp.sh used to list GOOGLE_ADS_DEVELOPER_TOKEN in its fail-fast
// loop, so deleting the retired Keychain item would have stopped every
// session with "[FATAL] GOOGLE_ADS_DEVELOPER_TOKEN is empty".
//
// Stubs only: a `python3` that resolves the hermetic keychain_get.sh fixture,
// a `security` that answers "item not found" (exit 44) for the developer token
// and a fake value for everything else, and a `node` that prints what it was
// given instead of starting a server. Nothing reaches the real Keychain.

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
  binDir = mkdtempSync(path.join(tmpdir(), "run-mcp-devtoken-bin-"));
  writeFileSync(path.join(binDir, "python3"), `#!/bin/bash\necho "${FIXTURE_HELPER}"\n`);
  writeFileSync(
    path.join(binDir, "security"),
    `#!/bin/bash
service=""
while [ $# -gt 0 ]; do
  case "$1" in
    -s) service="$2"; shift 2;;
    *) shift;;
  esac
done
if [ "$service" = "GOOGLE_ADS_DEVELOPER_TOKEN" ] && [ -n "$NO_DEV_TOKEN" ]; then
  echo "security: SecKeychainSearchCopyNext: The specified item could not be found in the keychain." >&2
  exit 44
fi
echo "stub-value-for-$service"
`,
  );
  writeFileSync(
    path.join(binDir, "node"),
    `#!/bin/bash\necho "started dev=[\${GOOGLE_ADS_DEVELOPER_TOKEN-UNSET}] refresh=[$GOOGLE_ADS_REFRESH_TOKEN]"\n`,
  );
  for (const f of ["python3", "security", "node"]) chmodSync(path.join(binDir, f), 0o755);
});

afterAll(() => {
  rmSync(binDir, { recursive: true, force: true });
});

function run(extraEnv) {
  const env = { ...process.env, PATH: `${binDir}:${process.env.PATH}`, ...extraEnv };
  delete env.GOOGLE_ADS_MCP_WRITE;
  delete env.GOOGLE_ADS_DEVELOPER_TOKEN;
  return spawnSync("bash", [SCRIPT], { env, encoding: "utf8" });
}

describe.skipIf(process.platform === "win32")("run-mcp.sh and the developer token", () => {
  it("starts the server when the developer-token Keychain item is missing", () => {
    const r = run({ NO_DEV_TOKEN: "1" });
    expect(r.stderr).not.toMatch(/\[FATAL\]/);
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe(
      "started dev=[UNSET] refresh=[stub-value-for-GOOGLE_ADS_REFRESH_TOKEN]",
    );
  });

  it("still passes the token through while the item exists", () => {
    const r = run({});
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe(
      "started dev=[stub-value-for-GOOGLE_ADS_DEVELOPER_TOKEN] refresh=[stub-value-for-GOOGLE_ADS_REFRESH_TOKEN]",
    );
  });

  it("still fails fast when a required credential is missing", () => {
    const r = spawnSync(
      "bash",
      ["-c", `security() { return 44; }; export -f security; exec bash "${SCRIPT}"`],
      { env: { ...process.env, PATH: `${binDir}:${process.env.PATH}` }, encoding: "utf8" },
    );
    expect(r.stderr).toMatch(/\[FATAL\] GOOGLE_ADS_CLIENT_ID is empty/);
    expect(r.status).toBe(1);
  });
});
