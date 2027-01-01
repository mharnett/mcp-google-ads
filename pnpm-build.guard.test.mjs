// ============================================
// Guard: the package must also build under pnpm.
// ============================================
// Glama builds every listed server with `pnpm install && pnpm run build`.
// pnpm's default layout nests google-ads-node (a dependency of google-ads-api)
// under node_modules/.pnpm, so tsc cannot name the types our methods infer
// from it and the declaration build fails with TS2742. The hoisted linker
// gives pnpm the same flat layout npm uses. npm ignores this file.
//
// This pins the setting only. To check the build itself:
//   pnpm install && pnpm run build

import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "fs";
import { fileURLToPath } from "url";
import path from "path";

const file = path.join(path.dirname(fileURLToPath(import.meta.url)), "pnpm-workspace.yaml");

describe("pnpm build", () => {
  it("uses the hoisted node linker", () => {
    expect(existsSync(file), "pnpm-workspace.yaml is missing").toBe(true);
    expect(readFileSync(file, "utf-8")).toMatch(/^nodeLinker:\s*hoisted\s*$/m);
  });
});
