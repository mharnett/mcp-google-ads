/**
 * Load one of google-ads-api's own build files (Service, ServiceFactory,
 * parserRest) in a test. Since 25.1.0 the package's "exports" map refuses
 * deep paths such as `google-ads-api/build/src/service.js`, and 26.1.0 moved
 * the build from build/src/ to build/. Resolve the file from the package
 * directory instead; Node's require(esm) returns the same module instance
 * that `import "google-ads-api"` loaded, so a spy on Service.prototype still
 * sees every call the client makes.
 */
import { createRequire } from "node:module";
import path from "node:path";

const requireCjs = createRequire(import.meta.url);
const PKG_DIR = path.dirname(requireCjs.resolve("google-ads-api/package.json"));

export function requireGoogleAdsApiBuild(relativePath: string): any {
  return requireCjs(path.join(PKG_DIR, "build", relativePath));
}
