// Runs every write-guard mutation canary on each `npm test` (so on every CI
// run), plus two controls that prove the runner can tell a pinned guard from
// an unpinned one in this environment:
//   * a comment-only "mutant" must come back survived (a runner that called
//     everything killed would pass the real canaries vacuously), and
//   * a syntax-breaking mutant must come back broken, not killed (a load
//     failure is not the named test going red).
// See scripts/mutation-canaries.mjs for what each canary mutates and the
// containment of the child runs.

import { describe, it, expect } from "vitest";

import { CANARIES, runAll, runCanary } from "./mutation-canaries.mjs";

const RSA = CANARIES.find((c) => c.id === "paused-rsa-create");

describe("write-guard mutation canaries", () => {
  it(
    "every canary's mutant turns its named call-site test red",
    async () => {
      const results = await runAll(CANARIES);
      const failures = results.filter((r) => !r.ok);
      expect(failures, JSON.stringify(failures, null, 2)).toEqual([]);
      expect(results.map((r) => r.verdict)).toEqual(CANARIES.map(() => "killed"));
    },
    300_000,
  );

  it(
    "control: a mutant that changes nothing the test reads survives",
    async () => {
      const r = await runCanary({ ...RSA, id: "control-survivor", replace: `${RSA.find} (control)` });
      expect(r).toMatchObject({ ok: false, verdict: "survived" });
    },
    120_000,
  );

  it(
    "control: a mutant that breaks the file is broken, not killed",
    async () => {
      const r = await runCanary({ ...RSA, id: "control-broken", replace: "          status: ((( ," });
      expect(r).toMatchObject({ ok: false, verdict: "broken" });
    },
    120_000,
  );
});
