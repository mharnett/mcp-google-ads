// ============================================
// SETUP INSTRUCTIONS (bring your own OAuth client)
// ============================================
// Since 2.0.0 the package ships no OAuth client, client secret or developer
// token (developer tokens are optional since Google sunset them on 2026-09-09). Every user signs in through an OAuth client in their own Google Cloud
// project, and that project's Google Ads API access level sets what they can
// do. These messages are what a user sees when something is missing: plain
// steps, no stack trace.

export const SETUP_URL = "https://github.com/mharnett/mcp-google-ads#setup";

const CLOUD_STEPS: string[] = [
  "This server signs in to Google Ads through your own OAuth client. Set one up once:",
  "",
  "  1. Create a Google Cloud project: https://console.cloud.google.com/projectcreate",
  "  2. Enable the Google Ads API in it:",
  "       https://console.cloud.google.com/apis/library/googleads.googleapis.com",
  "  3. Request Explorer access on the Google Ads API overview page:",
  "       https://console.cloud.google.com/google/ads-apis/overview",
  "     Explorer access is usually approved automatically. It allows 2,880 operations a day",
  "     on live accounts and excludes keyword planning, account creation and linking, user",
  "     management and billing.",
  "  4. Configure the OAuth consent screen, then create an OAuth client of type \"Desktop app\":",
  "       https://console.cloud.google.com/apis/credentials",
  "  5. Set its values in your MCP client config (or shell):",
  "       GOOGLE_ADS_CLIENT_ID=<client id>.apps.googleusercontent.com",
  "       GOOGLE_ADS_CLIENT_SECRET=<client secret>",
];

/**
 * Message for a user with no OAuth client (or only half of one).
 * `missing` lists the env var names that are unset.
 */
export function ownOAuthClientSetupMessage(missing: string[]): string {
  const lines = [
    `Missing ${missing.join(", ")}: set up your own OAuth client.`,
    "",
    ...CLOUD_STEPS,
  ];
  lines.push(
    "",
    "Then run `npx mcp-google-ads-auth` to sign in and pick an account.",
    "",
    `Full guide: ${SETUP_URL}`,
  );
  return lines.join("\n");
}
