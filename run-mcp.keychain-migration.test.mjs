// ============================================
// run-mcp.sh Keychain migration.
// ============================================
// scripts/release.sh read the embedded OAuth client from Keychain until
// 2.0.0; it reads nothing from Keychain now (publish-canonical.guard.test.mjs
// pins that), so only run-mcp.sh is checked here.
//
// run-mcp.sh must source the shared drak_ops keychain_get.sh helper
// (resolved via keychain_shell_helper_path()) instead of shelling out to
// `security find-generic-password` inline. run-mcp.wrapper.test.mjs already
// covers run-mcp.sh's account-selection BEHAVIOR against a stubbed
// `security` and needed no ASSERTION changes -- it only asserts on the
// resolved env var, not on which command produced it. It did need a fake
// `python3` added to its own sandbox (see its own file), since CI runners
// have no real drak_ops install for the HELPER resolution line to find.
// This file adds: (1) the wiring check, and (2) a repo-wide ratchet so no
// tracked .sh file regresses to the inline call.

import { describe, it, expect } from "vitest";
import { execSync } from "child_process";
import { fileURLToPath } from "url";
import { readFileSync } from "fs";
import path from "path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = __dirname;
const RUN_MCP = path.join(REPO_ROOT, "run-mcp.sh");

// Files legitimately allowed to still contain the raw literal, and why --
// an allowance WITH a reason, not a blanket skip, so the set can only
// shrink. tests/fixtures/keychain_get.sh is a hermetic double of the real
// shared helper, which itself contains the literal as its own
// implementation (exactly like the real drak_ops/keychain_get.sh does) --
// this is the one place the string is SUPPOSED to live, not an inline
// caller.
const ALLOWED_LITERAL_FILES = new Set(["tests/fixtures/keychain_get.sh"]);

function sourcesSharedHelper(scriptPath) {
  const text = readFileSync(scriptPath, "utf8");
  return text.includes("keychain_shell_helper_path") && /^source "\$HELPER"/m.test(text);
}

describe("run-mcp.sh sources the shared drak_ops helper", () => {
  it("resolves+sources keychain_get.sh via keychain_shell_helper_path()", () => {
    expect(sourcesSharedHelper(RUN_MCP)).toBe(true);
  });
});

describe("ratchet: no unexcused tracked .sh file still shells out to security find-generic-password", () => {
  it("finds zero unexcused offenders", () => {
    const files = execSync("git ls-files '*.sh'", { cwd: REPO_ROOT, encoding: "utf8" })
      .split("\n")
      .filter(Boolean);
    const offenders = files.filter(
      (rel) =>
        !ALLOWED_LITERAL_FILES.has(rel) &&
        readFileSync(path.join(REPO_ROOT, rel), "utf8").includes("find-generic-password")
    );
    expect(offenders).toEqual([]);
  });
});
