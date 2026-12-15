// ============================================
// GOOGLE_ADS_DEVELOPER_TOKEN is optional.
// ============================================
// Google sunset developer tokens on 2026-09-09: access and quota belong to the
// Cloud project that owns the OAuth client, the `developer-token` header is
// ignored, and a future major API version will reject it
// (https://developers.google.com/google-ads/api/docs/api-policy/developer-token).
// Until this change the server, the auth CLI and the format check all refused
// to start without one (and required at least 10 characters). Now: start
// without it, send the header only when a non-blank token is set. An EMPTY
// header is rejected by the API (DEVELOPER_TOKEN_PARAMETER_MISSING), so blank
// must mean "no header", never "empty header".
//
// The header assertions read google-ads-api's own `callHeaders`, the headers it
// attaches to every gRPC and REST call. No network.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import os from "os";
import path from "path";
import { GoogleAdsApi } from "google-ads-api";

import {
  googleAdsClientOptions,
  resolveCredentials,
  validateResolvedCredentials,
  type ResolvedCredentials,
} from "./credentials.js";
import { validateCredentials } from "./errors.js";
import { readAuthCliEnv } from "./auth-cli.js";

const ENV_KEYS = [
  "GOOGLE_ADS_DEVELOPER_TOKEN",
  "GOOGLE_ADS_CLIENT_ID",
  "GOOGLE_ADS_CLIENT_SECRET",
  "GOOGLE_ADS_REFRESH_TOKEN",
  "GOOGLE_ADS_CUSTOMER_ID",
  "GOOGLE_ADS_MCC_CUSTOMER_ID",
];
const saved: Record<string, string | undefined> = {};
let tmpDir: string;

beforeEach(() => {
  for (const k of ENV_KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  tmpDir = mkdtempSync(path.join(os.tmpdir(), "mcp-gads-devtoken-"));
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] !== undefined) process.env[k] = saved[k];
    else delete process.env[k];
  }
  rmSync(tmpDir, { recursive: true, force: true });
});

function setEverythingButTheDeveloperToken(): void {
  process.env.GOOGLE_ADS_CLIENT_ID = "y".repeat(30);
  process.env.GOOGLE_ADS_CLIENT_SECRET = "z".repeat(30);
  process.env.GOOGLE_ADS_REFRESH_TOKEN = "x".repeat(30);
  process.env.GOOGLE_ADS_CUSTOMER_ID = "1234567890";
}

const credsPath = () => path.join(tmpDir, "credentials.json");

function resolved(developer_token: string): ResolvedCredentials {
  return {
    client_id: "y".repeat(30),
    client_secret: "z".repeat(30),
    developer_token,
    refresh_token: "x".repeat(30),
    customer_id: "1234567890",
    mcc_customer_id: "",
    source: "env",
  };
}

function headersFor(developer_token: string | undefined): Record<string, string> {
  const api = new GoogleAdsApi(
    googleAdsClientOptions({ client_id: "cid", client_secret: "csecret", developer_token }),
  );
  const customer = api.Customer({ customer_id: "1234567890", refresh_token: "fake-refresh" });
  return (customer as any).callHeaders;
}

describe("resolveCredentials without GOOGLE_ADS_DEVELOPER_TOKEN", () => {
  it("resolves, with an empty developer_token", () => {
    setEverythingButTheDeveloperToken();
    const creds = resolveCredentials(credsPath());
    expect(creds.developer_token).toBe("");
    expect(creds.refresh_token).toBe("x".repeat(30));
  });

  it("a blank value counts as unset", () => {
    setEverythingButTheDeveloperToken();
    process.env.GOOGLE_ADS_DEVELOPER_TOKEN = "   ";
    expect(resolveCredentials(credsPath()).developer_token).toBe("");
  });

  it("a set token is still passed through, trimmed", () => {
    setEverythingButTheDeveloperToken();
    process.env.GOOGLE_ADS_DEVELOPER_TOKEN = "  legacy-token  ";
    expect(resolveCredentials(credsPath()).developer_token).toBe("legacy-token");
  });

  it("a missing OAuth client is still refused, and the message does not ask for a developer token", () => {
    process.env.GOOGLE_ADS_REFRESH_TOKEN = "x".repeat(30);
    process.env.GOOGLE_ADS_CUSTOMER_ID = "1234567890";
    let message = "";
    try {
      resolveCredentials(credsPath());
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toContain("GOOGLE_ADS_CLIENT_ID");
    expect(message).not.toContain("GOOGLE_ADS_DEVELOPER_TOKEN");
  });
});

describe("format checks", () => {
  it("validateResolvedCredentials passes with no developer token", () => {
    expect(validateResolvedCredentials(resolved(""))).toEqual({ valid: true, issues: [] });
  });

  it("validateResolvedCredentials no longer enforces a 10-character developer token", () => {
    expect(validateResolvedCredentials(resolved("short")).valid).toBe(true);
  });

  it("validateResolvedCredentials still checks everything else", () => {
    const creds = { ...resolved(""), refresh_token: "short" };
    expect(validateResolvedCredentials(creds).issues).toEqual([
      "refresh_token too short (expected >=10 chars, got 5)",
    ]);
  });

  it("validateCredentials (startup env check) does not require the developer token", () => {
    setEverythingButTheDeveloperToken();
    expect(validateCredentials()).toEqual({ valid: true, missing: [] });
  });
});

describe("the developer-token header", () => {
  it.each([[undefined], [""], ["   "]])("is omitted when the token is %j", (token) => {
    const headers = headersFor(token);
    expect(Object.keys(headers).map((k) => k.toLowerCase())).not.toContain("developer-token");
  });

  it("is sent, trimmed, when a token is set", () => {
    expect(headersFor("  legacy-token  ")["developer-token"]).toBe("legacy-token");
  });

  it("googleAdsClientOptions leaves the key out entirely when there is no token", () => {
    const opts = googleAdsClientOptions({ client_id: "cid", client_secret: "cs", developer_token: "" });
    expect(opts).toEqual({ client_id: "cid", client_secret: "cs" });
  });
});

describe("mcp-google-ads-auth environment", () => {
  it("needs only the OAuth client", () => {
    const env = { GOOGLE_ADS_CLIENT_ID: "cid", GOOGLE_ADS_CLIENT_SECRET: "cs" };
    expect(readAuthCliEnv(env)).toEqual({ clientId: "cid", clientSecret: "cs", developerToken: "", missing: [] });
  });

  it("names only the missing client values", () => {
    expect(readAuthCliEnv({ GOOGLE_ADS_CLIENT_ID: "cid" }).missing).toEqual(["GOOGLE_ADS_CLIENT_SECRET"]);
  });

  it("passes a set developer token through", () => {
    const env = { GOOGLE_ADS_CLIENT_ID: "cid", GOOGLE_ADS_CLIENT_SECRET: "cs", GOOGLE_ADS_DEVELOPER_TOKEN: " t " };
    expect(readAuthCliEnv(env).developerToken).toBe("t");
  });
});
