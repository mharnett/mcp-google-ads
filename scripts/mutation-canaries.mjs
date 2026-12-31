#!/usr/bin/env node
// Per-call-site mutation canaries for the write guards.
//
// The 2026-11-14 test-suite review found guards whose removal left every test
// green: deleting assertWriteAllowed(name) from the CallTool dispatch,
// flipping a create from PAUSED to ENABLED, dropping the claude-MM-DD-YY
// label, disabling the remove_items confirm check. Call-site tests now pin
// each one. A canary proves the pin still holds: it applies that exact
// mutation to a throwaway copy of the source, runs the named test file, and
// passes only if the named test goes red. It fails when:
//   * the mutation text no longer matches exactly once (the guard moved or
//     was refactored; update the canary along with it),
//   * the named test is missing, or red on the unmutated copy,
//   * the mutant broke the file instead of the behaviour (no named test red),
//   * the named test stays green under the mutant (the guard is unpinned).
//
// CI runs it on every run (`npm run test:canaries`, its own step after
// `npm test`), not only on runs that touch a guard file. It is kept out of the
// parallel `npm test` pool: its child vitest runs compete for CPU with the
// pool and pushed a 5 s process-spawn test over its timeout. Two controls run
// with it and must get their verdicts, so a runner that called every mutant
// killed (or a load failure a kill) cannot pass vacuously.
//
// Containment: each mutant runs the named call-site test, whose own header
// documents that GoogleAdsApi and the credential chain are recording fakes
// and fetch is stubbed to throw; the child also gets a scrubbed environment
// (PATH and a throwaway HOME, nothing else) so no credential variable or
// GOOGLE_ADS_MCP_WRITE setting leaks in from the caller.
//
// Usage: npm run test:canaries, or node scripts/mutation-canaries.mjs [canary-id ...]
// (naming canaries skips the controls)

import { spawn } from "child_process";
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync, existsSync, mkdirSync } from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Each canary: the guard's source line(s) (`find`, matched exactly once),
 * the mutant (`replace`), the call-site test file that pins it (`test`), and a
 * substring of the test name that must go red (`kills`).
 */
export const CANARIES = [
  {
    id: "write-gate-dispatch",
    file: "src/index.ts",
    find: "    assertWriteAllowed(name);\n    switch (name) {",
    replace: "    switch (name) {",
    test: "src/writeGate.callSite.test.ts",
    kills: "is refused before any Google Ads call",
  },
  {
    id: "paused-rsa-create",
    file: "src/index.ts",
    find: "          status: enums.AdGroupAdStatus.PAUSED, // Always create paused",
    replace: "          status: enums.AdGroupAdStatus.ENABLED, // Always create paused",
    test: "src/createPaused.callSite.test.ts",
    kills: "google_ads_create_responsive_search_ad creates the ad group ad PAUSED",
  },
  {
    id: "paused-keyword-create",
    file: "src/index.ts",
    find: "      status: enums.AdGroupCriterionStatus.PAUSED, // Always create paused",
    replace: "      status: enums.AdGroupCriterionStatus.ENABLED, // Always create paused",
    test: "src/createPaused.callSite.test.ts",
    kills: "google_ads_create_keywords creates every keyword PAUSED",
  },
  {
    id: "paused-demand-gen-ad-create",
    file: "src/validateDemandGenAd.ts",
    find: "    status: 3,",
    replace: "    status: 2,",
    test: "src/createPaused.callSite.test.ts",
    kills: "google_ads_create_demand_gen_multi_asset_ad creates the ad group ad PAUSED",
  },
  {
    id: "paused-campaign-create",
    file: "src/campaignBuilder.ts",
    find: "    status: enums.CampaignStatus.PAUSED,",
    replace: "    status: enums.CampaignStatus.ENABLED,",
    test: "src/createPaused.callSite.test.ts",
    kills: "google_ads_create_campaign (SEARCH) creates the campaign PAUSED",
  },
  {
    id: "paused-ad-group-create",
    file: "src/adGroupBuilder.ts",
    find: "    status: enums.AdGroupStatus.PAUSED,",
    replace: "    status: enums.AdGroupStatus.ENABLED,",
    test: "src/createPaused.callSite.test.ts",
    kills: "google_ads_create_ad_group (SEARCH_STANDARD) creates the ad group PAUSED",
  },
  {
    id: "label-campaign-create",
    file: "src/index.ts",
    find: '    await this.autoLabelCreated(customerId, campaignRNs, "campaign");',
    replace: "",
    test: "src/claudeLabel.callSite.test.ts",
    kills: "google_ads_create_campaign labels the new campaign",
  },
  {
    id: "label-keyword-create",
    file: "src/index.ts",
    find: '    await this.autoLabelCreated(customerId, criterionRNs, "keyword");',
    replace: "",
    test: "src/claudeLabel.callSite.test.ts",
    kills: "google_ads_create_keywords labels every new keyword",
  },
  {
    id: "label-bidding-edit",
    file: "src/index.ts",
    find:
      '      "updateCampaignBidding.update"\n    );\n' +
      "    const audit_label = await this.autoLabelCreated(customerId, [`customers/${cleanId}/campaigns/${campaignId}`], \"campaign\");",
    replace: '      "updateCampaignBidding.update"\n    );\n    const audit_label = null;',
    test: "src/claudeLabel.callSite.test.ts",
    kills: "google_ads_update_campaign_bidding labels the campaign",
  },
  {
    id: "observation-attach-refusal",
    file: "src/index.ts",
    find: "    if (refusal && !guardOpts.dry_run) throw new Error(refusal);",
    replace: "",
    test: "src/campaignAudience.callSite.test.ts",
    kills: "which is explicitly on Targeting, and previews the refusal",
  },
  {
    id: "observation-attach-setting",
    file: "src/index.ts",
    find: "        ...changing.map((id) => ({ entity: \"ad_group\", operation: \"update\", resource: buildAudienceModeUpdate(rn(id), mode) })),\n",
    replace: "",
    test: "src/campaignAudience.callSite.test.ts",
    kills: "in the same atomic mutate as the attach",
  },
  {
    id: "targeting-attach-atomic",
    file: "src/index.ts",
    find: "    if (changing.length > 0) {\n      const ops: any[] = [",
    replace: "    if (mode === \"OBSERVATION\" && changing.length > 0) {\n      const ops: any[] = [",
    test: "src/campaignAudience.callSite.test.ts",
    kills: "sets bid_only: false in the same atomic mutate as the attach",
  },
  {
    id: "remove-items-confirm",
    file: "src/index.ts",
    find: "        if (removeArgs.confirm !== true) {",
    replace: "        if (false) {",
    test: "src/removeItems.callSite.test.ts",
    kills: "returns the dry-run preview and writes nothing",
  },
];

const RSA = CANARIES.find((c) => c.id === "paused-rsa-create");

/**
 * Controls on the RSA canary's site: a comment-only mutant the test cannot
 * see (must survive) and a syntax-breaking one (must read as broken, not
 * killed).
 */
export const CONTROLS = [
  { ...RSA, id: "control-survivor", replace: `${RSA.find} (control)`, expect: "survived" },
  { ...RSA, id: "control-broken", replace: "          status: ((( ,", expect: "broken" },
];

/** A control passes only when it got exactly its expected verdict. */
export function checkControl(control, result) {
  return result.verdict === control.expect;
}

/** Apply `canary` to `source`; throws unless `find` occurs exactly once. */
export function applyMutation(source, canary) {
  const count = source.split(canary.find).length - 1;
  if (count === 0) {
    throw new Error(
      `canary ${canary.id}: mutation text not found in ${canary.file}; the guard moved or changed, so update the canary with it`,
    );
  }
  if (count > 1) {
    throw new Error(`canary ${canary.id}: mutation text matches ${count} times in ${canary.file}; widen it to one site`);
  }
  return source.replace(canary.find, () => canary.replace);
}

/**
 * Judge a vitest JSON report for `canary`. phase "baseline" (unmutated copy)
 * passes when every named test passed; phase "mutant" passes when at least
 * one named test failed.
 */
export function judge(canary, report, phase) {
  const files = report?.testResults ?? [];
  const named = files.flatMap((f) => f.assertionResults ?? []).filter((a) => String(a.fullName ?? "").includes(canary.kills));
  if (named.length === 0) {
    const loadFailure = files.find((f) => f.status === "failed" && (f.assertionResults ?? []).length === 0);
    if (loadFailure) {
      return {
        ok: false,
        verdict: "broken",
        detail: `${canary.test} failed to load: ${String(loadFailure.message ?? "").split("\n")[0]}`,
      };
    }
    return { ok: false, verdict: "missing", detail: `no test in ${canary.test} has a name containing "${canary.kills}"` };
  }
  if (phase === "baseline") {
    const notPassed = named.filter((a) => a.status !== "passed");
    return notPassed.length === 0
      ? { ok: true, verdict: "baseline-green" }
      : {
          ok: false,
          verdict: "baseline-red",
          detail:
            `${notPassed.length} named test(s) not green on the unmutated copy: ` +
            notPassed
              .map((a) => `"${a.fullName}" ${a.status}: ${String((a.failureMessages ?? [])[0] ?? "").split("\n")[0]}`)
              .join("; "),
          failures: notPassed.flatMap((a) => (a.failureMessages ?? []).map(String)),
        };
  }
  return named.some((a) => a.status === "failed")
    ? { ok: true, verdict: "killed" }
    : { ok: false, verdict: "survived", detail: `"${canary.kills}" stayed green with the guard mutated: it no longer pins the guard` };
}

/** A throwaway copy of what the call-site tests import, node_modules linked. */
function makeCopy(root) {
  // By its real path: a Windows runner's TEMP is an 8.3 short path
  // (C:/Users/RUNNER~1/...), and with the copy named that way vitest sometimes
  // resolved index.ts's import of credentials.js to a module id the test's
  // vi.mock did not cover, so the real credential chain ran and the baseline
  // read red (2026-12-17, Windows only, a different canary each run).
  const dir = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), "gads-canary-")));
  for (const entry of ["src", "tests", "package.json", "tsconfig.json"]) {
    cpSync(path.join(root, entry), path.join(dir, entry), { recursive: true });
  }
  symlinkSync(path.join(root, "node_modules"), path.join(dir, "node_modules"), "junction");
  mkdirSync(path.join(dir, ".home"));
  return dir;
}

/**
 * Per-test and hook timeout for a canary's child vitest run. The copy carries
 * no vitest config, so without this the child uses vitest's 5 s default, and a
 * Windows CI runner (four children at once, --no-cache transforms of
 * src/index.ts) went past it: the unmutated baseline read as red.
 */
export const CHILD_TEST_TIMEOUT_MS = 30_000;

/** argv after `node` for one child vitest run of `testFile` in `copyDir`. */
export function vitestArgs(bin, testFile, copyDir, out) {
  return [
    bin, "run", testFile, "--root", copyDir, "--reporter=json", `--outputFile=${out}`, "--no-cache",
    `--testTimeout=${CHILD_TEST_TIMEOUT_MS}`, `--hookTimeout=${CHILD_TEST_TIMEOUT_MS}`,
  ];
}

function runVitest(copyDir, testFile) {
  const out = path.join(copyDir, `.report-${process.hrtime.bigint()}.json`);
  const bin = path.join(copyDir, "node_modules", "vitest", "vitest.mjs");
  const env = { PATH: process.env.PATH ?? "", HOME: path.join(copyDir, ".home"), USERPROFILE: path.join(copyDir, ".home") };
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      vitestArgs(bin, testFile, copyDir, out),
      { cwd: copyDir, env, stdio: ["ignore", "ignore", "pipe"] },
    );
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", reject);
    child.on("close", () => {
      if (!existsSync(out)) {
        reject(new Error(`vitest wrote no report for ${testFile}: ${stderr.slice(-2000)}`));
        return;
      }
      resolve(JSON.parse(readFileSync(out, "utf-8")));
    });
  });
}

/** Run one canary end to end in its own copy. */
export async function runCanary(canary, { root = ROOT, run = runVitest } = {}) {
  const copyDir = makeCopy(root);
  try {
    const target = path.join(copyDir, canary.file);
    const original = readFileSync(target, "utf-8");
    const mutated = applyMutation(original, canary);

    const baseline = judge(canary, await run(copyDir, canary.test), "baseline");
    if (!baseline.ok) return { id: canary.id, ...baseline };

    writeFileSync(target, mutated);
    return { id: canary.id, ...judge(canary, await run(copyDir, canary.test), "mutant") };
  } catch (e) {
    return { id: canary.id, ok: false, verdict: "error", detail: e.message };
  } finally {
    rmSync(copyDir, { recursive: true, force: true });
  }
}

/** Run canaries with bounded parallelism; results in input order. */
export async function runAll(canaries = CANARIES, { concurrency = 4, ...opts } = {}) {
  const results = new Array(canaries.length);
  let next = 0;
  async function worker() {
    while (next < canaries.length) {
      const i = next++;
      results[i] = await runCanary(canaries[i], opts);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, canaries.length) }, worker));
  return results;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const wanted = process.argv.slice(2);
  const selected = wanted.length ? CANARIES.filter((c) => wanted.includes(c.id)) : CANARIES;
  const controls = wanted.length ? [] : CONTROLS;
  const results = await runAll([...selected, ...controls]);
  let failed = 0;
  results.forEach((r, i) => {
    const control = i >= selected.length ? controls[i - selected.length] : null;
    const pass = control ? checkControl(control, r) : r.ok;
    if (!pass) failed++;
    const want = control ? ` (control, must be ${control.expect})` : "";
    console.log(`${pass ? "ok  " : "FAIL"} ${r.id}: ${r.verdict}${want}${r.detail && !pass ? ` (${r.detail})` : ""}`);
    if (!pass) for (const f of r.failures ?? []) console.log(f.replace(/^/gm, "     | "));
  });
  console.log(`${results.length - failed} of ${results.length} canaries and controls as expected`);
  process.exit(failed === 0 ? 0 : 1);
}
