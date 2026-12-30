# MCP Google Ads Server

An MCP (Model Context Protocol) server for the Google Ads API with built-in safeguards for review before changes go live. Production-proven with MCC (Manager Account) support, 92 tools for campaign management, reporting, and optimization. v1.2.0 adds Demand Gen campaign creation end-to-end.

## Quick install

Claude Code, one line. It needs your own Google Cloud OAuth client: create one first ([Setup](#setup)), then replace the placeholder values:

```bash
claude mcp add --env GOOGLE_ADS_CLIENT_ID=YOUR_CLIENT_ID --env GOOGLE_ADS_CLIENT_SECRET=YOUR_CLIENT_SECRET --env GOOGLE_ADS_REFRESH_TOKEN=YOUR_REFRESH_TOKEN --transport stdio mcp-google-ads -- npx -y mcp-google-ads
```

The server starts read-only. Set `GOOGLE_ADS_MCP_WRITE=true` to expose tools that change an account; new items are always created PAUSED.

<details>
<summary>Claude Desktop</summary>

Add this to `~/Library/Application Support/Claude/claude_desktop_config.json` (macOS), then fully quit and restart Claude Desktop:

```json
{
  "mcpServers": {
    "mcp-google-ads": {
      "command": "npx",
      "args": ["-y", "mcp-google-ads"],
      "env": {
        "GOOGLE_ADS_CLIENT_ID": "YOUR_CLIENT_ID",
        "GOOGLE_ADS_CLIENT_SECRET": "YOUR_CLIENT_SECRET",
        "GOOGLE_ADS_REFRESH_TOKEN": "YOUR_REFRESH_TOKEN"
      }
    }
  }
}
```

</details>

<details>
<summary>Codex CLI</summary>

Add this to `~/.codex/config.toml`:

```toml
[mcp_servers.mcp-google-ads]
command = "npx"
args = ["-y", "mcp-google-ads"]

[mcp_servers.mcp-google-ads.env]
GOOGLE_ADS_CLIENT_ID = "YOUR_CLIENT_ID"
GOOGLE_ADS_CLIENT_SECRET = "YOUR_CLIENT_SECRET"
GOOGLE_ADS_REFRESH_TOKEN = "YOUR_REFRESH_TOKEN"
```

</details>

## Features

- **MCC Support**: Works with Manager accounts and multiple client accounts
- **Auto-Context**: Detects which client account based on your working directory
- **Safe by Default**: All new items created in PAUSED state
- **Approval Workflow**: Enable items only after manual review
- **Validation**: Validates ads before creating to catch errors early
- **Resilience**: Circuit breakers, retry with backoff, and timeout handling (cockatiel)
- **Structured Logging**: Pino-based logging with build fingerprinting

## Skills

`skills/` holds runnable playbooks built on this server's tools. To use one in Claude Code, copy its folder into `~/.claude/skills/`.

- **[google-ads-program-audit](skills/google-ads-program-audit/SKILL.md)**: audits a stalled B2B Google Ads program, setup before assets, and ends in a stated theory of what to change next. Includes an offline conversion upload health check: rejected, partial or stopped CRM uploads and what each means for the bidder. Read-only. Also ships as a [Google Ads Script](skills/google-ads-program-audit/script/program-audit.gs) that runs the checks in Preview inside one account and prints to the Logs panel, with no server needed.
- **[google-ads-safe-changes](skills/google-ads-safe-changes/SKILL.md)**: how an agent changes an account through this server without anything going live by accident: write mode, PAUSED creates, approval before enabling, dry-run `confirm`, the 20% budget and bid ceiling, `expected_old` and the lead-form gate.
- **[google-ads-search-term-triage](skills/google-ads-search-term-triage/SKILL.md)**: a 6+ week keep / scale / block review of search terms, brand split from non-brand, deliberate conversions only; changes go through `google-ads-safe-changes`. Read-only.
- **[google-ads-budget-bid-planner](skills/google-ads-budget-bid-planner/SKILL.md)**: plans budget and bid moves on the marginal CPA of the last spend step over 6+ weeks, lost impression share split into budget and rank, and incrementality multipliers. Read-only.
- **[google-ads-paid-organic-overlap](skills/google-ads-paid-organic-overlap/SKILL.md)**: joins Search Console to the search-term report to read paid and organic overlap, with brand framed as an incrementality question. Read-only.
- **[google-ads-rsa-copy-review](skills/google-ads-rsa-copy-review/SKILL.md)**: judges RSA copy by impression-weighted Expected CTR (never Ad Strength), flags copy that echoes image text, checks landing-page match and drafts 30/90-safe replacements. Read-only.

`src/skillDocs.test.ts` fails if a skill names a tool this server doesn't register, or names a tool that writes without declaring `writes: true` in its frontmatter metadata. A skill that declares it must say that writes need `GOOGLE_ADS_MCP_WRITE=true`.

## Setup

Requires Node.js 22.12 or newer.

### 1. Your own Google Cloud project and OAuth client

Since 2.0.0 this package ships no OAuth client. You sign in through an OAuth
client in your own Google Cloud project, and that project's Google Ads API
access level decides what you can do. Without one, the server and
`npx mcp-google-ads-auth` print these steps and stop.

You need:
- A **Google Cloud project** with the **Google Ads API** enabled and **Explorer** (or higher) access
- An **OAuth client** (type Desktop app) in that project: its client ID and secret
- A **refresh token** for the Google account that can see your Ads accounts (step below)

#### Create the project and request access

1. Create a project in the [Google Cloud console](https://console.cloud.google.com/projectcreate). Give it a billing account: Google may reject access requests from projects on the Free Trial or with billing suspended.
2. Enable the [Google Ads API](https://console.cloud.google.com/apis/library/googleads.googleapis.com) in it. That grants **Test** access, which works on test accounts only.
3. On the [Google Ads API overview page](https://console.cloud.google.com/google/ads-apis/overview), apply for **Explorer** access. Review is automated and usually approves it.

#### Explorer access limits

Explorer is enough for reporting and day-to-day campaign management. It has these limits ([Google's access levels page](https://developers.google.com/google-ads/api/docs/api-policy/access-levels)):

- **2,880 operations a day** on live accounts, over a sliding 24 hours (test accounts: 15,000).
- **No keyword planning:** Keyword Planner, keyword ideas, audience insights and reach planning are refused, so `google_ads_keyword_volume` won't work.
- **No account creation or linking:** creating client accounts and manager-account links are refused.
- **No user management** and **no billing or payments** (billing setups, account budgets, invoices).
- **No multi-party approvals.**

Basic access lifts these limits. Applying for it requires brand verification of your OAuth consent screen.

#### Create the OAuth client

1. In your project, configure the [OAuth consent screen](https://console.cloud.google.com/auth/overview). While it is in Testing, add your own Google account as a test user.
2. Under [Credentials](https://console.cloud.google.com/apis/credentials), choose **Create credentials** → **OAuth client ID** → **Desktop app**.
3. Copy the client ID and secret into `GOOGLE_ADS_CLIENT_ID` and `GOOGLE_ADS_CLIENT_SECRET`.

#### Developer token

Not needed. Google retired developer tokens on 9 September 2026: access and quota now
come from the Cloud project, and the API ignores the token
([Google's notice](https://developers.google.com/google-ads/api/docs/api-policy/developer-token)).
Leave `GOOGLE_ADS_DEVELOPER_TOKEN` unset. If it is set, the server still sends it,
but a future major API version will reject the header, so remove it from your
config. Don't apply for a new one; Google no longer processes those requests.

#### Getting a Refresh Token

Bring your own OAuth client (the `client_id` / `client_secret` from the step
above) and run the bundled helper. It runs Google's installed-app loopback flow
**with PKCE (S256)** and prints your refresh token. It reads nothing from your
home directory and needs no shared OAuth keyfile.

```bash
export GOOGLE_ADS_CLIENT_ID="YOUR_CLIENT_ID.apps.googleusercontent.com"
export GOOGLE_ADS_CLIENT_SECRET="YOUR_CLIENT_SECRET"
node get-refresh-token.cjs
```

Your browser opens for Google sign-in; approve as the Google account that owns
the Ads data. On success the helper prints one line to stdout:

```
GOOGLE_ADS_REFRESH_TOKEN=1//0a...
```

Set that value in your environment (or `config.json`, below). The OAuth scope
requested is read from `config.json` (`oauth.scope`), falling back to
`config.example.json`, so the helper and the running server always request the
same scope. This MCP requests only the minimum scope it needs:
`https://www.googleapis.com/auth/adwords`.

> Do not run this with stdout redirected to a shared log file — the refresh
> token is printed to stdout by design.

Note: no developer token is needed (see [Developer token](#developer-token)).

### 2. Install

```bash
npm install mcp-google-ads
```

Or clone and build from source:

```bash
git clone https://github.com/mharnett/mcp-google-ads.git
cd mcp-google-ads
npm install
npm run build
```

**Security:** Never share your `.mcp.json` file or commit it to git -- it may contain API credentials. Add `.mcp.json` to your `.gitignore`.

### 3. Configure

```bash
cp config.example.json config.json
```

Edit `config.json` with your credentials:

```json
{
  "oauth": {
    "scope": "https://www.googleapis.com/auth/adwords"
  },
  "google_ads": {
    "client_id": "YOUR_CLIENT_ID.apps.googleusercontent.com",
    "client_secret": "YOUR_CLIENT_SECRET",
    "refresh_token": "YOUR_REFRESH_TOKEN",
    "mcc_customer_id": "123-456-7890"
  },
  "clients": {
    "my-client": {
      "customer_id": "111-222-3333",
      "name": "My Client",
      "folder": "/path/to/client/workspace"
    },
    "another-client": {
      "customer_id": "444-555-6666",
      "name": "Another Client",
      "folder": "/path/to/another/workspace"
    }
  },
  "defaults": {
    "create_paused": true,
    "label_prefix": "claude-",
    "require_approval_for_enable": true
  }
}
```

### Environment Variables

Alternatively, set credentials via environment variables (these override `config.json`):

| Variable | Required | Description |
|---|---|---|
| `GOOGLE_ADS_CLIENT_ID` | Yes | Client ID of your own OAuth client (Desktop app) |
| `GOOGLE_ADS_CLIENT_SECRET` | Yes | Client secret of that OAuth client |
| `GOOGLE_ADS_REFRESH_TOKEN` | Yes | OAuth 2.0 refresh token |
| `GOOGLE_ADS_DEVELOPER_TOKEN` | No | Retired by Google; leave unset. Sent only if set. See [Developer token](#developer-token) |
| `GOOGLE_ADS_MCP_WRITE` | No | Set to `true` to expose mutating tools (create/update/pause/enable/remove/apply). Default: read-only. |
| `GOOGLE_ADS_MCP_OVERRIDE_LOG` | No | JSONL file that records every `confirm_large_change` override (timestamp, tool, entity, old -> new, reason). Default: `overrides.jsonl` in the per-user config directory. |
| `GOOGLE_ADS_MCP_CHANGE_LOG` | No | JSONL file where budget changes (in place or a move to a new budget), tCPA / tROAS changes, final URL changes and pause/enable status changes record their before and after values, read by `google_ads_revert_change`. `off` turns it off. Default: `changes.jsonl` in the per-user config directory. Local only. |
| `GOOGLE_ADS_MCP_OVERRIDE_WEBHOOK_URL` | No | Slack-compatible incoming webhook; each override also posts one line here. A missing or failing webhook never fails the write. |
| `GOOGLE_ADS_MCP_OVERRIDE_SLACK_TOKEN` / `GOOGLE_ADS_MCP_OVERRIDE_SLACK_CHANNEL` | No | Slack bot token + channel id; when both are set each override posts via `chat.postMessage` and the webhook is skipped. `run-mcp.sh` sets these to the drak bot and #drak-ops. |
| `GOOGLE_ADS_REQUEST_LOG_PATH` | No | JSONL file for the per-request log: one line per Google Ads API call (UTC time, caller, host, pid, method, customer id, operation count, `validate_only`, status, and for a successful mutate the operation and resource name of each resource it wrote). Never tokens, headers, request bodies or GAQL. Default: `~/Library/Logs/google-ads-requests.jsonl` on macOS (rotated to `.1` at 20 MB); stderr on Linux, Windows, CI and Railway. The caller is `DRAK_JOB`, else `RAILWAY_SERVICE_NAME`, else the script name. |
| `GOOGLE_ADS_MCP_ALWAYS_LOAD` | No | Comma-separated tool names to mark as always-loaded, e.g. `google_ads_get_client_context,google_ads_gaql_query`. Default: unset (no tool is marked). |
| `MCP_GOOGLE_ADS_SKIP_STARTUP_CHECK` | No | Set to `1` to skip the auth query the server makes at startup. For tests that start it with fake credentials. |

### Always-loaded tools

Clients that defer tool schemas behind a tool-search step only load a tool
once it is searched for. Naming tools in `GOOGLE_ADS_MCP_ALWAYS_LOAD` stamps
them with `_meta: {"anthropic/alwaysLoad": true}` in `tools/list`, so those
tools are offered directly. Names that match no tool are ignored, and the
marker never exposes a tool that read-only mode hides.

### Read-only by default

The server ships read-only. Mutating tools (anything that creates, updates,
pauses, enables, removes, links, or applies) are hidden from the tool list
until you set `GOOGLE_ADS_MCP_WRITE=true` in the MCP server environment.
If a write tool is somehow invoked without that flag, the server returns a
clear error pointing at the env var.

This is deliberate: a casual chat message like "activate the Fundraising
campaign" should not move live ad spend without an explicit opt-in.

### 4. Add to Claude Code

Add to your Claude Code MCP settings (`~/.claude/settings.json` or project settings):

```json
{
  "mcpServers": {
    "google-ads": {
      "command": "node",
      "args": ["node_modules/mcp-google-ads/dist/index.js"]
    }
  }
}
```

Or if installed from source:

```json
{
  "mcpServers": {
    "google-ads": {
      "command": "node",
      "args": ["/path/to/mcp-google-ads/dist/index.js"]
    }
  }
}
```

Restart Claude Code.

**Claude Desktop:** Add to `~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) or `%APPDATA%\Claude\claude_desktop_config.json` (Windows).

## Usage

### Workflow

```
1. cd into client folder → auto-detects account context
2. Ask Claude to create campaigns/ads → all created PAUSED
3. Review in Google Ads UI or Editor
4. Tell Claude to enable approved items
5. Claude enables (requires your approval prompt)
```

### Available Tools (92)

The tables below describe 47 of the 92. `src/tools.ts` has every tool, with its full description and arguments.

#### Context & Discovery
| Tool | Description |
|------|-------------|
| `google_ads_get_client_context` | Detect which account from working directory |
| `google_ads_list_campaigns` | List all campaigns with status and metrics |
| `google_ads_list_ad_groups` | List ad groups in a campaign |
| `google_ads_list_pending_changes` | Show PAUSED campaigns, ad groups, ads and keywords with a claude- label, with totals; a large result is paged |
| `google_ads_list_conversion_actions` | List conversion actions |

#### Campaign Management
| Tool | Description |
|------|-------------|
| `google_ads_create_campaign` | Create campaign (PAUSED). Supports SEARCH + DEMAND_GEN channels, richer bidding (MANUAL_CPC / MAXIMIZE_CLICKS / MAXIMIZE_CONVERSIONS / TARGET_CPA), geo + language targeting, start/end dates |
| `google_ads_create_ad_group` | Create ad group (PAUSED). `type` accepts SEARCH_STANDARD (default) or DEMAND_GEN_MULTI_ASSET_AD_GROUP |
| `google_ads_create_responsive_search_ad` | Create RSA with validation (PAUSED) |
| `google_ads_create_image_asset` | Upload PNG/JPG/GIF image asset (validates ≤5MB, ≥600×314) for use in Demand Gen ads |
| `google_ads_create_demand_gen_multi_asset_ad` | Create a Demand Gen multi-asset ad (PAUSED) — validates char/count caps before API call, fails fast if ad_group isn't DG; images only (videos refused), read back after create |
| `google_ads_create_demand_gen_video_responsive_ad` | Create a Demand Gen video ad (PAUSED) with YouTube video, logo and CTA assets; `validate_only` supported; read back after create |
| `google_ads_create_keywords` | Create keywords (PAUSED); warns in `keyword_guard` when a negative already in place would block one (see [Negative Keywords](#negative-keywords)) |
| `google_ads_enable_keywords` | Enable PAUSED keywords (make LIVE) — **requires approval**; warns in `keyword_guard` when a negative already in place would block one (see [Negative Keywords](#negative-keywords)) |
| `google_ads_validate_ad` | Validate RSA without creating; warns on editorial-policy risks |
| `google_ads_enable_items` | Enable items (make LIVE) — **requires approval** |
| `google_ads_pause_items` | Pause active items |
| `google_ads_pause_keywords` | Pause specific keywords |
| `google_ads_update_campaign_budget` | Update campaign daily budget |
| `google_ads_revert_change` | Restore a recorded budget, budget swap, tCPA / tROAS, final URL or status change to its before-value; refuses if the live value moved since. Dry run by default |

#### Asset Links
| Tool | Description |
|------|-------------|
| `google_ads_link_asset_to_campaign` | Link a sitelink, callout, structured snippet or lead form to campaigns (link created PAUSED; labels each campaign) |
| `google_ads_link_asset_to_ad_group` | Link an asset to ad groups (PAUSED; labels each ad group); skips an ad group whose link already exists, ENABLED or PAUSED; warns when enabling would leave fewer than 4 ad-group sitelinks |
| `google_ads_link_asset_to_customer` | Link an asset at the account level (PAUSED) |
| `google_ads_enable_asset_links` | Enable PAUSED asset links by resource name, with a per-link result; labels each link's campaign or ad group |
| `google_ads_pause_asset_links` | Pause asset links by resource name; labels each link's campaign or ad group |

#### Tracking & URLs
| Tool | Description |
|------|-------------|
| `google_ads_get_campaign_tracking` | Get tracking templates and URL parameters |
| `google_ads_update_campaign_tracking` | Update tracking templates |

#### Campaign Audiences
| Tool | Description |
|------|-------------|
| `google_ads_update_campaign_audience_mode` | Switch campaigns' audiences between Observation and Targeting (dry-run by default) |
| `google_ads_attach_campaign_user_list` | Attach a user list to campaigns, or exclude it (dry-run by default) |

#### Negative Keywords
| Tool | Description |
|------|-------------|
| `google_ads_create_shared_set` | Create shared negative keyword list |
| `google_ads_link_shared_set` | Link shared set to campaign |
| `google_ads_unlink_shared_set` | Unlink shared set from campaign |
| `google_ads_add_shared_negatives` | Add keywords to shared negative list |
| `google_ads_remove_shared_negatives` | Remove keywords from shared list |
| `google_ads_add_campaign_negatives` | Add campaign-level negatives |
| `google_ads_remove_campaign_negatives` | Remove campaign-level negatives |
| `google_ads_remove_campaign_locations` | Remove targeted locations from a campaign (dry-run by default; refuses leaving it worldwide) |
| `google_ads_remove_adgroup_negatives` | Remove ad group-level negatives |

The add tools (`google_ads_add_shared_negatives`, `google_ads_add_campaign_negatives`, `google_ads_add_adgroup_negatives`) check before writing:
- **Refused:** a negative that would block an ENABLED or PAUSED keyword in scope, named with its ad group and campaign. Override with `confirm_override: true` and a non-empty `reason`; the override is logged. A shared list attached at the account level is checked against every keyword in the account.
- **Warned, still written:** a one-word BROAD negative; a negative already covered by one in place (an account-level list, a list attached to the campaign, the campaign's or ad group's own negatives, or the same shared list); an existing negative that already blocks a live keyword in scope. Warnings come back in `negative_guard.warnings`.
- **Reported:** a shared list's `blast_radius`, the campaigns it applies to, or the whole account.

The reverse check runs when keywords are added: `google_ads_create_keywords` reads the negatives already in place for the ad group (account-level lists, lists attached to its campaign, the campaign's negatives and the ad group's own) and lists each keyword one of them would block in `keyword_guard.conflicts`, naming the negative and where it lives. Warn-only: the keywords are still written. Negatives get no close variants, so "scanner" does not block "scanners". A failed read of the negatives is a warning, never a refusal.

The same check runs when keywords are enabled, since that is when a blocked PAUSED keyword would start serving: `google_ads_enable_keywords` reads each keyword's text, match type, ad group and campaign, then the negatives in place for its ad group, and lists each blocked keyword in `keyword_guard.conflicts` with its ad group named. Warn-only: every keyword is still enabled. A failed read, a malformed resource name or a keyword not found is a warning in `keyword_guard.warnings`.

#### Performance & Reporting
| Tool | Description |
|------|-------------|
| `google_ads_keyword_performance` | Keyword metrics with quality score |
| `google_ads_keyword_performance_by_conversion` | Keyword metrics by conversion action |
| `google_ads_ad_performance` | Ad-level performance metrics |
| `google_ads_ad_performance_by_conversion` | Ad metrics by conversion action |
| `google_ads_search_term_report` | Search term query report |
| `google_ads_search_term_report_by_conversion` | Search terms by conversion action |
| `google_ads_search_term_insights` | Search term category insights |
| `google_ads_search_term_insight_terms` | Terms within insight categories |
| `google_ads_keyword_volume` | Keyword planner volume estimates |

#### Advanced
| Tool | Description |
|------|-------------|
| `google_ads_gaql_query` | Run raw GAQL queries |

### Example Commands

```
# Check which account you're working with
"What Google Ads account am I connected to?"

# List campaigns
"Show me all campaigns in this account"

# Create a new campaign
"Create a Search campaign for brand terms with $50/day budget"

# Check what's pending review
"What changes are pending my review?"

# After reviewing in Google Ads UI
"Enable the approved ads in the Brand campaign"

# Performance analysis
"Show me keyword performance for the last 30 days, sorted by cost"

# Run custom GAQL
"Run a GAQL query to get all ad groups with CTR below 2%"
```

### Example: Create a Demand Gen Campaign End-to-End

```
# 1. Campaign: $75/day, DEMAND_GEN channel, MAXIMIZE_CONVERSIONS default,
#    targeting Alaska (21134) + Maine (21141) in English
google_ads_create_campaign({
  name: "DG - Spring Promo",
  daily_budget: 75,
  channel_type: "DEMAND_GEN",
  geo_target_ids: ["21134", "21141"],
  start_date: "2026-05-01",
  end_date: "2026-06-30"
})
# → campaign_id: 555123

# 2. Ad group: DEMAND_GEN_MULTI_ASSET_AD_GROUP
google_ads_create_ad_group({
  campaign_id: "555123",
  name: "DG AG 1",
  type: "DEMAND_GEN_MULTI_ASSET_AD_GROUP"
})
# → ad_group_id: 555456

# 3. Image assets (PNG/JPG/GIF, ≥600×314, ≤5MB). Returns {asset_id, ...}
google_ads_create_image_asset({ name: "hero-landscape", file_path: "/abs/path/hero.png" })
# → asset_id: 42001
google_ads_create_image_asset({ name: "hero-square",    file_path: "/abs/path/square.png" })
# → asset_id: 42002
google_ads_create_image_asset({ name: "logo",           file_path: "/abs/path/logo.png" })
# → asset_id: 42003

# 4. Demand Gen multi-asset ad (PAUSED). Validates char + count caps first.
google_ads_create_demand_gen_multi_asset_ad({
  ad_group_id: "555456",
  final_urls: ["https://example.com/spring"],
  business_name: "Example Org",
  call_to_action: "LEARN_MORE",
  marketing_image_asset_ids: ["42001"],          // 1.91:1 landscape, ≥1 required
  square_marketing_image_asset_ids: ["42002"],   // 1:1 optional
  logo_image_asset_ids: ["42003"],               // logo optional
  headlines: ["Spring Sale Now On", "Save 20% Today"],     // max 5, ≤40 chars each
  descriptions: ["Shop the latest looks.", "Free returns."]   // max 5, ≤90 chars each
})
# → resource_name: customers/.../adGroupAds/555456~67890000
```

After all four calls the campaign, ad group, and ad all live in your account in PAUSED state and are labeled `claude-MM-DD-YY`. Review in the Google Ads UI, then enable via `google_ads_enable_items`.

## Safety Features

1. **Everything starts PAUSED** — Nothing goes live until you explicitly enable it. Asset links (sitelinks, callouts, snippets, lead forms) are created PAUSED too and serve only once `google_ads_enable_asset_links` enables them
2. **Label tracking** — Every create and edit stamps a `claude-MM-DD-YY` label (the America/Los_Angeles date, whatever the server's time zone) on the campaign, ad group, ad or keyword it changed. Budgets, campaign-level criteria and negative keywords cannot carry a label, so the campaign or ad group they belong to gets it; so does the campaign or ad group of an asset link when it is created, paused or enabled (an account-level link has none, and the result says so). Assets and shared sets cannot be labeled at all, and the tool result says so
3. **Validation** — Ads are validated before creation (headline/description lengths, etc.)
4. **Approval prompts** — The `enable_items` tool requires explicit approval in Claude Code
5. **Client isolation** — Working directory determines which account, preventing cross-client mistakes
6. **Magnitude ceilings** — `update_campaign_budget` refuses a change larger than ±20% of the current budget unless `confirm_large_change: true` and a non-empty `reason` are passed; `update_campaign_bidding` does the same for targets. Every override is logged (see `GOOGLE_ADS_MCP_OVERRIDE_LOG`)
7. **`expected_old`** — Update tools accept an optional `expected_old`: the value you believe you are overwriting. If the live value differs, the tool refuses, returns current vs expected and makes no write
9. **Revert** — Budget changes (in place or a move to a new budget), tCPA / tROAS changes within one strategy, final URL changes and pause/enable status changes record their before-value locally (see `GOOGLE_ADS_MCP_CHANGE_LOG`); `google_ads_revert_change` restores it only while the live value is still what the change set, the same compare as `expected_old`
8. **Write guards (per-client policy)** — URL lint on every tool that sets a landing URL, tracking template or URL suffix; a campaign-name timeframe check on create, rename and end-date changes; an RTG check on audience attach. Rules come from the client's own `<client folder>/google_ads/config/write_guards.json`. With no file nothing runs and the result says `write_guards.source: "default-off"`. A finding refuses the write with the reason unless `confirm_override: true` and a non-empty `reason` are passed; overrides are logged like the magnitude ceilings. See [Write guards](#write-guards)
9. **Negative-keyword guardrails (always on)** — Adding a negative that would block a live keyword in scope is refused unless overridden with a reason; one already covered by a negative in place, or an existing negative that blocks a live keyword, comes back as a warning. Adding or enabling a keyword that a negative in place would block is a warning too (`keyword_guard`), never a refusal. See [Negative Keywords](#negative-keywords)

### Write guards

`write_guards.json` sits next to `platform_policy.yaml` in the client folder. JSON, not YAML. An unknown key, a wrong type or invalid JSON refuses the write, so a typo can never switch a check off without anyone noticing. Both sections are optional. Leave one out and its checks do not run.

```json
{
  "url_lint": {
    "required_params": [],
    "sources": ["google", "linkedin", "bing"],
    "mediums": ["search_pd", "display", "retargeting"],
    "source_medium_pairs": { "google": ["search_pd", "display", "retargeting"] },
    "content_format": {
      "placement_types": ["BAN", "LGF", "PS", "PV"],
      "cta_styles": ["C", "L", "NC"],
      "funnel_stages": ["AW", "CO", "EV"]
    },
    "sf_src_cmpid": { "pattern": "^[a-zA-Z0-9]{15}([a-zA-Z0-9]{3})?$", "description": "15- or 18-char CRM campaign id" },
    "url_rules": { "require_https": true, "no_spaces": true, "no_duplicate_params": true },
    "value_rules": { "no_spaces": true, "case_sensitive_source": true, "case_sensitive_medium": true },
    "utm_campaign_max_length": 80,
    "extra_macros": []
  },
  "name_tokens": { "timeframe": true, "rtg": true, "max_name_length": 80 }
}
```

- **url_lint** uses the same keys as a Python UTM rules file, so the values can be copied across. Final URLs must be absolute (`https` when `require_https` is set). Tracking templates must contain an `{lpurl}` macro and are not linted as final URLs. A final URL suffix is linted as a query string. Every `{macro}` must be a ValueTrack parameter (`{lpurl}`, `{campaignid}`, `{creative}`, …), a custom `{_name}` parameter, an `{if…:}` conditional or one listed in `extra_macros`. A parameter whose value is a macro skips the vocabulary checks. Only set `required_params` if every landing URL in the account carries UTMs in the URL itself. Accounts that add UTMs through a tracking template would otherwise be refused on every final URL.
- **name_tokens** applies to 11-segment dot-separated campaign names. Names with any other shape are not checked. `timeframe`: the last segment (`Q4_26`, `H2_26`, `Dec26`, `2026`, `Ever`) must contain the flight's end date. `Ever` means no end date, and Google's 2037 no-end sentinel counts as no end. `rtg`: a description containing `RTG` or `Retargeting` requires the campaign to target a site-visitor list (remarketing, rule-based or external remarketing) once the audience is attached. `max_name_length`: a cap on campaign-name length for create and rename.

Each guarded tool returns a `write_guards` block. It shows which checks ran, the findings and whether an override let the write through. Dry runs show the findings and never refuse. Which tool runs which check is registered in `src/writeGuards.ts` (`WRITE_TOOL_GUARDS`), and a contract test fails if a write tool gains a URL field that is neither linted nor skipped with a reason.

## Adding New Clients

Edit `config.json` to add clients. Map each client to a working directory:

```json
{
  "clients": {
    "client-slug": {
      "customer_id": "123-456-7890",
      "name": "Client Name",
      "folder": "/path/to/client/workspace"
    }
  }
}
```

No server restart needed — config is read on each request.

## Troubleshooting

### "No client found for working directory"
- Make sure you're in a folder that matches one of your `clients` entries
- Check that the folder path in config.json matches exactly

### "Developer token not approved" or an access-level error
- Developer tokens no longer set access: your Cloud project's Google Ads API access level does
- A new project starts at Test (test accounts only); apply for Explorer on the
  [Google Ads API overview page](https://console.cloud.google.com/google/ads-apis/overview)

### "Authentication failed"
- Refresh token may be expired — regenerate it
- Check that client_id and client_secret are correct

## License

MIT — see [LICENSE](LICENSE) for details.
