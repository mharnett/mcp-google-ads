import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * What a spawned test server gets on top of the MCP SDK's default environment
 * (which carries no GOOGLE_ADS_* variable from the developer's shell): fake
 * OAuth values and customer id, no startup auth check, and a throwaway HOME,
 * so the per-user credentials file and request log are never the real ones.
 */
export function fakeEnv(): Record<string, string> {
  const home = mkdtempSync(join(tmpdir(), "gads-wire-"));
  return {
    HOME: home,
    USERPROFILE: home,
    GOOGLE_ADS_CLIENT_ID: "fake-client-id",
    GOOGLE_ADS_CLIENT_SECRET: "fake-client-secret",
    GOOGLE_ADS_REFRESH_TOKEN: "fake-refresh-token",
    GOOGLE_ADS_CUSTOMER_ID: "1234567890",
    GOOGLE_ADS_REQUEST_LOG_PATH: join(home, "requests.jsonl"),
    MCP_GOOGLE_ADS_SKIP_STARTUP_CHECK: "1",
  };
}
