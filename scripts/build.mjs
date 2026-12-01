#!/usr/bin/env node
// ============================================
// BUILD: TS -> dist/ JS + .d.ts
// ============================================
// Replaces the previous single `tsc` invocation with a two-step build:
//
//   1. esbuild compiles src/**.ts -> dist/**.js, one file per source file.
//
//   2. tsc --emitDeclarationOnly generates the .d.ts files only.
//      esbuild doesn't produce type declarations, so we still need tsc for this.
//
// Nothing from the build environment is baked into dist/. Since 2.0.0 the
// package ships no OAuth client, client secret or developer token; users set
// GOOGLE_ADS_* for their own client at run time. scripts/build.no-embedded.test.mjs
// and scripts/check-no-embedded-client.mjs (prepublishOnly) hold that.

import { build } from "esbuild";
import { execSync } from "child_process";
import { writeFileSync, readdirSync, statSync, rmSync, existsSync } from "fs";
import { join } from "path";

const SRC = "src";
const OUT = "dist";

// ============================================
// 1. Clean
// ============================================
if (existsSync(OUT)) {
  rmSync(OUT, { recursive: true, force: true });
}

// ============================================
// 2. Collect source entry points
// ============================================
// We emit one .js per .ts (no bundling) so debugging + stack traces remain sane
// and node_modules resolution stays at runtime (matching the old tsc behavior).

function walkTs(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...walkTs(full));
    } else if (entry.endsWith(".ts") && !entry.endsWith(".test.ts") && !entry.endsWith(".d.ts")) {
      out.push(full);
    }
  }
  return out;
}

const entryPoints = walkTs(SRC);

// ============================================
// 3. esbuild JS
// ============================================

await build({
  entryPoints,
  outdir: OUT,
  outbase: SRC,
  platform: "node",
  format: "esm",
  target: "node18",
  bundle: false, // one-to-one .ts -> .js, deps resolved at runtime
  sourcemap: true,
  logLevel: "info",
});

// ============================================
// 4. tsc --emitDeclarationOnly for .d.ts
// ============================================
// Use a separate tsconfig fragment to avoid overriding `outDir` or rootDir
execSync("tsc --emitDeclarationOnly --declaration --outDir dist", {
  stdio: "inherit",
});

// ============================================
// 5. Build-info footprint
// ============================================

let sha = "unknown";
try {
  sha = execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] })
    .toString()
    .trim();
} catch {
  // not in a git tree or git unavailable
}

writeFileSync(
  join(OUT, "build-info.json"),
  JSON.stringify(
    {
      sha,
      builtAt: new Date().toISOString(),
    },
    null,
    2,
  ),
);

process.stdout.write(`✅ Build complete (${entryPoints.length} files, sha=${sha})\n`);
