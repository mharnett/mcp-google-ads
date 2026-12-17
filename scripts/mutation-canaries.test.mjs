// Unit and shape tests for scripts/mutation-canaries.mjs.
//
// The runner itself is exercised for real by mutation-canaries.run.test.mjs;
// these tests pin the pure parts (applying a mutation, judging a vitest JSON
// report) and the shape of the CANARIES list against the real source tree.

import { describe, it, expect, afterEach } from "vitest";
import { readFileSync, existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

import { CANARIES, CONTROLS, CHILD_TEST_TIMEOUT_MS, applyMutation, checkControl, judge, runCanary, vitestArgs } from "./mutation-canaries.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const canary = {
  id: "demo",
  file: "src/demo.ts",
  find: "status: PAUSED",
  replace: "status: ENABLED",
  test: "src/demo.test.ts",
  kills: "creates the thing PAUSED",
};

function report(assertions, { suiteStatus = "passed", message = "" } = {}) {
  return {
    testResults: [
      {
        name: "/tmp/copy/src/demo.test.ts",
        status: suiteStatus,
        message,
        assertionResults: assertions.map(([fullName, status]) => ({ fullName, title: fullName, status })),
      },
    ],
  };
}

describe("applyMutation", () => {
  it("replaces the one occurrence of find", () => {
    expect(applyMutation("a\nstatus: PAUSED,\nb", canary)).toBe("a\nstatus: ENABLED,\nb");
  });

  it("refuses when find is gone, so a refactor cannot silently retire the canary", () => {
    expect(() => applyMutation("status: ENABLED", canary)).toThrow(/demo.*not found.*src\/demo\.ts/s);
  });

  it("refuses when find matches more than once, so the mutant is never ambiguous", () => {
    expect(() => applyMutation("status: PAUSED\nstatus: PAUSED", canary)).toThrow(/demo.*2 times/s);
  });
});

describe("judge", () => {
  it("killed: the named test failed under the mutant", () => {
    const r = report([
      ["suite creates the thing PAUSED", "failed"],
      ["suite something else", "passed"],
    ]);
    expect(judge(canary, r, "mutant")).toEqual({ ok: true, verdict: "killed" });
  });

  it("survived: the named test still passed under the mutant", () => {
    const r = report([["suite creates the thing PAUSED", "passed"]]);
    expect(judge(canary, r, "mutant")).toMatchObject({ ok: false, verdict: "survived" });
  });

  it("survived even when an unrelated test in the file failed", () => {
    const r = report([
      ["suite creates the thing PAUSED", "passed"],
      ["suite something else", "failed"],
    ]);
    expect(judge(canary, r, "mutant")).toMatchObject({ ok: false, verdict: "survived" });
  });

  it("broken: the file failed to load, so no test went red for the right reason", () => {
    const r = report([], { suiteStatus: "failed", message: "SyntaxError: Unexpected token" });
    expect(judge(canary, r, "mutant")).toMatchObject({ ok: false, verdict: "broken" });
  });

  it("missing: no test carries the name, so the canary points at nothing", () => {
    const r = report([["suite renamed test", "failed"]]);
    expect(judge(canary, r, "mutant")).toMatchObject({ ok: false, verdict: "missing" });
  });

  it("baseline passes only when every named test passed on the unmutated copy", () => {
    expect(judge(canary, report([["suite creates the thing PAUSED", "passed"]]), "baseline")).toEqual({
      ok: true,
      verdict: "baseline-green",
    });
    expect(judge(canary, report([["suite creates the thing PAUSED", "failed"]]), "baseline")).toMatchObject({
      ok: false,
      verdict: "baseline-red",
    });
    expect(judge(canary, report([["suite other", "passed"]]), "baseline")).toMatchObject({
      ok: false,
      verdict: "missing",
    });
  });

  it("a red baseline names the failing test and its first error line, so a timeout reads as one", () => {
    const r = {
      testResults: [{
        name: "/tmp/copy/src/demo.test.ts",
        status: "failed",
        assertionResults: [{
          fullName: "suite creates the thing PAUSED",
          status: "failed",
          failureMessages: ["Error: Test timed out in 5000ms.\nIf this is a long-running test, pass a timeout value"],
        }],
      }],
    };
    const v = judge(canary, r, "baseline");
    expect(v).toMatchObject({ ok: false, verdict: "baseline-red" });
    expect(v.detail).toContain("suite creates the thing PAUSED");
    expect(v.detail).toContain("Test timed out in 5000ms.");
    expect(v.detail).not.toContain("long-running");
    expect(v.failures).toEqual([
      "Error: Test timed out in 5000ms.\nIf this is a long-running test, pass a timeout value",
    ]);
  });

  it("a skipped named test does not count as killed", () => {
    const r = report([["suite creates the thing PAUSED", "skipped"]]);
    expect(judge(canary, r, "mutant")).toMatchObject({ ok: false });
  });
});

describe("runCanary (fake vitest)", () => {
  const roots = [];
  afterEach(() => {
    for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
  });

  function fakeRoot() {
    const root = mkdtempSync(path.join(os.tmpdir(), "gads-canary-unit-"));
    roots.push(root);
    mkdirSync(path.join(root, "src"));
    mkdirSync(path.join(root, "tests"));
    mkdirSync(path.join(root, "node_modules"));
    writeFileSync(path.join(root, "src", "demo.ts"), "x\nstatus: PAUSED\ny\n");
    writeFileSync(path.join(root, "package.json"), "{}");
    writeFileSync(path.join(root, "tsconfig.json"), "{}");
    return root;
  }

  it("stops at a red baseline and never runs the mutant", async () => {
    const root = fakeRoot();
    const seen = [];
    const run = async (copyDir) => {
      seen.push(readFileSync(path.join(copyDir, "src", "demo.ts"), "utf-8"));
      return report([["suite creates the thing PAUSED", "failed"]]);
    };
    const r = await runCanary(canary, { root, run });
    expect(r).toMatchObject({ id: "demo", ok: false, verdict: "baseline-red" });
    expect(seen).toEqual(["x\nstatus: PAUSED\ny\n"]);
  });

  it("hands vitest the copy by its real path, so vi.mock and the source resolve to one module id", async () => {
    // A Windows runner's temp dir is an 8.3 short path (C:/Users/RUNNER~1/...),
    // and macOS's /var/folders is a link to /private/var/folders: a copy named
    // by the alias let index.ts load the real credentials.js past the test's mock.
    const root = fakeRoot();
    const dirs = [];
    const run = async (copyDir) => {
      dirs.push([copyDir, realpathSync.native(copyDir)]);
      return report([["suite creates the thing PAUSED", "failed"]]);
    };
    await runCanary(canary, { root, run });
    expect(dirs).toHaveLength(1);
    expect(dirs[0][0]).toBe(dirs[0][1]);
  });

  it("runs the mutant on the copy only, and the original source is untouched", async () => {
    const root = fakeRoot();
    const seen = [];
    const run = async (copyDir) => {
      const src = readFileSync(path.join(copyDir, "src", "demo.ts"), "utf-8");
      seen.push(src);
      return report([["suite creates the thing PAUSED", src.includes("ENABLED") ? "failed" : "passed"]]);
    };
    const r = await runCanary(canary, { root, run });
    expect(r).toEqual({ id: "demo", ok: true, verdict: "killed" });
    expect(seen).toEqual(["x\nstatus: PAUSED\ny\n", "x\nstatus: ENABLED\ny\n"]);
    expect(readFileSync(path.join(root, "src", "demo.ts"), "utf-8")).toBe("x\nstatus: PAUSED\ny\n");
  });
});

describe("vitestArgs: the child run's test timeout", () => {
  it("raises the per-test and hook timeouts past vitest's 5 s default, which a slow Windows runner exceeds", () => {
    const args = vitestArgs("/bin/vitest.mjs", "src/demo.test.ts", "/copy", "/copy/out.json");
    expect(CHILD_TEST_TIMEOUT_MS).toBeGreaterThanOrEqual(30_000);
    expect(args).toContain(`--testTimeout=${CHILD_TEST_TIMEOUT_MS}`);
    expect(args).toContain(`--hookTimeout=${CHILD_TEST_TIMEOUT_MS}`);
    expect(args.slice(0, 4)).toEqual(["/bin/vitest.mjs", "run", "src/demo.test.ts", "--root"]);
    expect(args).toContain("--outputFile=/copy/out.json");
  });
});

describe("CANARIES shape", () => {
  it("is non-empty and every entry has the six fields as strings (only replace may be empty: a deletion)", () => {
    expect(CANARIES.length).toBeGreaterThanOrEqual(10);
    for (const c of CANARIES) {
      for (const k of ["id", "file", "find", "replace", "test", "kills"]) {
        expect(typeof c[k], `${c.id ?? "?"}.${k}`).toBe("string");
        if (k !== "replace") expect(c[k].length, `${c.id ?? "?"}.${k}`).toBeGreaterThan(0);
      }
      expect(c.replace, c.id).not.toBe(c.find);
    }
  });

  it("ids are unique", () => {
    const ids = CANARIES.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("covers the four guard classes the 2026-11-14 review named", () => {
    const ids = CANARIES.map((c) => c.id).join(" ");
    expect(ids).toMatch(/write-gate/);
    expect(ids).toMatch(/paused-/);
    expect(ids).toMatch(/label-/);
    expect(ids).toMatch(/remove-items-confirm/);
  });

  it.each(CANARIES.map((c) => [c.id, c]))("%s: find occurs exactly once in its file today", (_id, c) => {
    const src = readFileSync(path.join(ROOT, c.file), "utf-8");
    expect(() => applyMutation(src, c)).not.toThrow();
  });

  it.each(CANARIES.map((c) => [c.id, c]))("%s: its test file exists and names the test it kills", (_id, c) => {
    const testPath = path.join(ROOT, c.test);
    expect(existsSync(testPath), c.test).toBe(true);
    // `kills` is a substring of the test title (for it.each, of the template).
    expect(readFileSync(testPath, "utf-8")).toContain(c.kills);
  });
});

describe("controls", () => {
  it("are a survivor and a broken mutant of a real canary, each with the verdict it must get", () => {
    const byVerdict = Object.fromEntries(CONTROLS.map((c) => [c.expect, c]));
    expect(Object.keys(byVerdict).sort()).toEqual(["broken", "survived"]);
    for (const c of CONTROLS) {
      const src = readFileSync(path.join(ROOT, c.file), "utf-8");
      expect(() => applyMutation(src, c), c.id).not.toThrow();
      expect(CANARIES.some((k) => k.file === c.file && k.find === c.find && k.kills === c.kills), c.id).toBe(true);
    }
  });

  it("a control passes only with its expected verdict", () => {
    const [survivor] = CONTROLS.filter((c) => c.expect === "survived");
    expect(checkControl(survivor, { ok: false, verdict: "survived" })).toBe(true);
    expect(checkControl(survivor, { ok: true, verdict: "killed" })).toBe(false);
  });
});

describe("CI wiring: the canaries run on every CI run, outside the parallel npm test pool", () => {
  it("package.json has test:canaries running this script", () => {
    const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf-8"));
    expect(pkg.scripts["test:canaries"]).toBe("node scripts/mutation-canaries.mjs");
  });

  it("test.yml runs npm run test:canaries in the test job, after npm test", () => {
    const wf = readFileSync(path.join(ROOT, ".github/workflows/test.yml"), "utf-8");
    const testAt = wf.indexOf("- run: npm test");
    const canariesAt = wf.indexOf("- run: npm run test:canaries");
    expect(testAt).toBeGreaterThan(-1);
    expect(canariesAt).toBeGreaterThan(testAt);
  });
});
