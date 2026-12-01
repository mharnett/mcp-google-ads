#!/usr/bin/env node
// ============================================
// prepublishOnly gate: refuse to publish a package that carries an OAuth client.
// ============================================
// Since 2.0.0 mcp-google-ads ships no OAuth client, client secret or developer
// token; users bring their own Google Cloud OAuth client. This gate fails the
// publish if any packed file holds a real-looking client id or secret, or if
// an EMBEDDED_* value is still set in the publishing environment (a stale CI
// secret or shell export that an older build step would have baked in).
//
// Usage: node scripts/check-no-embedded-client.mjs [file-or-dir ...]
// With no arguments it scans what `npm publish` packs: dist/, README.md,
// config.example.json and get-refresh-token.cjs. It never prints a matched value.

import { existsSync, readdirSync, readFileSync, statSync } from "fs";
import path from "path";

const DEFAULT_TARGETS = ["dist", "README.md", "config.example.json", "get-refresh-token.cjs"];

// A Google OAuth client id is <project number>-<id>.apps.googleusercontent.com;
// placeholders such as YOUR_CLIENT_ID.apps.googleusercontent.com don't match.
const PATTERNS = [
  { name: "OAuth client id", re: /\b\d{6,}-[a-z0-9]{16,}\.apps\.googleusercontent\.com\b/ },
  { name: "OAuth client secret", re: /\bGOCSPX-[A-Za-z0-9_-]{10,}/ },
];

const EMBEDDED_VARS = ["EMBEDDED_CLIENT_ID", "EMBEDDED_CLIENT_SECRET", "EMBEDDED_DEVELOPER_TOKEN"];

function walk(p) {
  if (!existsSync(p)) return [];
  if (!statSync(p).isDirectory()) return [p];
  return readdirSync(p).flatMap((e) => walk(path.join(p, e)));
}

const problems = [];

for (const v of EMBEDDED_VARS) {
  if (process.env[v]) problems.push(`${v} is set in the publishing environment; unset it (nothing reads it since 2.0.0).`);
}

const targets = process.argv.slice(2);
for (const file of (targets.length > 0 ? targets : DEFAULT_TARGETS).flatMap(walk)) {
  if (file.endsWith(".map")) continue;
  const text = readFileSync(file, "utf8");
  for (const { name, re } of PATTERNS) {
    if (re.test(text)) problems.push(`${file}: contains an ${name}.`);
  }
}

if (problems.length > 0) {
  process.stderr.write(
    ["", "Refusing to publish: the package must not carry an OAuth client.", ...problems.map((p) => `  - ${p}`), ""].join("\n"),
  );
  process.exit(1);
}
process.stdout.write("✓ No embedded OAuth client in the package.\n");
