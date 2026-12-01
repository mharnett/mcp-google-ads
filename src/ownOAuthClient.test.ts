// ============================================
// Bring-your-own OAuth client (2.0.0)
// ============================================
// The published package no longer carries a built-in OAuth client, client
// secret or developer token. A user with no client of their own must get
// setup instructions (create a Google Cloud project, enable the Google Ads
// API, request access, create a Desktop OAuth client, set the env vars),
// never a stack trace and never a hint that "this build" lost something.

import { spawn, spawnSync } from "child_process";
import { existsSync, mkdtempSync, rmSync } from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ENV_KEYS = [
  "GOOGLE_ADS_CLIENT_ID",
  "GOOGLE_ADS_CLIENT_SECRET",
  "GOOGLE_ADS_DEVELOPER_TOKEN",
  "GOOGLE_ADS_REFRESH_TOKEN",
  "GOOGLE_ADS_CUSTOMER_ID",
  "GOOGLE_ADS_MCC_CUSTOMER_ID",
  "EMBEDDED_CLIENT_ID",
  "EMBEDDED_CLIENT_SECRET",
  "EMBEDDED_DEVELOPER_TOKEN",
];

// Fake values, split so secret scanners don't read them as real.
const FAKE_CLIENT_ID = "123456789012-" + "fakefakefakefakefake.apps.googleusercontent.com";
const FAKE_CLIENT_SECRET = "GOCSPX" + "-fakefakefakefakefake";
const FAKE_DEV_TOKEN = "fake-dev-token-" + "1234567890";

const DIST_AUTH_CLI = path.resolve(__dirname, "..", "dist", "auth-cli.js");
const DIST_SERVER = path.resolve(__dirname, "..", "dist", "index.js");
const STACK_FRAME = /^\s+at\s.+[:(]/m;

/** The parts every missing-client message must carry. */
function expectSetupInstructions(text: string): void {
  expect(text).toMatch(/your own OAuth client/i);
  expect(text).toMatch(/Google Cloud project/i);
  expect(text).toMatch(/Enable the Google Ads API/i);
  expect(text).toMatch(/Explorer access/i);
  expect(text).toMatch(/Desktop app/i);
  expect(text).toContain("GOOGLE_ADS_CLIENT_ID");
  expect(text).toContain("GOOGLE_ADS_CLIENT_SECRET");
  expect(text).toContain("https://github.com/mharnett/mcp-google-ads#setup");
  expect(text).not.toMatch(/embedded/i);
  expect(text).not.toMatch(/this build/i);
  expect(text).not.toMatch(STACK_FRAME);
}

let saved: Record<string, string | undefined> = {};
let tmpDir: string;

beforeEach(() => {
  saved = {};
  for (const k of ENV_KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  tmpDir = mkdtempSync(path.join(os.tmpdir(), "mcp-gads-own-client-"));
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] !== undefined) process.env[k] = saved[k];
    else delete process.env[k];
  }
  if (tmpDir && existsSync(tmpDir)) rmSync(tmpDir, { recursive: true, force: true });
  vi.resetModules();
});

const freshCredsPath = () => path.join(tmpDir, `creds-${Math.random().toString(36).slice(2)}.json`);

function setEverythingButTheClient(): void {
  process.env.GOOGLE_ADS_DEVELOPER_TOKEN = "x".repeat(30);
  process.env.GOOGLE_ADS_REFRESH_TOKEN = "x".repeat(30);
  process.env.GOOGLE_ADS_CUSTOMER_ID = "1234567890";
}

function messageOf(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    return (err as Error).message;
  }
  return "";
}

describe("resolveCredentials without the user's own OAuth client", () => {
  it("throws setup instructions when the client id and secret are missing", async () => {
    setEverythingButTheClient();
    const { resolveCredentials } = await import("./credentials.js");
    const message = messageOf(() => resolveCredentials(freshCredsPath()));
    expect(message).not.toBe("");
    expectSetupInstructions(message);
  });

  it("throws setup instructions when only the secret is missing", async () => {
    setEverythingButTheClient();
    process.env.GOOGLE_ADS_CLIENT_ID = "x".repeat(30);
    const { resolveCredentials } = await import("./credentials.js");
    const message = messageOf(() => resolveCredentials(freshCredsPath()));
    expect(message).toContain("GOOGLE_ADS_CLIENT_SECRET");
    expect(message).toMatch(/Google Cloud project/);
  });

  it("ignores EMBEDDED_* values: there is no built-in client to fall back to", async () => {
    setEverythingButTheClient();
    process.env.EMBEDDED_CLIENT_ID = FAKE_CLIENT_ID;
    process.env.EMBEDDED_CLIENT_SECRET = FAKE_CLIENT_SECRET;
    process.env.EMBEDDED_DEVELOPER_TOKEN = FAKE_DEV_TOKEN;
    vi.resetModules();
    const { resolveCredentials } = await import("./credentials.js");
    expect(messageOf(() => resolveCredentials(freshCredsPath()))).toMatch(/your own OAuth client/i);
  });

  it("ignores an EMBEDDED_DEVELOPER_TOKEN: the developer token comes from the user too", async () => {
    process.env.GOOGLE_ADS_CLIENT_ID = "y".repeat(30);
    process.env.GOOGLE_ADS_CLIENT_SECRET = "z".repeat(30);
    process.env.GOOGLE_ADS_REFRESH_TOKEN = "x".repeat(30);
    process.env.GOOGLE_ADS_CUSTOMER_ID = "1234567890";
    process.env.EMBEDDED_DEVELOPER_TOKEN = FAKE_DEV_TOKEN;
    vi.resetModules();
    const { resolveCredentials } = await import("./credentials.js");
    expect(messageOf(() => resolveCredentials(freshCredsPath()))).toContain("GOOGLE_ADS_DEVELOPER_TOKEN");
  });

  it("still resolves when the user supplies their own client", async () => {
    setEverythingButTheClient();
    process.env.GOOGLE_ADS_CLIENT_ID = "y".repeat(30);
    process.env.GOOGLE_ADS_CLIENT_SECRET = "z".repeat(30);
    const { resolveCredentials } = await import("./credentials.js");
    const resolved = resolveCredentials(freshCredsPath());
    expect(resolved.client_id).toBe("y".repeat(30));
    expect(resolved.client_secret).toBe("z".repeat(30));
  });

  it("keeps the auth-helper hint for a user whose client is set but who has not signed in", async () => {
    process.env.GOOGLE_ADS_CLIENT_ID = "y".repeat(30);
    process.env.GOOGLE_ADS_CLIENT_SECRET = "z".repeat(30);
    process.env.GOOGLE_ADS_DEVELOPER_TOKEN = "x".repeat(30);
    const { resolveCredentials } = await import("./credentials.js");
    const message = messageOf(() => resolveCredentials(freshCredsPath()));
    expect(message).toMatch(/npx mcp-google-ads-auth/);
    expect(message).not.toMatch(/Google Cloud project/i);
  });
});

describe("mcp-google-ads-auth without the user's own OAuth client", () => {
  function runAuthCli(extraEnv: Record<string, string> = {}) {
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (v !== undefined && !ENV_KEYS.includes(k)) env[k] = v;
    }
    Object.assign(env, extraEnv);
    return spawnSync(process.execPath, [DIST_AUTH_CLI], {
      env,
      encoding: "utf8",
      timeout: 20_000,
      stdio: ["ignore", "pipe", "pipe"],
    });
  }

  it("prints setup instructions and exits 2, with no stack trace and no browser", () => {
    const r = runAuthCli();
    expect(r.status).toBe(2);
    const out = `${r.stdout}${r.stderr}`;
    expectSetupInstructions(out);
    expect(out).not.toMatch(/Opening your browser/);
  });

  it("does not fall back to EMBEDDED_* values set at run time", () => {
    const r = runAuthCli({
      EMBEDDED_CLIENT_ID: FAKE_CLIENT_ID,
      EMBEDDED_CLIENT_SECRET: FAKE_CLIENT_SECRET,
    });
    expect(r.status).toBe(2);
    expectSetupInstructions(`${r.stdout}${r.stderr}`);
  });
});

describe("MCP server without the user's own OAuth client", () => {
  /** Start the built server with no client, call one read tool, return its result text. */
  async function callToolWithoutClient(): Promise<{ isError: boolean; text: string }> {
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (v !== undefined && !ENV_KEYS.includes(k)) env[k] = v;
    }
    env.MCP_GOOGLE_ADS_SKIP_STARTUP_CHECK = "1";
    env.GOOGLE_ADS_REQUEST_LOG_PATH = path.join(tmpDir, "requests.jsonl");
    const child = spawn(process.execPath, [DIST_SERVER], { env, stdio: ["pipe", "pipe", "pipe"] });
    const send = (msg: object) => child.stdin.write(`${JSON.stringify(msg)}\n`);
    try {
      return await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("no tools/call response in 15s")), 15_000);
        let buf = "";
        child.stdout.on("data", (chunk) => {
          buf += chunk.toString();
          for (const line of buf.split("\n")) {
            if (!line.trim().startsWith("{")) continue;
            const msg = JSON.parse(line);
            if (msg.id === 2) {
              clearTimeout(timer);
              resolve({ isError: Boolean(msg.result?.isError), text: msg.result?.content?.[0]?.text ?? "" });
            }
          }
        });
        send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "t", version: "0" } } });
        send({ jsonrpc: "2.0", method: "notifications/initialized" });
        send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "google_ads_list_campaigns", arguments: {} } });
      });
    } finally {
      child.kill();
    }
  }

  it("answers a tool call with setup instructions and no stack trace", async () => {
    const { isError, text } = await callToolWithoutClient();
    expect(isError).toBe(true);
    const body = JSON.parse(text);
    expect(body.details).toBeUndefined();
    expect(body.action_required).toMatch(/own OAuth client/i);
    expectSetupInstructions(body.message);
    expect(text).not.toMatch(/\\n\s+at\s/);
  }, 20_000);
});

describe("classifyError and CredentialsSetupError", () => {
  it("passes a setup error through unchanged, even when its text mentions a refresh token", async () => {
    const { CredentialsSetupError, classifyError } = await import("./errors.js");
    const err = new CredentialsSetupError("Missing refresh token: run npx mcp-google-ads-auth");
    expect(classifyError(err)).toBe(err);
  });
});
