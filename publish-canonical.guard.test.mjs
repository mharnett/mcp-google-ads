// ============================================
// CI guard: exactly one publish path is documented as canonical, and it's
// CI OIDC (.github/workflows/publish.yml), not the local Keychain script.
// ============================================
// This locks in the fix for the mislabelled comment in publish.yml that
// claimed `scripts/release.sh` was the "canonical publish path" — it's
// actually the non-canonical, interactive-passkey-required fallback.
//
// Two assertions:
//   1. publish.yml no longer asserts scripts/release.sh is canonical, and
//      names CI/OIDC as canonical somewhere in its "canonical" sentence.
//   2. scripts/release.sh still exists, still runs `npm publish`, and
//      carries a header comment (within its first 25 lines) stating it is
//      NOT the canonical publish path.
//
// Since 2.0.0 neither path bakes an OAuth client into the package; the
// last describe block pins that.

import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "fs";
import { fileURLToPath } from "url";
import path from "path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = __dirname;

describe("publish.yml names CI/OIDC as the canonical publish path", () => {
  const publishYmlPath = path.join(REPO, ".github/workflows/publish.yml");
  const publishYml = readFileSync(publishYmlPath, "utf-8");
  const canonicalLines = publishYml
    .split("\n")
    .filter((line) => /anonical/.test(line));

  it("has at least one line mentioning 'canonical'", () => {
    expect(canonicalLines.length).toBeGreaterThan(0);
  });

  it("does not claim scripts/release.sh is the canonical publish path", () => {
    const claimsScriptCanonical = canonicalLines.some((line) =>
      /canonical publish path is scripts\/release\.sh/i.test(line),
    );
    expect(claimsScriptCanonical).toBe(false);
  });

  it("names CI/OIDC (not the script) as canonical", () => {
    const namesCiCanonical = canonicalLines.some(
      (line) => /anonical/.test(line) && /(CI|OIDC|this workflow|GitHub Actions)/i.test(line),
    );
    expect(namesCiCanonical).toBe(true);
  });
});

describe("scripts/release.sh is retained and annotated non-canonical", () => {
  const releaseShPath = path.join(REPO, "scripts/release.sh");

  it("still exists", () => {
    expect(existsSync(releaseShPath)).toBe(true);
  });

  const releaseSh = readFileSync(releaseShPath, "utf-8");
  const firstLines = releaseSh.split("\n").slice(0, 25).join("\n");

  it("carries a non-canonical header in its first 25 lines", () => {
    expect(firstLines).toMatch(/not the canonical|non-canonical/i);
  });

  it("still runs npm publish (publish step retained)", () => {
    expect(releaseSh).toMatch(/npm publish/);
  });
});

// ============================================
// 2.0.0: no release path needs, reads or bakes an embedded OAuth client,
// client secret or developer token. Users bring their own client.
// ============================================

const codeLines = (text) => text.split("\n").filter((l) => !/^\s*(#|\/\/)/.test(l)).join("\n");

describe("no release path needs the embedded values", () => {
  const publishYml = readFileSync(path.join(REPO, ".github/workflows/publish.yml"), "utf-8");
  const releaseSh = readFileSync(path.join(REPO, "scripts/release.sh"), "utf-8");
  const buildMjs = readFileSync(path.join(REPO, "scripts/build.mjs"), "utf-8");
  const pkg = JSON.parse(readFileSync(path.join(REPO, "package.json"), "utf-8"));

  it("publish.yml passes no EMBEDDED_* secret to any step", () => {
    expect(codeLines(publishYml)).not.toMatch(/EMBEDDED_/);
  });

  it("release.sh reads nothing from Keychain and sets no EMBEDDED_* value", () => {
    expect(codeLines(releaseSh)).not.toMatch(/EMBEDDED_/);
    expect(codeLines(releaseSh)).not.toMatch(/keychain_get|security\s+find-generic-password/);
  });

  it("build.mjs injects no EMBEDDED_* define", () => {
    expect(codeLines(buildMjs)).not.toMatch(/EMBEDDED_/);
  });

  it("prepublishOnly runs the no-embedded-client gate, not the old must-embed check", () => {
    expect(pkg.scripts.prepublishOnly).not.toMatch(/check-embedded\.mjs/);
    expect(pkg.scripts.prepublishOnly).toMatch(/check-no-embedded-client\.mjs/);
    expect(existsSync(path.join(REPO, "scripts/check-embedded.mjs"))).toBe(false);
  });

  it("the source has no embedded-secrets module", () => {
    expect(existsSync(path.join(REPO, "src/embedded-secrets.ts"))).toBe(false);
  });
});
