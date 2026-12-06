import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { PolicyError } from "./assetAutomationPolicy.js";
import {
  GUARD_POLICY_RELATIVE_PATH,
  parseGuardPolicy,
  resolveGuardPolicy,
} from "./writeGuardPolicy.js";

function clientFolder(content?: string): string {
  const dir = mkdtempSync(join(tmpdir(), "wg-policy-"));
  if (content !== undefined) {
    mkdirSync(join(dir, "google_ads", "config"), { recursive: true });
    writeFileSync(join(dir, GUARD_POLICY_RELATIVE_PATH), content);
  }
  return dir;
}

describe("resolveGuardPolicy", () => {
  it("no client folder: default-off, no checks", () => {
    expect(resolveGuardPolicy(null)).toEqual({ source: "default-off", path: null, url_lint: null, name_tokens: null });
  });

  it("client folder without the file: default-off", () => {
    expect(resolveGuardPolicy(clientFolder()).source).toBe("default-off");
  });

  it("reads google_ads/config/write_guards.json from the client folder", () => {
    const dir = clientFolder(
      JSON.stringify({ url_lint: { mediums: ["display"] }, name_tokens: { timeframe: true, rtg: true, max_name_length: 80 } })
    );
    const p = resolveGuardPolicy(dir);
    expect(p.source).toBe("policy-file");
    expect(p.path).toBe(join(dir, GUARD_POLICY_RELATIVE_PATH));
    expect(p.url_lint?.mediums).toEqual(["display"]);
    expect(p.name_tokens).toEqual({ timeframe: true, rtg: true, max_name_length: 80 });
  });

  it("a malformed file refuses (PolicyError), it never falls back to off", () => {
    expect(() => resolveGuardPolicy(clientFolder("{not json"))).toThrow(PolicyError);
  });
});

describe("parseGuardPolicy validation", () => {
  it("lowercases sources only when the policy says sources are case-insensitive (as the reference loader does)", () => {
    expect(parseGuardPolicy(JSON.stringify({ url_lint: { sources: ["Google"] } })).url_lint?.sources).toEqual(["Google"]);
    expect(
      parseGuardPolicy(JSON.stringify({ url_lint: { sources: ["Google"], value_rules: { case_sensitive_source: false } } }))
        .url_lint?.sources
    ).toEqual(["google"]);
  });

  it("rejects an unknown top-level key (a typo must not silently disable a check)", () => {
    expect(() => parseGuardPolicy(JSON.stringify({ url_lnt: {} }))).toThrow(/unknown key/);
  });

  it("rejects an unknown url_lint or name_tokens key", () => {
    expect(() => parseGuardPolicy(JSON.stringify({ url_lint: { medium: [] } }))).toThrow(/url_lint\.medium/);
    expect(() => parseGuardPolicy(JSON.stringify({ name_tokens: { timefram: true } }))).toThrow(/name_tokens\.timefram/);
  });

  it("rejects wrong types", () => {
    expect(() => parseGuardPolicy(JSON.stringify({ url_lint: { mediums: "display" } }))).toThrow(PolicyError);
    expect(() => parseGuardPolicy(JSON.stringify({ name_tokens: { max_name_length: "80" } }))).toThrow(PolicyError);
    expect(() => parseGuardPolicy(JSON.stringify({ url_lint: { sf_src_cmpid: { pattern: "(" } } }))).toThrow(PolicyError);
  });

  it("a file with neither section declares nothing (both checks off)", () => {
    const p = parseGuardPolicy("{}");
    expect(p.url_lint).toBeNull();
    expect(p.name_tokens).toBeNull();
  });
});

describe("README example policy", () => {
  it("the write_guards.json snippet in the README parses", async () => {
    const { readFileSync } = await import("node:fs");
    const readme = readFileSync(join(__dirname, "..", "README.md"), "utf8");
    const section = readme.slice(readme.indexOf("### Write guards"));
    const block = section.match(/```json\n([\s\S]*?)```/);
    expect(block, "README has a json block under ### Write guards").not.toBeNull();
    const p = parseGuardPolicy(block![1]);
    expect(p.url_lint?.utm_campaign_max_length).toBe(80);
    expect(p.name_tokens).toEqual({ timeframe: true, rtg: true, max_name_length: 80 });
  });
});
