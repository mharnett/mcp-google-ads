import { describe, it, expect } from "vitest";
import { googleAdsVersion } from "google-ads-api";
import { createRequire } from "module";
import { readFileSync, readdirSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";

describe("google-ads-api dependency version", () => {
  it("resolves an installed google-ads-api whose googleAdsVersion is v26 or higher", () => {
    // The *runtime* constant baked into the installed package (exported from
    // the package root since 25.1.0), not the package.json semver range or
    // the npm README, which can lag the shipped code. v26 (google-ads-api
    // 26.1.0) is the first that sends no developer-token header when none is
    // set.
    expect(googleAdsVersion).toMatch(/^v\d+$/);
    const majorVersion = Number(googleAdsVersion.slice(1));
    expect(majorVersion).toBeGreaterThanOrEqual(26);
  });
});

// google-ads-api 26.1.0 is ES-module only and requires Node.js 22.12 or newer.
// This package's own floor and CI must not promise less.
describe("Node.js floor follows google-ads-api", () => {
  const require = createRequire(import.meta.url);
  const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const ours = JSON.parse(readFileSync(path.join(REPO, "package.json"), "utf8"));
  const lib = require("google-ads-api/package.json");
  const floor = (range: string) => {
    const m = /^>=\s*(\d+)\.(\d+)(?:\.(\d+))?$/.exec(range.trim());
    if (!m) throw new Error(`unparsed engines range: ${range}`);
    return [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)];
  };
  const cmp = (a: number[], b: number[]) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

  it("engines.node is at least google-ads-api's", () => {
    expect(cmp(floor(ours.engines.node), floor(lib.engines.node))).toBeGreaterThanOrEqual(0);
  });

  it("no workflow runs on a Node major below the floor", () => {
    const [major] = floor(lib.engines.node);
    const wfDir = path.join(REPO, ".github", "workflows");
    const found: number[] = [];
    for (const f of readdirSync(wfDir)) {
      const text = readFileSync(path.join(wfDir, f), "utf8");
      for (const m of text.matchAll(/node-version:\s*(\[[^\]]*\]|\d+)/g)) {
        found.push(...(m[1].match(/\d+/g) ?? []).map(Number));
      }
    }
    expect(found.length).toBeGreaterThan(0);
    expect(found.filter((v) => v < major)).toEqual([]);
  });
});
