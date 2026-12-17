// run-mcp.sh finds a python3 that has drak_ops, not just the first one on PATH
// (a project venv puts its own first). The behaviour lives in the hermetic shell test
// tests/run-mcp-drak-ops-python.test.sh, shared word for word with the other MCP
// repos; this runs it under vitest so `npm test` covers it.
import { it, expect } from "vitest";
import { spawnSync } from "child_process";
import { fileURLToPath } from "url";
import path from "path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

it("run-mcp.sh steps past a python3 without drak_ops, and says so when none has it", () => {
  const r = spawnSync("bash", [path.join(__dirname, "tests", "run-mcp-drak-ops-python.test.sh")],
    { encoding: "utf8" });
  expect(r.stdout + r.stderr).toMatch(/passed=\d+ failed=0/);
  expect(r.status).toBe(0);
  // Spawning bash for the shell test takes over vitest's 5 s default on a
  // Windows CI runner (Git Bash startup); 2026-12-17 it timed out there.
}, 30_000);
