#!/usr/bin/env node

import { config as dotenvConfig } from "dotenv";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

// On Windows, `new URL(import.meta.url).pathname` returns '/C:/path' with a
// leading slash that breaks path.join. fileURLToPath is the correct
// cross-platform conversion from file:// URL to a native OS path.
const __moduleDir = dirname(fileURLToPath(import.meta.url));

// quiet: true -- dotenv v17 prints a tip line to stdout by default, which
// corrupts MCP JSON-RPC and breaks Claude Desktop on first launch. See #2.
dotenvConfig({ path: join(__moduleDir, "..", ".env"), quiet: true });

import { Server, type Tool } from "@modelcontextprotocol/server";
import { serveStdio, StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { tools } from "./tools.js";
import {
  assertWriteAllowed,
  filterTools,
  isWriteEnabled,
} from "./writeGate.js";
import { sharedSetLinkWarning } from "./gaqlSharedSetGuard.js";
import { claudeAuditLabel, AUTO_CLAUDE_LABEL_RE } from "./claudeLabel.js";
import {
  buildBiddingCampaignUpdate, BIDDING_TYPE_ENUM_TO_NAME,
  wouldDetachPortfolioStrategy, PortfolioDetachBlocked,
  computeMagnitudeDeltaPct, exceedsMagnitudeCeiling, isStrategyLooseningChange,
  DEFAULT_MAGNITUDE_CEILING_PCT,
  assertStrategySupportedForChannel,
} from "./biddingUpdate.js";
import { evaluateBudgetChange, formatDollarsFromMicros, assertExpectedOld, idOf, ExpectedOldMismatch, MagnitudeCeilingBlocked, type ExpectedOldField } from "./writeGuards.js";
import { recordOverride, type OverrideLogTarget } from "./overrideLog.js";
import {
  RevertRefused,
  evaluateBidRestore,
  planRevert,
  readChanges,
  recordChanges,
  resolveChangeLogPath,
  type ChangeLogResult,
  type ChangeValue,
  type NewChange,
  type StatusEntityType,
} from "./changeLog.js";
import { buildAdRotationCampaignUpdate, AD_SERVING_OPTIMIZATION_STATUS, AD_SERVING_OPTIMIZATION_STATUS_ENUM_TO_NAME } from "./adRotationUpdate.js";
import { buildGeoTargetTypeCampaignUpdates, POSITIVE_GEO_TARGET_TYPE } from "./geoTargetTypeUpdate.js";
import { buildCampaignEndDateUpdates, normalizeEndDate } from "./campaignEndDate.js";
import { planRecommendationSubscriptionChanges, recommendationTypeEnum, type SubscriptionStatus } from "./recommendationSubscriptionUpdate.js";
import {
  AUDIENCE_CRITERION_TYPES,
  audienceModeOf,
  buildAudienceModeUpdate,
  buildCampaignUserListCriterion,
  describeRestrictions,
  effectiveAudienceMode,
  observationAttachRefusal,
  type AdGroupAudienceState,
  type AudienceMode,
  type CurrentAudienceMode,
} from "./campaignAudience.js";
import { buildNetworkSettingsCampaignUpdates, type NetworkSettingsInput } from "./networkSettingsUpdate.js";
import {
  resolveLanguageCodes,
  planLanguageChanges,
  normalizeChannelId,
  buildYouTubeChannelExclusions,
  buildAdGroupTargetingCriteria,
  buildCustomAudience,
  buildLookalikeUserList,
  buildVideoInventoryUpdate,
  type ExistingLanguageCriterion,
  type AdGroupTargetingInput,
  type CustomAudienceInput,
  type LookalikeInput,
  type VideoInventoryInput,
} from "./videoTargeting.js";
import { validateRsa } from "./validateRsa.js";
import { checkEditorialPolicy } from "./editorialWarnings.js";
import {
  validateRemoveInput,
  buildRemovePreview,
  orderRemovalsChildUp,
  normalizeRemoveArgs,
  coerceStringArray,
  type RemoveArgs,
} from "./removeHelpers.js";
import {
  normalizeUpdateAssetUrlsArgs,
  normalizePauseAssetLinksArgs,
  buildUpdateUrlsDryRun,
  buildPauseLinksDryRun,
  normalizeCreateSitelinkArgs,
  buildCreateSitelinkDryRun,
  normalizeReplaceSitelinkArgs,
  buildReplaceSitelinkDryRun,
  partitionAssetLinksByParentStatus,
  normalizeCreateCalloutArgs,
  buildCreateCalloutDryRun,
  normalizeCreateStructuredSnippetArgs,
  buildCreateStructuredSnippetDryRun,
  normalizeLinkAssetToCustomerArgs,
  buildLinkAssetToCustomerDryRun,
  normalizeUpdateDemandGenMultiAssetAdArgs,
  type UpdateDemandGenMultiAssetAdInput,
} from "./assetHelpers.js";
import { verifyCreatedDgAd, readBackErrorDetail } from "./dgAdReadBack.js";
import {
  normalizeLinkAssetToAdGroupArgs,
  runLinkAssetToAdGroup,
  type AdGroupAssetState,
} from "./adGroupAssetLink.js";
import {
  normalizeLinkAssetToCampaignArgs,
  runLinkAssetToCampaign,
  type CampaignAssetState,
} from "./campaignAssetLink.js";
import {
  ENABLE_PATH,
  PARENT_LABEL_NOTE as ASSET_LINK_PARENT_LABEL_NOTE,
  LINK_PARENT_LABEL_NOTE,
  PAUSE_PARENT_LABEL_NOTE,
  ACCOUNT_LINK_LABEL_NOTE,
  normalizeEnableAssetLinksArgs,
  parseAssetLinkTarget,
  planEnableAssetLinks,
  buildEnableAssetLinksDryRun,
  labelParentOf,
  withSkipReasons,
  type AssetLinkTarget,
  type AssetLinkState,
  type EnableLinkRow,
} from "./assetLinkEnable.js";
import {
  buildCampaignCreatePayload,
  type CampaignCreateInput,
  assertLeadFormExplicitlyRequested,
} from "./campaignBuilder.js";
import {
  buildExperimentPayload,
  buildControlArmPayload,
  buildTreatmentArmPayload,
  experimentIdFromResourceName,
  campaignIdFromResourceName,
  type ExperimentCreateInput,
} from "./experimentBuilder.js";
import {
  buildAdGroupCreatePayload,
  type AdGroupTypeName,
} from "./adGroupBuilder.js";
import {
  buildVideoAdUpdateResource,
  checkYoutubeVisibility,
  planVideoUpdate,
  validateYoutubeVideoInputs,
  type VisibilityResult,
} from "./videoAdVideos.js";
import {
  prepareImageForUpload,
  type ImageInput,
} from "./imageAsset.js";
import {
  validateLeadFormInput,
  buildLeadFormAssetPayload,
  summarizeLeadFormResult,
  type LeadFormInput,
} from "./leadFormAsset.js";
import {
  validateDemandGenAd,
  buildDemandGenAdPayload,
  isDemandGenAdGroup,
  type DemandGenAdInput,
} from "./validateDemandGenAd.js";
import { logoAssetNamesQuery, logoNameRefusal } from "./logoAssetNames.js";
import {
  buildDemandGenVideoAdPayload,
  validateDemandGenVideoAd,
  type DemandGenVideoAdInput,
} from "./validateDemandGenVideoAd.js";
import {
  resolveDgPolicy,
  buildAssetAutomationSettings,
  mergeAssetAutomationSettings,
  type AssetAutomationSetting,
  type DesiredState,
  type ResolvedPolicy,
} from "./assetAutomationPolicy.js";
import { GoogleAdsApi, enums, resources, MutateOperation } from "google-ads-api";
import { buildAdGroupAdResourceName, buildAdResourceName } from "./resourceNames.js";
import { readFileSync, existsSync, realpathSync } from "fs";
import { z } from "zod";
import v8 from "v8";

// CLI package info
const __cliPkg = JSON.parse(readFileSync(join(__moduleDir, "..", "package.json"), "utf-8"));

// Log build fingerprint at startup
try {
  const buildInfo = JSON.parse(readFileSync(join(__moduleDir, "build-info.json"), "utf-8"));
  console.error(`[build] SHA: ${buildInfo.sha} (${buildInfo.builtAt})`);
} catch {
  console.error(`[build] ${__cliPkg.name}@${__cliPkg.version} (dev mode)`);
}

// Version safety: warn if running a deprecated or dangerously old version
// 1.4.1 is the first release with the dotenv-tip-on-stdout fix (#2). Anything
// earlier crashes Claude Desktop on first launch. Bump this on every patch
// that fixes a critical transport-breaker.
const __minimumSafeVersion = "1.4.1";
const __semverLt = (a: string, b: string) => { const pa = a.split(".").map(Number), pb = b.split(".").map(Number); for (let i = 0; i < 3; i++) { if ((pa[i] || 0) < (pb[i] || 0)) return true; if ((pa[i] || 0) > (pb[i] || 0)) return false; } return false; };
if (__semverLt(__cliPkg.version, __minimumSafeVersion)) {
  console.error(`[WARNING] Running deprecated version ${__cliPkg.version}. Minimum safe version is ${__minimumSafeVersion}. Please upgrade.`);
}

// CLI flags
if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.error(`${__cliPkg.name} v${__cliPkg.version}\n`);
  console.error(`Usage: ${__cliPkg.name} [options]\n`);
  console.error("MCP server communicating via stdio. Configure in your .mcp.json.\n");
  console.error("Options:");
  console.error("  --help, -h       Show this help message");
  console.error("  --version, -v    Show version number");
  console.error(`\nDocumentation: https://github.com/mharnett/mcp-google-ads`);
  process.exit(0);
}
if (process.argv.includes("--version") || process.argv.includes("-v")) {
  console.error(__cliPkg.version);
  process.exit(0);
}

// Startup: detect npx vs direct node
if (process.argv[1]?.includes('.npm/_npx')) {
  console.error("[startup] Running via npx -- first run may be slow due to package resolution");
}

// Startup: check heap size
const heapLimit = v8.getHeapStatistics().heap_size_limit;
if (heapLimit < 256 * 1024 * 1024) {
  console.error(`[startup] WARNING: Heap limit is ${Math.round(heapLimit / 1024 / 1024)}MB`);
}

/**
 * Logs a startup failure and exits non-zero. Declared above the request
 * handlers: the shared harness refuses an exit call anywhere below the first
 * one, apart from signal handlers.
 */
function exitOnStartupFailure(err: any): never {
  logger.error({ error: err.message, stack: err.stack }, "Fatal startup error");
  process.exit(1);
}

// ============================================
// ENV VAR TRIMMING
// ============================================

const envTrimmed = (key: string): string => (process.env[key] || "").trim().replace(/^["']|["']$/g, "");

// ============================================
// CONFIGURATION
// ============================================

interface ClientConfig {
  customer_id: string;
  name: string;
  folder: string;
  mcc_customer_id?: string;
  refresh_token_env?: string;
  direct_access?: boolean; // Skip MCC routing when user has direct admin access
}

interface Config {
  google_ads: {
    mcc_customer_id: string;
  };
  clients: Record<string, ClientConfig>;
  defaults: {
    create_paused: boolean;
    label_prefix: string;
    require_approval_for_enable: boolean;
  };
}

function loadConfig(): Config {
  // Try config.json first (for multi-client setups)
  const configPath = join(__moduleDir, "..", "config.json");
  if (existsSync(configPath)) {
    return JSON.parse(readFileSync(configPath, "utf-8"));
  }

  // Fall back to the priority chain in credentials.ts:
  //   env vars > per-user credentials file (from mcp-google-ads-auth); the OAuth client is env-only
  // resolveCredentials() throws a descriptive Error (pointing at the auth helper)
  // if any required value is missing — let it propagate.
  const resolved = resolveCredentials();
  const stored = readStoredCredentials();

  return {
    google_ads: {
      mcc_customer_id: resolved.mcc_customer_id || "",
    },
    clients: {
      default: {
        customer_id: resolved.customer_id,
        name: stored?.customer_name || process.env.GOOGLE_ADS_ACCOUNT_NAME || "My Account",
        folder: "",
        mcc_customer_id: resolved.mcc_customer_id,
        direct_access: !resolved.mcc_customer_id,
      },
    },
    defaults: {
      create_paused: true,
      label_prefix: "claude:",
      require_approval_for_enable: true,
    },
  };
}

interface ClientResolution {
  /** "one": exactly one client matched — use `client`.
   *  "none": no client matched — `client` is null, `candidates` empty.
   *  "several": more than one client matched — `client` is null, inspect `candidates`. */
  match: "one" | "none" | "several";
  client: ClientConfig | null;
  candidates: ClientConfig[];
}

/**
 * Resolve every client whose `folder` prefixes `cwd`, or whose config key
 * appears as a substring of `cwd` (fallback for bare per-account folders
 * like `clients/acme` that only a per-key match, not the shared folder
 * value, can disambiguate). Both paths feed the same de-duplicated
 * candidate set so a caller can never be handed a single confident answer
 * when more than one client actually matches.
 */
export function getClientFromWorkingDir(config: Config, cwd: string): ClientResolution {
  const candidates: ClientConfig[] = [];
  for (const [key, client] of Object.entries(config.clients)) {
    if (cwd.startsWith(client.folder) || cwd.includes(key)) {
      candidates.push(client);
    }
  }

  if (candidates.length === 0) {
    return { match: "none", client: null, candidates: [] };
  }
  if (candidates.length === 1) {
    return { match: "one", client: candidates[0], candidates };
  }
  return { match: "several", client: null, candidates };
}

// ============================================
// GAQL SANITIZATION
// ============================================

// sanitizeNumericId, escapeGaqlString and the refusing require* validators
// live in gaqlSanitize.ts so they can be tested directly.

// ============================================
// TYPED ERRORS & VALIDATION (extracted to errors.ts)
// ============================================

import {
  CredentialsSetupError,
  GoogleAdsAuthError,
  GoogleAdsRateLimitError,
  GoogleAdsServiceError,
  classifyError,
} from "./errors.js";
import { authErrorHint } from "./authHint.js";

import { MAX_RESPONSE_SIZE, withResilience, safeResponse, logger } from "./resilience.js";
import {
  PENDING_SECTIONS,
  pagePendingChanges,
  parsePendingChangesArgs,
  type PendingChangesArgs,
  type PendingSection,
} from "./pendingChangesPage.js";
import { withRequestLog } from "./requestLog.js";
import { authCheckStampPath, startupAuthCheck } from "./authCheckStamp.js";
import { backfillOmittedBooleans } from "./backfillDefaults.js";
import {
  resolveCredentials,
  readStoredCredentials,
  validateResolvedCredentials,
  googleAdsClientOptions,
  type ResolvedCredentials,
} from "./credentials.js";
import { onPosixSignal } from "./platform.js";
import { escapeGaqlString, requireGaqlDate, requireNumericId, requireOneOf, sanitizeNumericId } from "./gaqlSanitize.js";
import { exactInsightId } from "./searchTermInsightId.js";
import { resolveGuardPolicy, type ResolvedGuardPolicy } from "./writeGuardPolicy.js";
import { evaluateWriteGuard, guardReport, WriteGuardRefused } from "./writeGuardCheck.js";
import {
  evaluateNegativeGuard,
  sharedSetBlastRadius,
  type AttachedCampaign,
  type BlastRadius,
  type ExistingNegative,
  type NegativeGuardVerdict,
  type NegativeInput,
  type NegativeTarget,
  type PositiveKeyword,
} from "./negativeKeywordGuard.js";
import {
  evaluatePositiveKeywordGuard,
  evaluatePositiveKeywordGuardAcross,
  parseKeywordCriterionResourceName,
  type PositiveKeywordGuardInput,
  type PositiveKeywordGuardVerdict,
} from "./positiveKeywordGuard.js";
import { lintUrlFields, type UrlField } from "./urlLint.js";
import {
  flightEndFromGoogle,
  hasSiteVisitorAudienceGoogle,
  lintNameLength,
  lintRtgAgainstAudience,
  lintTimeframeAgainstFlight,
  type UserListRef,
} from "./nameTokens.js";

/**
 * Result fields for a create whose entity cannot carry a label. The client
 * library has label services for campaigns, ad groups, ads, keywords and the
 * customer only, so the claude-MM-DD-YY audit label cannot be attached to an
 * asset or a shared set; say so instead of skipping silently.
 */
const UNLABELABLE_AUDIT = {
  audit_label: null,
  audit_label_note:
    "Assets and shared sets cannot be labeled in Google Ads, so no claude-MM-DD-YY label was applied. Find this change in the account's change history.",
} as const;

/**
 * Why an edit labeled a campaign or ad group instead of the entity it changed.
 * Google Ads has no label surface for budgets or campaign criteria, refuses a
 * label on a negative ad group criterion (CANNOT_ADD_LABEL_TO_NEGATIVE_CRITERION),
 * and a removed criterion is gone, so the parent carries the audit label.
 */
const PARENT_LABEL_NOTE = {
  budget:
    "A campaign budget cannot carry a label in Google Ads, so the campaign named in the call was labeled. Other campaigns sharing the budget were not.",
  campaignCriterion:
    "Campaign-level criteria (negatives, locations, audiences) cannot carry a label in Google Ads, so the campaign was labeled.",
  negativeAdGroupCriterion:
    "Negative ad group keywords cannot carry a label in Google Ads, so the ad group was labeled.",
  removedCampaignCriterion: "A removed criterion cannot carry a label, so each campaign it came off was labeled.",
  removedAdGroupCriterion: "A removed criterion cannot carry a label, so each ad group it came off was labeled.",
  newAudience:
    "The new Audience cannot carry a label in Google Ads; the ad group criteria that attach it were labeled.",
} as const;

/**
 * Parent campaign or ad group of each criterion resource name, deduped:
 * customers/X/campaignCriteria/31~1001 -> customers/X/campaigns/31. A name
 * that does not parse is skipped (the remove itself would have refused it).
 */
function criterionParents(criterionNames: string[], kind: "campaignCriteria" | "adGroupCriteria"): string[] {
  const parent = kind === "campaignCriteria" ? "campaigns" : "adGroups";
  const re = new RegExp(`^customers/(\\d+)/${kind}/(\\d+)~\\d+$`);
  const out = new Set<string>();
  for (const rn of criterionNames ?? []) {
    const m = String(rn).match(re);
    if (m) out.add(`customers/${m[1]}/${parent}/${m[2]}`);
  }
  return [...out];
}

/** Resource names a mutate response says it created. */
function createdResourceNames(result: any): string[] {
  return ((result?.results ?? []) as Array<{ resource_name?: string }>).map((r) => r?.resource_name ?? "").filter(Boolean);
}

/**
 * Tool-response fields for a manager result that carries audit-label fields:
 * the label (and note) at the top level, the rest under `results` as before.
 */
function auditedResults(result: any): Record<string, unknown> {
  const { audit_label = null, audit_label_note, write_guards, override_log, negative_guard, blast_radius, ...rest } = result ?? {};
  return {
    audit_label,
    ...(audit_label_note ? { audit_label_note } : {}),
    ...(write_guards ? { write_guards } : {}),
    ...(negative_guard ? { negative_guard } : {}),
    ...(blast_radius ? { blast_radius } : {}),
    ...(override_log ? { override_log } : {}),
    results: rest,
  };
}

/** experiment.status values google_ads_list_experiments filters on (besides ALL). */
const EXPERIMENT_STATUS_FILTERS = ["SETUP", "INITIATED", "ENABLED", "HALTED", "PROMOTED", "GRADUATED", "REMOVED"] as const;

// ============================================
// GOOGLE ADS CLIENT
// ============================================

/** Map our internal PNG/JPEG/GIF mime-type strings to the Google Ads MimeType enum. */
function mimeToAssetMimeEnum(mime: "image/png" | "image/jpeg" | "image/gif"): number {
  switch (mime) {
    case "image/png":
      return enums.MimeType.IMAGE_PNG;
    case "image/jpeg":
      return enums.MimeType.IMAGE_JPEG;
    case "image/gif":
      return enums.MimeType.IMAGE_GIF;
  }
}

/** Warning when the negatives already in place can't be read: the keyword-conflict check still ran. */
function couldNotReadNegativesInPlace(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  return `Negative guard could not read the negatives already in place (${msg}); only the keyword-conflict check ran.`;
}

/** Enum name for a numeric enum value in a GAQL row ("ENABLED" for 2); strings pass through. */
function enumLabel(e: Record<number, string>, v: unknown): string {
  return typeof v === "number" ? (e[v] ?? `UNKNOWN(${v})`) : String(v ?? "");
}

/** current/expected for an expected_old refusal, so callers can see the live value without parsing the message. */
function guardErrorDetail(e: unknown): Record<string, unknown> {
  if (e instanceof ExpectedOldMismatch) return { current: e.current, expected: e.expected, write_made: false };
  if (e instanceof MagnitudeCeilingBlocked) return { write_made: false };
  if (e instanceof WriteGuardRefused) return { write_made: false, write_guard_findings: e.findings };
  return {};
}

/** Override inputs every write-guarded tool accepts (see runWriteGuard). */
export interface WriteGuardOpts {
  confirm_override?: boolean;
  reason?: string;
  overrideLog?: OverrideLogTarget;
}

export interface GuardCheckResult {
  checked: string[];
  findings: string[];
}

export interface BudgetUpdateOpts {
  confirm_large_change?: boolean;
  reason?: string;
  /** Expected current daily budget in dollars; the write is refused if the live amount differs. */
  expected_old?: number;
  /** Test seam / override for where large-change overrides are recorded. */
  overrideLog?: OverrideLogTarget;
}

export class GoogleAdsManager {
  private api: GoogleAdsApi;
  private config: Config;
  private defaultRefreshToken: string;
  /** Change-log path for before-values (changeLog.ts); undefined = env / default. Test seam. */
  changeLogPath?: string | null;

  constructor(config: Config) {
    this.config = config;

    // Resolve credentials via the priority chain (env > per-user file).
    // resolveCredentials() throws GoogleAdsAuthError-compatible Error with a
    // message pointing the user at `npx mcp-google-ads-auth` if anything is missing.
    let resolved: ResolvedCredentials;
    try {
      resolved = resolveCredentials();
    } catch (err) {
      const msg = (err as Error).message;
      logger.error({ err: msg }, "Credential resolution failed");
      if (err instanceof CredentialsSetupError) throw err;
      throw new GoogleAdsAuthError(msg);
    }

    const formatCheck = validateResolvedCredentials(resolved);
    if (!formatCheck.valid) {
      const msg = `Credential format check failed: ${formatCheck.issues.join("; ")}. ` +
        `Re-run 'npx mcp-google-ads-auth' to refresh.`;
      logger.error({ issues: formatCheck.issues }, msg);
      throw new GoogleAdsAuthError(msg);
    }
    logger.info({ source: resolved.source }, "Credentials resolved");

    this.defaultRefreshToken = resolved.refresh_token;
    this.api = new GoogleAdsApi(googleAdsClientOptions(resolved));
  }

  private getClientForCustomerId(customerId: string): ClientConfig | null {
    const normalized = customerId.replace(/-/g, "");
    for (const client of Object.values(this.config.clients)) {
      if (client.customer_id.replace(/-/g, "") === normalized) {
        return client;
      }
    }
    return null;
  }

  // ------------------------------------------------------------------
  // Write guards: URL lint and campaign-name token checks, driven by the
  // client's google_ads/config/write_guards.json (writeGuardPolicy.ts).
  // No policy file -> default-off: nothing runs and the result says so.
  // ------------------------------------------------------------------

  /** The client's write-guard policy (default-off when the customer has no client folder or no file). */
  resolveWriteGuardPolicy(customerId: string): ResolvedGuardPolicy {
    // No loaded client config (a manager built without one, as unit tests do): no client folder.
    if (!this.config?.clients) return resolveGuardPolicy(null);
    return resolveGuardPolicy(this.getClientForCustomerId(customerId)?.folder);
  }

  /**
   * Run `check` under the client's policy, then refuse (WriteGuardRefused) or
   * let the write through as a logged override. `apply: false` (a dry run)
   * reports the findings without refusing. Call BEFORE the mutate; call
   * `logOverride()` AFTER it succeeds.
   */
  async runWriteGuard(
    customerId: string,
    tool: string,
    entity: string,
    check: (policy: ResolvedGuardPolicy) => Promise<GuardCheckResult> | GuardCheckResult,
    guard: WriteGuardOpts = {},
    apply = true
  ): Promise<{ report: Record<string, unknown>; logOverride: () => Promise<{ override_log?: unknown }> }> {
    const policy = this.resolveWriteGuardPolicy(customerId);
    const none = async (): Promise<{ override_log?: unknown }> => ({});
    if (policy.source === "default-off") {
      return { report: guardReport(policy, [], [], false), logOverride: none };
    }
    const { checked, findings } = await check(policy);
    if (!apply) {
      return { report: { ...guardReport(policy, checked, findings, false), dry_run: true }, logOverride: none };
    }
    const verdict = evaluateWriteGuard({
      tool,
      entity,
      findings,
      confirmOverride: guard.confirm_override,
      reason: guard.reason,
    });
    const report = guardReport(policy, checked, findings, verdict.override);
    if (!verdict.override) return { report, logOverride: none };
    return {
      report,
      logOverride: async () => ({
        override_log: await recordOverride(
          {
            tool,
            entity,
            old: `${findings.length} write-guard finding(s)`,
            new: findings.join(" | "),
            reason: guard.reason ?? null,
            kind: "write_guard",
          },
          guard.overrideLog
        ),
      }),
    };
  }

  /** URL lint over the given fields, when the policy has a url_lint section. */
  urlGuardCheck(
    fields: UrlField[],
    customParams: Array<{ key: string; value: string }> = []
  ): (policy: ResolvedGuardPolicy) => GuardCheckResult {
    return (policy) =>
      policy.url_lint
        ? { checked: ["url_lint"], findings: lintUrlFields(fields, policy.url_lint, customParams) }
        : { checked: [], findings: [] };
  }

  /** URL lint as a write guard: refuse/override on apply, report only on a dry run. */
  urlWriteGuard(
    customerId: string,
    tool: string,
    entity: string,
    fields: UrlField[],
    guard: WriteGuardOpts = {},
    apply = true,
    customParams: Array<{ key: string; value: string }> = []
  ) {
    return this.runWriteGuard(customerId, tool, entity, this.urlGuardCheck(fields, customParams), guard, apply);
  }

  /** The write_guards block a dry run shows: findings, never a refusal. */
  async previewUrlGuard(
    customerId: string,
    fields: UrlField[],
    customParams: Array<{ key: string; value: string }> = []
  ): Promise<Record<string, unknown>> {
    return (await this.urlWriteGuard(customerId, "preview", "preview", fields, {}, false, customParams)).report;
  }

  /**
   * Name checks for a campaign name against a flight end (YYYY-MM-DD or null
   * for no end): the timeframe token and the length cap, as the policy enables.
   */
  nameGuardFindings(
    policy: ResolvedGuardPolicy,
    name: string,
    flightEnd: string | null,
    opts: { length?: boolean } = {}
  ): GuardCheckResult {
    const rules = policy.name_tokens;
    if (!rules) return { checked: [], findings: [] };
    const checked: string[] = [];
    const findings: string[] = [];
    if (rules.timeframe) {
      checked.push("timeframe");
      findings.push(...lintTimeframeAgainstFlight(name, flightEnd));
    }
    if (opts.length !== false && rules.max_name_length) {
      checked.push("max_name_length");
      findings.push(...lintNameLength(name, rules.max_name_length));
    }
    return { checked, findings };
  }

  /**
   * RTG check for each campaign that owns one of `adGroupIds`, against the
   * user lists its campaign and ad groups target once `addedLists` are
   * attached. Reads campaign names and current user-list criteria.
   */
  async rtgGuardFindings(
    customerId: string,
    policy: ResolvedGuardPolicy,
    adGroupIds: string[],
    addedLists: UserListRef[]
  ): Promise<GuardCheckResult> {
    if (!policy.name_tokens?.rtg) return { checked: [], findings: [] };
    const customer = this.getCustomer(customerId);
    const ids = adGroupIds.map((id) => sanitizeNumericId(id));
    if (ids.length === 0) return { checked: ["rtg"], findings: [] };
    const groups = (await withResilience(
      () =>
        customer.query(`
          SELECT campaign.id, campaign.name, ad_group.id
          FROM ad_group
          WHERE ad_group.id IN (${ids.join(",")})
        `),
      "writeGuard.rtg.adGroups"
    )) as any[];
    const campaigns = new Map<string, string>();
    for (const r of groups) campaigns.set(String(r.campaign?.id), String(r.campaign?.name ?? ""));
    return this.rtgCampaignFindings(customerId, policy, campaigns, addedLists);
  }

  /** The RTG check itself, for campaigns given as id -> name. */
  async rtgCampaignFindings(
    customerId: string,
    policy: ResolvedGuardPolicy,
    campaigns: Map<string, string>,
    addedLists: UserListRef[]
  ): Promise<GuardCheckResult> {
    if (!policy.name_tokens?.rtg) return { checked: [], findings: [] };
    if (campaigns.size === 0) return { checked: ["rtg"], findings: [] };
    const customer = this.getCustomer(customerId);
    const campaignIds = [...campaigns.keys()].map((id) => sanitizeNumericId(id));
    const userListType = async (resourceNames: string[]): Promise<Map<string, unknown>> => {
      const out = new Map<string, unknown>();
      const listIds = [...new Set(resourceNames.map((rn) => String(rn).split("/").pop() ?? ""))].filter((x) => /^\d+$/.test(x));
      if (listIds.length === 0) return out;
      const rows = (await withResilience(
        () => customer.query(`SELECT user_list.resource_name, user_list.type FROM user_list WHERE user_list.id IN (${listIds.join(",")})`),
        "writeGuard.rtg.userLists"
      )) as any[];
      for (const r of rows) out.set(String(r.user_list?.resource_name), r.user_list?.type);
      return out;
    };
    const [campaignCrit, groupCrit] = await Promise.all([
      withResilience(
        () =>
          customer.query(`
            SELECT campaign.id, campaign_criterion.user_list.user_list, campaign_criterion.negative
            FROM campaign_criterion
            WHERE campaign.id IN (${campaignIds.join(",")})
              AND campaign_criterion.type = USER_LIST
              AND campaign_criterion.status != REMOVED
          `),
        "writeGuard.rtg.campaignCriteria"
      ) as Promise<any[]>,
      withResilience(
        () =>
          customer.query(`
            SELECT campaign.id, ad_group_criterion.user_list.user_list, ad_group_criterion.negative
            FROM ad_group_criterion
            WHERE campaign.id IN (${campaignIds.join(",")})
              AND ad_group_criterion.type = USER_LIST
              AND ad_group_criterion.status != REMOVED
          `),
        "writeGuard.rtg.adGroupCriteria"
      ) as Promise<any[]>,
    ]);
    const existing: Array<{ campaignId: string; list: string; negative: boolean }> = [];
    for (const r of campaignCrit) {
      existing.push({ campaignId: String(r.campaign?.id), list: String(r.campaign_criterion?.user_list?.user_list ?? ""), negative: !!r.campaign_criterion?.negative });
    }
    for (const r of groupCrit) {
      existing.push({ campaignId: String(r.campaign?.id), list: String(r.ad_group_criterion?.user_list?.user_list ?? ""), negative: !!r.ad_group_criterion?.negative });
    }
    const types = await userListType(existing.map((e) => e.list));
    const findings: string[] = [];
    for (const [cid, name] of campaigns) {
      const lists: UserListRef[] = [
        ...existing.filter((e) => e.campaignId === cid).map((e) => ({ type: types.get(e.list), negative: e.negative })),
        ...addedLists,
      ];
      for (const f of lintRtgAgainstAudience(name, hasSiteVisitorAudienceGoogle(lists))) {
        findings.push(`campaign "${name}" (id ${cid}): ${f}`);
      }
    }
    return { checked: ["rtg"], findings };
  }

  /** user_list.type for each id (the lists an attach is about to add, all targeted). */
  async userListRefs(customerId: string, userListIds: string[]): Promise<UserListRef[]> {
    const ids = [...new Set(userListIds.map((id) => sanitizeNumericId(String(id))))];
    if (ids.length === 0) return [];
    const rows = (await withResilience(
      () =>
        this.getCustomer(customerId).query(
          `SELECT user_list.id, user_list.name, user_list.type FROM user_list WHERE user_list.id IN (${ids.join(",")})`
        ),
      "writeGuard.rtg.addedLists"
    )) as any[];
    return rows.map((r) => ({ type: r.user_list?.type, name: r.user_list?.name, negative: false }));
  }

  /** The user lists an existing Audience bundles (its audience_segments dimensions). */
  async audienceUserListIds(customerId: string, audienceId: string): Promise<string[]> {
    const rows = (await withResilience(
      () =>
        this.getCustomer(customerId).query(
          `SELECT audience.dimensions FROM audience WHERE audience.id = ${sanitizeNumericId(audienceId)}`
        ),
      "writeGuard.rtg.audience"
    )) as any[];
    const ids: string[] = [];
    for (const r of rows) {
      for (const d of r.audience?.dimensions ?? []) {
        for (const s of d?.audience_segments?.segments ?? []) {
          const rn = s?.user_list?.user_list;
          if (rn) ids.push(String(rn).split("/").pop() ?? "");
        }
      }
    }
    return ids.filter((x) => /^\d+$/.test(x));
  }

  /**
   * Create a PAGE_FEED asset set from `urls` and attach it to a campaign
   * (one PageFeedAsset per URL -> AssetSet -> links -> CampaignAssetSet).
   * The URLs are landing pages, so the URL write guard runs before the first write.
   */
  async createPageFeed(
    customerId: string,
    input: { campaign_id: unknown; name: string; urls: string[]; label?: string },
    guardOpts: WriteGuardOpts = {}
  ) {
    const feedName = input.name;
    const urls = input.urls ?? [];
    const label = input.label ?? "page-feed";
    // Validated before the first write: the id goes into a resource name.
    const campaignId = requireNumericId(input.campaign_id, "campaign_id");
    const guard = await this.urlWriteGuard(
      customerId,
      "google_ads_create_page_feed",
      `page feed "${feedName}"`,
      urls.map((value) => ({ field: "urls", kind: "final_url" as const, value })),
      guardOpts
    );
    const cleanCustomerId = customerId.replace(/-/g, "");
    const customer = this.getCustomer(customerId);

    // 1. Create one PageFeedAsset per URL
    const assetCreateResult = await withResilience(
      () => customer.assets.create(
        urls.map((url: string) => ({
          type: enums.AssetType.PAGE_FEED,
          page_feed_asset: { page_url: url, labels: [label] },
        } as any))
      ),
      "createPageFeedAssets"
    );
    const assetResources: string[] = ((assetCreateResult as any).results || [])
      .map((r: any) => r.resource_name);

    // 2. Create a PAGE_FEED AssetSet
    const assetSetCreateResult = await withResilience(
      () => customer.assetSets.create([{
        name: feedName,
        type: enums.AssetSetType.PAGE_FEED,
      }]),
      "createAssetSet"
    );
    const assetSetResource: string =
      ((assetSetCreateResult as any).results || [])[0]?.resource_name;

    // 3. Link each asset to the AssetSet
    await withResilience(
      () => customer.assetSetAssets.create(
        assetResources.map((assetResource: string) => ({
          asset_set: assetSetResource,
          asset: assetResource,
        }))
      ),
      "linkAssetsToSet"
    );

    // 4. Attach AssetSet to campaign
    const casCreateResult = await withResilience(
      () => customer.campaignAssetSets.create([{
        campaign: `customers/${cleanCustomerId}/campaigns/${campaignId}`,
        asset_set: assetSetResource,
      }]),
      "attachAssetSetToCampaign"
    );
    const casResource: string =
      ((casCreateResult as any).results || [])[0]?.resource_name;

    return {
      asset_set_resource: assetSetResource,
      campaign_asset_set_resource: casResource,
      urls_added: urls.length,
      label,
      write_guards: guard.report,
      ...(await guard.logOverride()),
    };
  }

  getCustomer(customerId: string) {
    const client = this.getClientForCustomerId(customerId);
    let refreshToken = this.defaultRefreshToken;
    if (client?.refresh_token_env && process.env[client.refresh_token_env]) {
      refreshToken = process.env[client.refresh_token_env]!;
    }

    const customerOpts: any = {
      customer_id: customerId.replace(/-/g, ""),
      refresh_token: refreshToken,
    };

    // Only route through MCC if the client doesn't have direct admin access.
    // Direct access is needed for accounts where the authenticated user has
    // admin rights but the MCC manager link doesn't permit mutations.
    if (!client?.direct_access) {
      const mccId = client?.mcc_customer_id || this.config.google_ads.mcc_customer_id;
      customerOpts.login_customer_id = mccId.replace(/-/g, "");
    }

    // Every call on this customer leaves one line in the per-request log
    // (requestLog.ts), so a quota burst can be traced to its caller.
    return withRequestLog((hooks) => this.api.Customer(customerOpts, hooks));
  }

  // List all campaigns for a customer
  async listCampaigns(customerId: string) {
    const customer = this.getCustomer(customerId);
    const campaigns = await withResilience(
      () =>
        customer.query(`
      SELECT
        campaign.id,
        campaign.name,
        campaign.status,
        campaign.advertising_channel_type,
        campaign.tracking_url_template,
        campaign.final_url_suffix,
        campaign.url_custom_parameters
      FROM campaign
      WHERE campaign.status != 'REMOVED'
      ORDER BY campaign.name
    `),
      "listCampaigns"
    );
    return safeResponse(campaigns, "listCampaigns");
  }

  // Get campaign tracking parameters
  async getCampaignTracking(customerId: string, campaignId: string) {
    campaignId = requireNumericId(campaignId, "campaign_id");
    const customer = this.getCustomer(customerId);
    const result = await withResilience(
      () =>
        customer.query(`
      SELECT
        campaign.id,
        campaign.name,
        campaign.tracking_url_template,
        campaign.final_url_suffix,
        campaign.url_custom_parameters
      FROM campaign
      WHERE campaign.id = ${campaignId}
    `),
      "getCampaignTracking"
    );

    if (result.length === 0) {
      throw new Error(`Campaign ${campaignId} not found`);
    }

    const campaign = result[0].campaign;
    return safeResponse({
      campaign_id: campaign?.id,
      campaign_name: campaign?.name,
      tracking_url_template: campaign?.tracking_url_template || null,
      final_url_suffix: campaign?.final_url_suffix || null,
      url_custom_parameters: campaign?.url_custom_parameters || [],
    }, "getCampaignTracking");
  }

  // List ad groups for a campaign
  async listAdGroups(customerId: string, campaignId?: string) {
    const customer = this.getCustomer(customerId);
    let query = `
      SELECT
        ad_group.id,
        ad_group.name,
        ad_group.status,
        campaign.id,
        campaign.name
      FROM ad_group
      WHERE ad_group.status != 'REMOVED'
    `;
    if (campaignId) {
      query += ` AND campaign.id = ${sanitizeNumericId(campaignId)}`;
    }
    query += ` ORDER BY campaign.name, ad_group.name`;
    const result = await withResilience(() => customer.query(query), "listAdGroups");
    return safeResponse(result, "listAdGroups");
  }

  // List pending changes (paused items with claude- label). The API joins
  // `label` only to the *_label resources, so each query starts from one:
  // label.name FROM campaign (or ad_group, ad_group_ad) is refused. An item
  // carrying two claude- labels comes back once per label.
  async listPendingChanges(customerId: string, args: PendingChangesArgs = { offset: 0 }) {
    const customer = this.getCustomer(customerId);
    const queries: Record<PendingSection, string> = {
      // Paused campaigns with claude label
      campaigns: `
      SELECT
        campaign.id,
        campaign.name,
        campaign.status,
        label.name
      FROM campaign_label
      WHERE campaign.status = 'PAUSED'
        AND label.name LIKE 'claude-%'
    `,
      // Paused ad groups with claude label
      adGroups: `
      SELECT
        ad_group.id,
        ad_group.name,
        ad_group.status,
        campaign.name,
        label.name
      FROM ad_group_label
      WHERE ad_group.status = 'PAUSED'
        AND label.name LIKE 'claude-%'
    `,
      // Paused ads with claude label
      ads: `
      SELECT
        ad_group_ad.ad.id,
        ad_group_ad.ad.type,
        ad_group_ad.status,
        ad_group_ad.policy_summary.approval_status,
        ad_group.id,
        ad_group.name,
        campaign.name,
        label.name
      FROM ad_group_ad_label
      WHERE ad_group_ad.status = 'PAUSED'
        AND label.name LIKE 'claude-%'
    `,
      // Paused keywords with claude label. google_ads_enable_keywords takes
      // the criterion resource name.
      keywords: `
      SELECT
        ad_group_criterion.resource_name,
        ad_group_criterion.criterion_id,
        ad_group_criterion.keyword.text,
        ad_group_criterion.keyword.match_type,
        ad_group_criterion.status,
        ad_group.name,
        campaign.name,
        label.name
      FROM ad_group_criterion_label
      WHERE ad_group_criterion.status = 'PAUSED'
        AND ad_group_criterion.type = 'KEYWORD'
        AND label.name LIKE 'claude-%'
    `,
    };

    const queried: Partial<Record<PendingSection, any[]>> = {};
    for (const section of args.entityType ? [args.entityType] : PENDING_SECTIONS) {
      queried[section] = await withResilience(
        () => customer.query(queries[section]),
        `listPendingChanges.${section}`
      );
    }

    // Pages itself: safeResponse would halve each list and drop the totals.
    return pagePendingChanges(queried, args, MAX_RESPONSE_SIZE);
  }

  // Create a label
  async createLabel(customerId: string, labelName: string) {
    const customer = this.getCustomer(customerId);
    const label = {
      name: labelName,
      status: enums.LabelStatus.ENABLED,
    };

    try {
      const result = await withResilience(() => customer.labels.create([label]), "createLabel");
      return result;
    } catch (e: any) {
      // Label might already exist
      if (e.message?.includes("DUPLICATE_NAME")) {
        return { existing: true, name: labelName };
      }
      throw e;
    }
  }

  // Ensure a label exists, returning its resource name
  async ensureLabelExists(customerId: string, labelName: string): Promise<string> {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");

    // Check if label already exists
    const safeName = escapeGaqlString(labelName);
    const existing = await withResilience(
      () => customer.query(
        `SELECT label.resource_name, label.name FROM label WHERE label.name = '` + safeName + `' AND label.status = 'ENABLED'`
      ),
      "ensureLabelExists.query"
    );

    if (existing.length > 0) {
      return (existing[0] as any).label.resource_name;
    }

    // Create it
    const result = await this.createLabel(customerId, labelName);
    if ((result as any).existing) {
      // Race condition: re-query
      const requery = await withResilience(
        () => customer.query(
          `SELECT label.resource_name FROM label WHERE label.name = '` + safeName + `' AND label.status = 'ENABLED'`
        ),
        "ensureLabelExists.requery"
      );
      return (requery[0] as any).label.resource_name;
    }
    return (result as any).results[0].resource_name;
  }

  // Apply a label to ad group criteria (keywords)
  async labelAdGroupCriteria(customerId: string, criterionResourceNames: string[], labelResourceName: string) {
    const customer = this.getCustomer(customerId);

    const operations = criterionResourceNames.map(rn => ({
      ad_group_criterion: rn,
      label: labelResourceName,
    }));

    const result = await withResilience(
      () => customer.adGroupCriterionLabels.create(operations),
      "labelAdGroupCriteria"
    );
    return result;
  }

  // Apply a label to campaigns
  async labelCampaigns(customerId: string, campaignResourceNames: string[], labelResourceName: string) {
    const customer = this.getCustomer(customerId);
    const operations = campaignResourceNames.map(rn => ({ campaign: rn, label: labelResourceName }));
    return withResilience(() => customer.campaignLabels.create(operations), "labelCampaigns");
  }

  // Apply a label to ad groups
  async labelAdGroups(customerId: string, adGroupResourceNames: string[], labelResourceName: string) {
    const customer = this.getCustomer(customerId);
    const operations = adGroupResourceNames.map(rn => ({ ad_group: rn, label: labelResourceName }));
    return withResilience(() => customer.adGroupLabels.create(operations), "labelAdGroups");
  }

  // Apply a label to ads (ad_group_ad level)
  async labelAdGroupAds(customerId: string, adGroupAdResourceNames: string[], labelResourceName: string) {
    const customer = this.getCustomer(customerId);
    const operations = adGroupAdResourceNames.map(rn => ({ ad_group_ad: rn, label: labelResourceName }));
    return withResilience(() => customer.adGroupAdLabels.create(operations), "labelAdGroupAds");
  }

  // Today's audit label in Claude-MM-DD-YY format (GLOBAL rule: every Claude-created asset gets this)
  // Canonical claude-MM-DD-YY[-desc] format lives in claudeLabel.ts so the
  // generator, validator and recognizer can't drift from each other.
  todayClaudeLabel(descriptor?: string): string {
    return claudeAuditLabel(new Date(), descriptor);
  }

  // Apply today's Claude-MM-DD-YY label to newly created or changed entities.
  // Best-effort: log and swallow errors so creation never fails because of labeling.
  // `assetType` selects which *Labels endpoint to hit. Returns the label name
  // only when it was attached; null when there was nothing to label or the
  // attach failed. Assets and shared sets have no label service in the
  // client library: their creates return UNLABELABLE_AUDIT instead of calling this.
  private async autoLabelCreated(
    customerId: string,
    resourceNames: string[],
    assetType: "campaign" | "ad_group" | "ad" | "keyword",
    descriptor?: string
  ): Promise<string | null> {
    if (!resourceNames?.length) return null;
    // Optional descriptor -> claude-MM-DD-YY-<slug>; bare claude-MM-DD-YY otherwise.
    const labelName = this.todayClaudeLabel(descriptor);
    try {
      const labelRN = await this.ensureLabelExists(customerId, labelName);
      switch (assetType) {
        case "campaign":
          await this.labelCampaigns(customerId, resourceNames, labelRN);
          break;
        case "ad_group":
          await this.labelAdGroups(customerId, resourceNames, labelRN);
          break;
        case "ad":
          await this.labelAdGroupAds(customerId, resourceNames, labelRN);
          break;
        case "keyword":
          await this.labelAdGroupCriteria(customerId, resourceNames, labelRN);
          break;
      }
      return labelName;
    } catch (e: any) {
      console.error(`[WARN] autoLabelCreated(${assetType}) failed for '${labelName}': ${e.message}`);
      return null;
    }
  }

  /**
   * Attach `labelName` (default: today's claude-MM-DD-YY) to campaigns or ad
   * groups, skipping any that already carry it. An asset link created PAUSED
   * and enabled the same day labels the same parent twice, and Google refuses
   * a label a resource already has, which would fail the whole attach. If the
   * read of existing labels fails, it attaches to all, as autoLabelCreated
   * does. Best-effort: returns the label name once the attach went through,
   * null when there was nothing to label or the attach failed. Only exact
   * customers/{cid}/campaigns/{id} or .../adGroups/{id} names are kept, so
   * they are safe inside the GAQL string.
   */
  private async labelParentsOnce(
    customerId: string,
    resourceNames: string[],
    kind: "campaign" | "ad_group",
    labelName: string = this.todayClaudeLabel(),
  ): Promise<string | null> {
    const shape = kind === "campaign" ? /^customers\/\d+\/campaigns\/\d+$/ : /^customers\/\d+\/adGroups\/\d+$/;
    const parents = [...new Set(resourceNames ?? [])].filter((rn) => shape.test(rn));
    if (parents.length === 0) return null;
    const table = kind === "campaign" ? "campaign_label" : "ad_group_label";
    try {
      const labelRN = await this.ensureLabelExists(customerId, labelName);
      let alreadyLabeled = new Set<string>();
      if (/^customers\/\d+\/labels\/\d+$/.test(labelRN)) {
        try {
          const rows = await withResilience(
            () =>
              this.getCustomer(customerId).query(`
                SELECT ${table}.${kind}
                FROM ${table}
                WHERE ${table}.label = '${labelRN}'
                  AND ${table}.${kind} IN (${parents.map((p) => `'${p}'`).join(", ")})
              `),
            `labelParentsOnce.${table}`
          );
          alreadyLabeled = new Set((rows as any[]).map((r) => String(r?.[table]?.[kind] ?? "")));
        } catch (e: any) {
          console.error(`[WARN] labelParentsOnce(${kind}) could not read existing labels, attaching to all: ${e.message}`);
        }
      }
      const missing = parents.filter((p) => !alreadyLabeled.has(p));
      if (missing.length > 0) {
        if (kind === "campaign") await this.labelCampaigns(customerId, missing, labelRN);
        else await this.labelAdGroups(customerId, missing, labelRN);
      }
      return labelName;
    } catch (e: any) {
      console.error(`[WARN] labelParentsOnce(${kind}) failed for '${labelName}': ${e.message}`);
      return null;
    }
  }

  // Update campaign budget — either in-place or by creating a new solo budget
  // Magnitude ceiling (see writeGuards.ts): a daily-budget change larger than
  // ±20% of the current amount is refused unless the caller passes
  // confirm_large_change: true AND a non-empty reason.
  async updateCampaignBudget(
    customerId: string,
    campaignId: string,
    dailyBudgetDollars: number,
    createNewBudget: boolean = false,
    opts: BudgetUpdateOpts = {}
  ) {
    campaignId = requireNumericId(campaignId, "campaign_id");
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");

    // Get current campaign and budget info, including portfolio strategy detection
    const [currentCampaign] = await withResilience(
      () =>
        customer.query(`
      SELECT campaign.name, campaign.id, campaign_budget.id, campaign_budget.amount_micros, campaign_budget.name, campaign.bidding_strategy, campaign.bidding_strategy_type
      FROM campaign
      WHERE campaign.id = ${campaignId}
    `),
      "updateCampaignBudget.query"
    );

    if (!currentCampaign?.campaign?.name || !currentCampaign?.campaign_budget?.id) {
      throw new Error(`Campaign ${campaignId} not found or has no budget`);
    }

    const campaignName = currentCampaign.campaign.name;
    const oldBudgetId = currentCampaign.campaign_budget.id;
    const oldAmountMicros = currentCampaign.campaign_budget.amount_micros ?? 0;
    const newAmountMicros = Math.round(dailyBudgetDollars * 1_000_000);

    assertExpectedOld("google_ads_update_campaign_budget", `campaign "${campaignName}" (id ${campaignId})`, [
      { field: "daily_budget", expected: opts.expected_old, current: Number(oldAmountMicros) / 1_000_000, kind: "money" },
    ]);

    const ceiling = evaluateBudgetChange({
      campaignId,
      campaignName,
      oldMicros: Number(oldAmountMicros),
      newMicros: newAmountMicros,
      confirmLargeChange: opts.confirm_large_change,
      reason: opts.reason,
    });
    const overrideFields = ceiling.override
      ? { large_change_override: true, change_pct: Math.round(ceiling.deltaPct!), reason: opts.reason }
      : {};
    const logBudgetOverride = async () =>
      ceiling.override
        ? {
            override_log: await recordOverride(
              {
                tool: "google_ads_update_campaign_budget",
                entity: `campaign "${campaignName}" (id ${campaignId})`,
                old: formatDollarsFromMicros(Number(oldAmountMicros)),
                new: formatDollarsFromMicros(newAmountMicros),
                change_pct: ceiling.deltaPct,
                reason: opts.reason ?? null,
              },
              opts.overrideLog
            ),
          }
        : {};

    if (createNewBudget) {
      const portfolioStrategyResource = currentCampaign.campaign?.bidding_strategy;

      if (wouldDetachPortfolioStrategy(portfolioStrategyResource)) {
        throw new PortfolioDetachBlocked(campaignId, campaignName, portfolioStrategyResource);
      }

      // Portfolio-attached campaigns are blocked above, so this only ever runs for
      // standalone campaigns — the new budget and the campaign's budget reassignment
      // are still sent atomically via mutateResources in one batch call. The library's
      // getFieldMask is patched to also exclude snake_case "resource_name" from the
      // update_mask (matching the existing camelCase "resourceName" exclusion).
      const tempBudgetResourceName = `customers/${cleanId}/campaignBudgets/-1`;

      const campaignResource: Record<string, any> = {
        resource_name: `customers/${cleanId}/campaigns/${campaignId}`,
        campaign_budget: tempBudgetResourceName,
      };

      const mutateResult = await withResilience(
        () => customer.mutateResources([
          {
            entity: "campaign_budget",
            operation: "create",
            resource: {
              resource_name: tempBudgetResourceName,
              name: `${campaignName} Budget ${Date.now()}`,
              amount_micros: newAmountMicros,
              delivery_method: enums.BudgetDeliveryMethod.STANDARD,
              explicitly_shared: false,
            },
          },
          {
            entity: "campaign",
            operation: "update",
            resource: campaignResource,
          },
        ]),
        "updateCampaignBudget.atomicMutate"
      );
      const audit_label = await this.autoLabelCreated(customerId, [`customers/${cleanId}/campaigns/${campaignId}`], "campaign");

      const newBudgetResourceName = (mutateResult as any)
        ?.mutate_operation_responses?.[0]?.campaign_budget_result?.resource_name
        ?? tempBudgetResourceName;
      const change_log: ChangeLogResult =
        newBudgetResourceName === tempBudgetResourceName
          ? {
              recorded: false,
              log_path: this.changeLogFile(),
              change_ids: [],
              error: "the new budget's resource name was not in the response, so the swap was not recorded",
            }
          : await this.recordChangeLog([
              {
                customer_id: cleanId,
                tool: "google_ads_update_campaign_budget",
                kind: "budget_swap",
                entity_type: "campaign",
                resource_name: `customers/${cleanId}/campaigns/${campaignId}`,
                entity: `campaign "${campaignName}" (id ${campaignId})`,
                campaign_id: String(campaignId),
                campaign_name: campaignName,
                field: "campaign_budget",
                before: `customers/${cleanId}/campaignBudgets/${oldBudgetId}`,
                after: newBudgetResourceName,
              },
            ]);

      return {
        change_log,
        campaign_id: campaignId,
        campaign_name: campaignName,
        action: "created_new_budget",
        old_budget_id: oldBudgetId,
        old_daily_budget: Number(oldAmountMicros) / 1_000_000,
        new_budget_resource: newBudgetResourceName,
        new_daily_budget: dailyBudgetDollars,
        audit_label,
        audit_label_note: PARENT_LABEL_NOTE.budget,
        ...overrideFields,
        ...(await logBudgetOverride()),
      };
    } else {
      // Update existing budget amount in place
      await withResilience(
        () =>
          customer.campaignBudgets.update([{
            resource_name: `customers/${cleanId}/campaignBudgets/${oldBudgetId}`,
            amount_micros: newAmountMicros,
          }]),
        "updateCampaignBudget.updateInPlace"
      );
      const audit_label = await this.autoLabelCreated(customerId, [`customers/${cleanId}/campaigns/${campaignId}`], "campaign");
      const change_log = await this.recordChangeLog([
        {
          customer_id: cleanId,
          tool: "google_ads_update_campaign_budget",
          kind: "budget",
          entity_type: "campaign_budget",
          resource_name: `customers/${cleanId}/campaignBudgets/${oldBudgetId}`,
          entity: `campaign "${campaignName}" (id ${campaignId})`,
          campaign_id: String(campaignId),
          campaign_name: campaignName,
          field: "daily_budget",
          before: Number(oldAmountMicros) / 1_000_000,
          after: newAmountMicros / 1_000_000,
        },
      ]);

      return {
        change_log,
        campaign_id: campaignId,
        campaign_name: campaignName,
        action: "updated_in_place",
        budget_id: oldBudgetId,
        old_daily_budget: Number(oldAmountMicros) / 1_000_000,
        new_daily_budget: dailyBudgetDollars,
        warning: "This update affects ALL campaigns sharing this budget",
        audit_label,
        audit_label_note: PARENT_LABEL_NOTE.budget,
        ...overrideFields,
        ...(await logBudgetOverride()),
      };
    }
  }

  // ---------------------------------------------------------------------------
  // Before-value capture and google_ads_revert_change (changeLog.ts).
  // ---------------------------------------------------------------------------

  private changeLogFile(): string | null {
    return this.changeLogPath !== undefined ? this.changeLogPath : resolveChangeLogPath();
  }

  private async recordChangeLog(changes: NewChange[]): Promise<ChangeLogResult> {
    return recordChanges(changes, { logPath: this.changeLogFile() });
  }

  /**
   * Current status (enum name) and a display name for each resource. Unknown
   * or non-numeric resource names are skipped. Throws on a failed read.
   */
  private async readStatuses(
    customerId: string,
    entityType: StatusEntityType,
    resourceNames: string[]
  ): Promise<Map<string, { status: string; entity: string }>> {
    const out = new Map<string, { status: string; entity: string }>();
    const cleanId = customerId.replace(/-/g, "");
    const customer = this.getCustomer(customerId);
    if (entityType === "ad") {
      const wanted = new Set<string>();
      const adIds = new Set<string>();
      for (const rn of resourceNames) {
        const m = String(rn).match(/adGroupAds\/(\d+)~(\d+)$/);
        if (m) {
          wanted.add(`${m[1]}~${m[2]}`);
          adIds.add(m[2]);
        }
      }
      if (adIds.size === 0) return out;
      const rows = await withResilience(
        () =>
          customer.query(`
            SELECT ad_group.id, ad_group.name, ad_group_ad.ad.id, ad_group_ad.status
            FROM ad_group_ad
            WHERE ad_group_ad.ad.id IN (${[...adIds].join(", ")})
          `),
        "changeLog.readAdStatus"
      );
      for (const row of rows as any[]) {
        const key = `${row?.ad_group?.id}~${row?.ad_group_ad?.ad?.id}`;
        if (!wanted.has(key)) continue;
        out.set(`customers/${cleanId}/adGroupAds/${key}`, {
          status: enumLabel(enums.AdGroupAdStatus as any, row.ad_group_ad.status),
          entity: `ad (id ${row.ad_group_ad.ad.id}) in ad group "${row.ad_group?.name ?? ""}" (id ${row.ad_group.id})`,
        });
      }
      return out;
    }
    const ids = [...new Set(resourceNames.map((rn) => String(rn).match(/\/(\d+)$/)?.[1]).filter((x): x is string => !!x))];
    if (ids.length === 0) return out;
    const [table, e, plural] =
      entityType === "campaign"
        ? (["campaign", enums.CampaignStatus, "campaigns"] as const)
        : (["ad_group", enums.AdGroupStatus, "adGroups"] as const);
    const rows = await withResilience(
      () => customer.query(`SELECT ${table}.id, ${table}.name, ${table}.status FROM ${table} WHERE ${table}.id IN (${ids.join(", ")})`),
      `changeLog.read${table === "campaign" ? "Campaign" : "AdGroup"}Status`
    );
    for (const row of rows as any[]) {
      const r = row?.[table];
      if (!r?.id) continue;
      out.set(`customers/${cleanId}/${plural}/${r.id}`, {
        status: enumLabel(e as any, r.status),
        entity: `${table === "campaign" ? "campaign" : "ad group"} "${r.name ?? ""}" (id ${r.id})`,
      });
    }
    return out;
  }

  /** readStatuses for the capture path: a failed read never blocks the write. */
  private async readStatusesForCapture(customerId: string, entityType: StatusEntityType, resourceNames: string[]) {
    if (this.changeLogFile() === null) return { statuses: new Map<string, { status: string; entity: string }>() };
    try {
      return { statuses: await this.readStatuses(customerId, entityType, resourceNames) };
    } catch (e: any) {
      return { statuses: new Map<string, { status: string; entity: string }>(), error: String(e?.message ?? e) };
    }
  }

  /** Record each resource whose status the write actually changed. */
  private async captureStatusChanges(
    customerId: string,
    tool: string,
    entityType: StatusEntityType,
    resourceNames: string[],
    after: "ENABLED" | "PAUSED",
    before: { statuses: Map<string, { status: string; entity: string }>; error?: string }
  ): Promise<ChangeLogResult> {
    const logPath = this.changeLogFile();
    if (before.error) {
      return { recorded: false, log_path: logPath, change_ids: [], error: `before-values not read, nothing recorded: ${before.error}` };
    }
    const cleanId = customerId.replace(/-/g, "");
    const changes: NewChange[] = [];
    for (const rn of resourceNames) {
      const prior = before.statuses.get(rn);
      if (!prior || prior.status === after) continue;
      changes.push({
        customer_id: cleanId,
        tool,
        kind: "status",
        entity_type: entityType,
        resource_name: rn,
        entity: prior.entity,
        field: "status",
        before: prior.status,
        after,
      });
    }
    return recordChanges(changes, { logPath });
  }

  /**
   * Record a campaign's tCPA / tROAS change, read from the update actually
   * sent. Only a change within one bidding strategy is recorded: a revert
   * restores a target, never a strategy, so a strategy change is noted and
   * skipped.
   */
  private async captureBidChange(
    cleanId: string,
    campaignId: string,
    campaignName: string,
    previousStrategy: string,
    newStrategy: string,
    w: { oldCpaMicros: unknown; oldRoas: unknown; campaignUpdate: Record<string, any> }
  ): Promise<ChangeLogResult> {
    const logPath = this.changeLogFile();
    if (logPath && previousStrategy !== newStrategy) {
      return {
        recorded: false,
        log_path: logPath,
        change_ids: [],
        note: `Bidding strategy changed (${previousStrategy} -> ${newStrategy}): not recorded. google_ads_revert_change restores a target within one strategy only.`,
      };
    }
    const u = w.campaignUpdate;
    const dollars = (micros: unknown) => (typeof micros === "number" && micros > 0 ? micros / 1_000_000 : null);
    const ratio = (v: unknown) => (typeof v === "number" && v > 0 ? v : null);
    let field: "target_cpa" | "target_roas" | null = null;
    let before: number | null = null;
    let after: number | null = null;
    if (u.maximize_conversions || u.target_cpa) {
      field = "target_cpa";
      before = dollars(w.oldCpaMicros);
      after = dollars((u.maximize_conversions ?? u.target_cpa).target_cpa_micros);
    } else if (u.maximize_conversion_value || u.target_roas) {
      field = "target_roas";
      before = ratio(w.oldRoas);
      after = ratio((u.maximize_conversion_value ?? u.target_roas).target_roas);
    }
    const changes: NewChange[] =
      field && before !== after
        ? [
            {
              customer_id: cleanId,
              tool: "google_ads_update_campaign_bidding",
              kind: "bid",
              entity_type: "campaign",
              resource_name: `customers/${cleanId}/campaigns/${campaignId}`,
              entity: `campaign "${campaignName}" (id ${campaignId})`,
              campaign_id: String(campaignId),
              campaign_name: campaignName,
              field,
              strategy: newStrategy,
              before,
              after,
            },
          ]
        : [];
    return recordChanges(changes, { logPath });
  }

  /** Record each final-URL list a write actually changed. */
  private async captureFinalUrlChanges(
    changes: Array<Omit<NewChange, "kind" | "field"> & { before: string[]; after: string[] }>
  ): Promise<ChangeLogResult> {
    const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
    return this.recordChangeLog(
      changes
        .filter((c) => !same(c.before, c.after))
        .map((c) => ({ ...c, kind: "final_urls" as const, field: "final_urls" as const, before: [...c.before], after: [...c.after] }))
    );
  }

  /** Live final URLs of ads by their ad_group_ad resource names (`.../adGroupAds/AG~AD`). Throws on a failed read. */
  private async readAdFinalUrls(customerId: string, resourceNames: string[]): Promise<Map<string, { final_urls: string[]; entity: string }>> {
    const out = new Map<string, { final_urls: string[]; entity: string }>();
    const cleanId = customerId.replace(/-/g, "");
    const wanted = new Set<string>();
    const adIds = new Set<string>();
    for (const rn of resourceNames) {
      const m = String(rn).match(/adGroupAds\/(\d+)~(\d+)$/);
      if (m) {
        wanted.add(`${m[1]}~${m[2]}`);
        adIds.add(m[2]);
      }
    }
    if (adIds.size === 0) return out;
    const rows = await withResilience(
      () =>
        this.getCustomer(customerId).query(`
          SELECT ad_group.id, ad_group.name, ad_group_ad.ad.id, ad_group_ad.ad.final_urls
          FROM ad_group_ad
          WHERE ad_group_ad.ad.id IN (${[...adIds].join(", ")})
        `),
      "changeLog.readAdFinalUrls"
    );
    for (const row of rows as any[]) {
      const key = `${row?.ad_group?.id}~${row?.ad_group_ad?.ad?.id}`;
      if (!wanted.has(key)) continue;
      out.set(`customers/${cleanId}/adGroupAds/${key}`, {
        final_urls: [...(row.ad_group_ad.ad.final_urls ?? [])],
        entity: `ad (id ${row.ad_group_ad.ad.id}) in ad group "${row.ad_group?.name ?? ""}" (id ${row.ad_group.id})`,
      });
    }
    return out;
  }

  /** Recorded changes for one account, newest first (read-only; the local log only). */
  async listRecordedChanges(customerId: string, limit: number = 20) {
    const logPath = this.changeLogFile();
    if (!logPath) return { log_path: null, changes: [], note: "The change log is off (GOOGLE_ADS_MCP_CHANGE_LOG=off)." };
    const cleanId = customerId.replace(/-/g, "");
    const changes = (await readChanges(logPath)).filter((c) => c.customer_id === cleanId).reverse().slice(0, Math.max(1, limit));
    return { log_path: logPath, changes };
  }

  /**
   * Restore a recorded change's before-value. Refuses (ExpectedOldMismatch,
   * no write) when the live value is no longer the change's after-value. A
   * budget restore, and a budget swap's re-point, obey the same ±20% ceiling
   * as google_ads_update_campaign_budget; a bid restore obeys the bidding
   * tool's ceiling and loosening rule. Dry run unless dry_run: false or
   * validate_only: true.
   */
  async revertChange(
    customerId: string,
    changeId: string,
    opts: { dry_run?: boolean; validate_only?: boolean; confirm_large_change?: boolean; reason?: string; overrideLog?: OverrideLogTarget } = {}
  ) {
    const logPath = this.changeLogFile();
    if (!logPath) throw new RevertRefused("The change log is off (GOOGLE_ADS_MCP_CHANGE_LOG=off), so there is no recorded change to revert.");
    const change = (await readChanges(logPath)).find((c) => c.change_id === changeId);
    if (!change) {
      throw new RevertRefused(`No recorded change ${changeId}. Call google_ads_revert_change without change_id to list recorded changes.`);
    }
    const cleanId = customerId.replace(/-/g, "");
    if (change.customer_id !== cleanId) {
      throw new RevertRefused(`Change ${changeId} was recorded in another account (customer ${change.customer_id}), not ${cleanId}. No write was made.`);
    }
    const customer = this.getCustomer(customerId);
    const rn = change.resource_name;

    let live: unknown;
    const liveContext: { strategy?: string } = {};
    // Daily amounts behind a budget restore or a swap re-point (micros), for the ceiling.
    let budgetFromMicros: number | null = null;
    let budgetToMicros: number | null = null;
    const extra: Record<string, unknown> = {};

    if (change.kind === "budget") {
      const budgetId = requireNumericId(idOf(rn), "budget id");
      const [row] = await withResilience(
        () => customer.query(`SELECT campaign_budget.id, campaign_budget.amount_micros FROM campaign_budget WHERE campaign_budget.id = ${budgetId}`),
        "revertChange.readBudget"
      );
      if (!row?.campaign_budget) throw new RevertRefused(`${change.entity}: budget ${budgetId} was not found. No write was made.`);
      live = Number(row.campaign_budget.amount_micros ?? 0) / 1_000_000;
    } else if (change.kind === "status") {
      const hit = (await this.readStatuses(customerId, change.entity_type as StatusEntityType, [rn])).get(rn);
      if (!hit) throw new RevertRefused(`${change.entity} was not found. No write was made.`);
      live = hit.status;
    } else if (change.kind === "bid") {
      const campaignId = requireNumericId(idOf(rn), "campaign id");
      const [row] = await withResilience(
        () =>
          customer.query(`
            SELECT campaign.id, campaign.name, campaign.bidding_strategy_type, campaign.bidding_strategy,
                   campaign.target_cpa.target_cpa_micros, campaign.maximize_conversions.target_cpa_micros,
                   campaign.target_roas.target_roas, campaign.maximize_conversion_value.target_roas
            FROM campaign
            WHERE campaign.id = ${campaignId}
          `),
        "revertChange.readBidding"
      );
      if (!row?.campaign) throw new RevertRefused(`${change.entity} was not found. No write was made.`);
      if (wouldDetachPortfolioStrategy(row.campaign.bidding_strategy)) {
        throw new RevertRefused(
          `${change.entity} is on portfolio bid strategy ${row.campaign.bidding_strategy} now; restoring a campaign-level target would detach it. No write was made.`
        );
      }
      liveContext.strategy = BIDDING_TYPE_ENUM_TO_NAME[row.campaign.bidding_strategy_type as number] || "UNKNOWN";
      if (change.field === "target_cpa") {
        const micros = row.campaign.target_cpa?.target_cpa_micros ?? row.campaign.maximize_conversions?.target_cpa_micros;
        live = typeof micros === "number" && micros > 0 ? micros / 1_000_000 : null;
      } else {
        const roas = row.campaign.target_roas?.target_roas ?? row.campaign.maximize_conversion_value?.target_roas;
        live = typeof roas === "number" && roas > 0 ? roas : null;
      }
    } else if (change.kind === "final_urls") {
      if (change.entity_type === "asset") {
        const assetId = requireNumericId(idOf(rn), "asset id");
        const [row] = await withResilience(
          () => customer.query(`SELECT asset.id, asset.final_urls FROM asset WHERE asset.id = ${assetId}`),
          "revertChange.readAssetUrls"
        );
        if (!row?.asset) throw new RevertRefused(`${change.entity} was not found. No write was made.`);
        live = [...(row.asset.final_urls ?? [])];
      } else {
        const hit = (await this.readAdFinalUrls(customerId, [rn])).get(rn);
        if (!hit) throw new RevertRefused(`${change.entity} was not found. No write was made.`);
        live = hit.final_urls;
      }
    } else {
      // budget_swap: the campaign's live budget must still be the one the swap created.
      const campaignId = requireNumericId(idOf(rn), "campaign id");
      const [row] = await withResilience(
        () =>
          customer.query(`SELECT campaign.id, campaign.name, campaign.campaign_budget, campaign.bidding_strategy FROM campaign WHERE campaign.id = ${campaignId}`),
        "revertChange.readCampaignBudget"
      );
      if (!row?.campaign) throw new RevertRefused(`${change.entity} was not found. No write was made.`);
      live = row.campaign.campaign_budget ?? null;
      if (live === change.after && wouldDetachPortfolioStrategy(row.campaign.bidding_strategy)) {
        throw new RevertRefused(
          `${change.entity} is on portfolio bid strategy ${row.campaign.bidding_strategy}; google_ads_update_campaign_budget does not swap budgets on a portfolio campaign, so the revert does not either. No write was made.`
        );
      }
    }

    const plan = planRevert(change, live, liveContext);

    if (change.kind === "budget_swap") {
      const oldId = requireNumericId(idOf(plan.restore_to), "budget id");
      const newId = requireNumericId(idOf(change.after), "budget id");
      const rows = await withResilience(
        () =>
          customer.query(`
            SELECT campaign_budget.id, campaign_budget.amount_micros, campaign_budget.status,
                   campaign_budget.explicitly_shared, campaign_budget.reference_count
            FROM campaign_budget
            WHERE campaign_budget.id IN (${oldId}, ${newId})
          `),
        "revertChange.readSwapBudgets"
      );
      const byId = new Map<string, any>((rows as any[]).map((r) => [String(r?.campaign_budget?.id), r.campaign_budget]));
      const oldB = byId.get(oldId);
      const newB = byId.get(newId);
      if (!oldB) throw new RevertRefused(`${change.entity}: the old budget (id ${oldId}) was not found. No write was made.`);
      if (enumLabel(enums.BudgetStatus as any, oldB.status) !== "ENABLED") {
        throw new RevertRefused(`${change.entity}: the old budget (id ${oldId}) is ${enumLabel(enums.BudgetStatus as any, oldB.status)}, so the campaign cannot go back to it. No write was made.`);
      }
      if (!oldB.explicitly_shared && Number(oldB.reference_count ?? 0) > 0) {
        throw new RevertRefused(
          `${change.entity}: the old budget (id ${oldId}) is not shared and another campaign uses it now, so it cannot take this campaign back. No write was made.`
        );
      }
      budgetFromMicros = Number(newB?.amount_micros ?? 0);
      budgetToMicros = Number(oldB.amount_micros ?? 0);
      extra.live_daily_budget = budgetFromMicros / 1_000_000;
      extra.restore_daily_budget = budgetToMicros / 1_000_000;
      extra.note = `The campaign goes back to budget id ${oldId}; the budget the swap created (id ${newId}) is left in the account with no campaign.`;
    } else if (change.kind === "budget") {
      budgetFromMicros = Math.round(Number(plan.live) * 1_000_000);
      budgetToMicros = Math.round(Number(plan.restore_to) * 1_000_000);
    }

    const summary = {
      change_id: change.change_id,
      recorded_at: change.timestamp,
      recorded_by: change.tool,
      entity: change.entity,
      field: change.field,
      live: plan.live,
      restore_to: plan.restore_to,
      ...extra,
    };

    let ceiling: { deltaPct: number | null; override: boolean } | null = null;
    if (budgetFromMicros !== null && budgetToMicros !== null) {
      ceiling = evaluateBudgetChange({
        campaignId: change.campaign_id ?? "",
        campaignName: change.campaign_name ?? change.entity,
        oldMicros: budgetFromMicros,
        newMicros: budgetToMicros,
        confirmLargeChange: opts.confirm_large_change,
        reason: opts.reason,
      });
    } else if (change.kind === "bid") {
      ceiling = evaluateBidRestore({
        entity: change.entity,
        field: change.field,
        live: plan.live as number | null,
        restoreTo: plan.restore_to as number | null,
        confirmLargeChange: opts.confirm_large_change,
        reason: opts.reason,
      });
    }

    const dryRun = opts.dry_run ?? !opts.validate_only;
    if (dryRun && !opts.validate_only) return { dry_run: true as const, ...summary };

    const mo = { validate_only: !!opts.validate_only, partial_failure: false };
    if (change.kind === "budget") {
      await withResilience(
        () => (customer.campaignBudgets as any).update([{ resource_name: rn, amount_micros: Math.round(Number(plan.restore_to) * 1_000_000) }], mo),
        "revertChange.budget"
      );
    } else if (change.kind === "bid") {
      const restore = plan.restore_to as number | null;
      const update = buildBiddingCampaignUpdate(String(change.strategy), {
        resourceName: rn,
        ...(change.field === "target_cpa"
          ? { targetCpaMicros: restore === null ? 0 : Math.round(restore * 1_000_000) }
          : { targetRoas: restore === null ? 0 : restore }),
      });
      await withResilience(() => (customer.campaigns as any).update([update], mo), "revertChange.bid");
    } else if (change.kind === "final_urls") {
      const urls = [...(plan.restore_to as string[])];
      if (change.entity_type === "asset") {
        await withResilience(() => (customer.assets as any).update([{ resource_name: rn, final_urls: urls }], mo), "revertChange.assetUrls");
      } else {
        // AdService edits the shared Ad in place (same ad id), as google_ads_update_ad_final_urls does.
        const adId = requireNumericId(String(rn).split("~").pop(), "ad id");
        await withResilience(() => (customer.ads as any).update([{ resource_name: buildAdResourceName(cleanId, adId), final_urls: urls }], mo), "revertChange.adUrls");
      }
    } else if (change.kind === "budget_swap") {
      await withResilience(() => (customer.campaigns as any).update([{ resource_name: rn, campaign_budget: plan.restore_to }], mo), "revertChange.budgetSwap");
    } else if (change.entity_type === "campaign") {
      await withResilience(() => (customer.campaigns as any).update([{ resource_name: rn, status: (enums.CampaignStatus as any)[plan.restore_to as string] }], mo), "revertChange.campaignStatus");
    } else if (change.entity_type === "ad_group") {
      await withResilience(() => (customer.adGroups as any).update([{ resource_name: rn, status: (enums.AdGroupStatus as any)[plan.restore_to as string] }], mo), "revertChange.adGroupStatus");
    } else {
      await withResilience(() => (customer.adGroupAds as any).update([{ resource_name: rn, status: (enums.AdGroupAdStatus as any)[plan.restore_to as string] }], mo), "revertChange.adStatus");
    }
    if (opts.validate_only) return { validate_only: true as const, passed: true, ...summary };

    let audit_label: unknown;
    let labelNote: Record<string, unknown> = {};
    if (change.kind === "budget") {
      audit_label = await this.autoLabelCreated(customerId, [`customers/${cleanId}/campaigns/${change.campaign_id}`], "campaign");
      labelNote = { audit_label_note: PARENT_LABEL_NOTE.budget, warning: "The restore applies to every campaign sharing this budget." };
    } else if (change.entity_type === "asset") {
      audit_label = null;
      labelNote = { audit_label_note: "An asset cannot carry a label in Google Ads, so nothing was labeled." };
    } else {
      audit_label = await this.autoLabelCreated(customerId, [rn], change.entity_type as StatusEntityType);
    }
    const change_log = await this.recordChangeLog([
      {
        customer_id: cleanId,
        tool: "google_ads_revert_change",
        kind: change.kind,
        entity_type: change.entity_type,
        resource_name: rn,
        entity: change.entity,
        ...(change.campaign_id ? { campaign_id: change.campaign_id } : {}),
        ...(change.campaign_name ? { campaign_name: change.campaign_name } : {}),
        ...(change.strategy ? { strategy: change.strategy } : {}),
        field: change.field,
        before: plan.live as ChangeValue,
        after: plan.restore_to,
        reverts: change.change_id,
      },
    ]);
    const fmt = (v: unknown) =>
      change.kind === "bid" ? (v === null ? "no target" : String(v)) : formatDollarsFromMicros(Number(v));
    const override = ceiling?.override
      ? {
          large_change_override: true,
          ...(ceiling.deltaPct !== null ? { change_pct: Math.round(ceiling.deltaPct) } : {}),
          reason: opts.reason,
          override_log: await recordOverride(
            {
              tool: "google_ads_revert_change",
              entity: change.entity,
              old: change.kind === "bid" ? fmt(plan.live) : fmt(budgetFromMicros),
              new: change.kind === "bid" ? fmt(plan.restore_to) : fmt(budgetToMicros),
              change_pct: ceiling.deltaPct,
              reason: opts.reason ?? null,
            },
            opts.overrideLog
          ),
        }
      : {};
    return {
      reverted: true as const,
      ...summary,
      audit_label,
      ...labelNote,
      change_log,
      ...override,
    };
  }

  // Detach a campaign from its portfolio bid strategy, dropping it to
  // campaign-level Maximize Conversions with no target. This is the only
  // sanctioned way to break a portfolio attachment — updateCampaignBidding
  // and updateCampaignBudget's createNewBudget path both refuse to do it
  // silently and point callers here instead.
  async detachPortfolioBidStrategy(customerId: string, campaignId: string) {
    campaignId = requireNumericId(campaignId, "campaign_id");
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");

    const [current] = await withResilience(
      () =>
        customer.query(`
          SELECT campaign.id, campaign.name, campaign.bidding_strategy, campaign.bidding_strategy_type
          FROM campaign
          WHERE campaign.id = ${campaignId}
        `),
      "detachPortfolioBidStrategy.query"
    );

    if (!current?.campaign?.name) {
      throw new Error(`Campaign ${campaignId} not found`);
    }

    const portfolioStrategyResource = current.campaign.bidding_strategy;
    if (!wouldDetachPortfolioStrategy(portfolioStrategyResource)) {
      throw new Error(`Campaign ${campaignId} is not attached to a portfolio bid strategy — nothing to detach`);
    }

    await withResilience(
      () =>
        customer.campaigns.update([{
          resource_name: `customers/${cleanId}/campaigns/${campaignId}`,
          maximize_conversions: { target_cpa_micros: 0 },
        }]),
      "detachPortfolioBidStrategy.update"
    );
    const audit_label = await this.autoLabelCreated(customerId, [`customers/${cleanId}/campaigns/${campaignId}`], "campaign");

    return {
      campaign_id: campaignId,
      campaign_name: current.campaign.name,
      previous_portfolio_strategy_resource: portfolioStrategyResource,
      new_strategy: "MAXIMIZE_CONVERSIONS",
      audit_label,
      warning: "Detached from portfolio strategy → campaign-level Maximize Conversions with no target. Re-apply tCPA/tROAS targets if needed.",
    };
  }

  // Create a campaign (paused by default). Supports SEARCH (back-compat) and
  // DEMAND_GEN channels, plus richer bidding strategies, geo/language targeting,
  // and start/end dates. The pure payload shape is built by
  // buildCampaignCreatePayload (see campaignBuilder.ts) so it can be unit-tested
  // independently of the live API.
  async createCampaign(customerId: string, campaign: CampaignCreateInput, guardOpts: WriteGuardOpts = {}) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");

    const plan = buildCampaignCreatePayload(campaign);

    // Name checks before any write: the timeframe token against the end date
    // given here, and the length cap. RTG is checked when an audience attaches.
    const guard = await this.runWriteGuard(
      customerId,
      "google_ads_create_campaign",
      `campaign "${campaign.name}"`,
      (policy) => this.nameGuardFindings(policy, campaign.name, campaign.end_date ?? null),
      guardOpts
    );

    // One atomic GoogleAdsService.mutate: budget, campaign and campaign
    // criteria, linked by temporary resource names. Origin 2026-12-08: the
    // budget used to be created first, on its own; when Google then refused the
    // campaign the budget was left behind as an orphan. Without partial_failure
    // a refusal of any operation creates nothing. mutateResources also skips the
    // typed client's validation, which lacks fields DEMAND_GEN needs
    // (contains_eu_political_advertising, audience_setting).
    const tempBudgetResourceName = `customers/${cleanId}/campaignBudgets/-1`;
    const tempCampaignResourceName = `customers/${cleanId}/campaigns/-2`;
    const budgetResource = { ...plan.budget, resource_name: tempBudgetResourceName };
    const campaignResource = {
      ...plan.campaign,
      resource_name: tempCampaignResourceName,
      campaign_budget: tempBudgetResourceName,
    };
    const criterionResources = plan.criteria.map((c) => ({ campaign: tempCampaignResourceName, ...c }));
    const ops: any[] = [
      { entity: "campaign_budget", operation: "create", resource: budgetResource },
      { entity: "campaign", operation: "create", resource: campaignResource },
      ...criterionResources.map((resource) => ({ entity: "campaign_criterion", operation: "create", resource })),
    ];
    const validateOnly = campaign.validate_only === true;

    const mutateResp: any = await withResilience(
      () => customer.mutateResources(ops, { validate_only: validateOnly, partial_failure: false } as any),
      validateOnly ? "createCampaign.validateOnly" : "createCampaign.atomicMutate"
    );

    if (validateOnly) {
      return {
        validate_only: true,
        passed: true,
        payload: { budget: budgetResource, campaign: campaignResource, criteria: criterionResources },
        write_guards: guard.report,
      };
    }

    const responses: any[] = mutateResp?.mutate_operation_responses || [];
    const campaignResult: any = {
      results: responses.map((r: any) => r?.campaign_result).filter(Boolean),
      budget_resource_name: responses.map((r: any) => r?.campaign_budget_result?.resource_name).find(Boolean),
    };
    const campaignRNs = campaignResult.results.map((r: any) => r.resource_name).filter(Boolean);

    // GLOBAL rule: auto-apply Claude-MM-DD-YY label to the new campaign
    await this.autoLabelCreated(customerId, campaignRNs, "campaign");

    const overrideLog = await guard.logOverride();
    if (campaignResult && typeof campaignResult === "object") {
      Object.assign(campaignResult, { write_guards: guard.report, ...overrideLog });
    }
    return campaignResult;
  }

  // Create an ad group (paused by default). Supports SEARCH_STANDARD (default,
  // back-compat) and DEMAND_GEN_MULTI_ASSET_AD_GROUP. DG path flows through
  // mutateResources because the v23 client enum map is missing the DG value;
  // see adGroupBuilder.ts for details.
  async createAdGroup(customerId: string, adGroup: {
    name: string;
    campaign_id: string;
    cpc_bid_micros?: number;
    type?: AdGroupTypeName;
    demand_gen_channels?: string[];
  }) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");

    const payload = buildAdGroupCreatePayload({
      customer_id_clean: cleanId,
      name: adGroup.name,
      campaign_id: adGroup.campaign_id,
      cpc_bid_micros: adGroup.cpc_bid_micros,
      type: adGroup.type,
      demand_gen_channels: adGroup.demand_gen_channels,
    });

    let result: any;
    if (adGroup.type === "DEMAND_GEN_MULTI_ASSET_AD_GROUP") {
      // Bypass the client-side enum validator. mutateResources accepts the
      // raw numeric proto value (21).
      const mutateResp = await withResilience(
        () =>
          customer.mutateResources([
            {
              entity: "ad_group",
              operation: "create",
              resource: payload as any,
            } as any,
          ]),
        "createAdGroup.demandGen"
      );
      result = {
        results: (mutateResp.mutate_operation_responses || [])
          .map((r: any) => r.ad_group_result)
          .filter(Boolean),
      };
    } else {
      result = await withResilience(
        () => customer.adGroups.create([payload as any]),
        "createAdGroup"
      );
    }

    // GLOBAL rule: auto-apply Claude-MM-DD-YY label to the new ad group
    const adGroupRNs = ((result as any).results || []).map((r: any) => r.resource_name).filter(Boolean);
    await this.autoLabelCreated(customerId, adGroupRNs, "ad_group");

    return result;
  }


  // Create an image asset for use in Demand Gen (or other image-capable) ads.
  // Validates mime type (PNG/JPEG/GIF), size (≤5MB), and min dimensions (600x314)
  // before hitting the API. Assets cannot carry a label (UNLABELABLE_AUDIT).
  async createImageAsset(customerId: string, input: ImageInput) {
    const prepared = prepareImageForUpload(input);
    if (!prepared.valid) {
      throw new Error("Image validation failed:\n" + prepared.errors.join("\n"));
    }

    const customer = this.getCustomer(customerId);

    const result = await withResilience(
      () =>
        customer.assets.create([
          {
            name: input.name,
            type: enums.AssetType.IMAGE,
            image_asset: {
              data: prepared.bytes!,
              file_size: prepared.bytes!.length,
              mime_type: mimeToAssetMimeEnum(prepared.mime_type!),
              full_size: {
                width_pixels: prepared.width!,
                height_pixels: prepared.height!,
                url: "",
              },
            },
          } as any,
        ]),
      "createImageAsset"
    );

    const results = (result as any).results || [];
    const resourceName: string | undefined = results[0]?.resource_name;
    const assetId = resourceName ? resourceName.split("/").pop() : undefined;

    return {
      asset_id: assetId,
      resource_name: resourceName,
      ...UNLABELABLE_AUDIT,
      name: input.name,
      bytes: prepared.bytes!.length,
      mime_type: prepared.mime_type!,
      width: prepared.width,
      height: prepared.height,
    };
  }

  // Create a LeadFormAsset. v1: standard fields only. No delivery_methods —
  // leads land in Google Ads UI and must be exported as CSV (or routed via
  // Zapier) until a v2 ships with webhook support.
  async createLeadFormAsset(customerId: string, input: LeadFormInput, opts: { validate_only?: boolean } & WriteGuardOpts = {}) {
    const validation = validateLeadFormInput(input);
    if (!validation.valid) {
      throw new Error("LeadForm validation failed:\n" + validation.errors.join("\n"));
    }

    // URL lint on the landing page only: privacy_policy_url and webhook.url
    // are not landing pages (writeGuards.ts url_lint.skip).
    const guard = await this.urlWriteGuard(
      customerId,
      "google_ads_create_lead_form_asset",
      `lead form "${input.name}"`,
      (input.final_urls ?? []).map((value: string) => ({ field: "final_urls", kind: "final_url" as const, value })),
      opts,
      !opts.validate_only
    );

    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");
    const leadFormAsset = buildLeadFormAssetPayload(input, cleanId);

    const result = await withResilience(
      () =>
        customer.assets.create(
          [
            {
              name: input.name,
              type: enums.AssetType.LEAD_FORM,
              final_urls: input.final_urls,
              lead_form_asset: leadFormAsset,
            } as any,
          ],
          { validate_only: !!opts.validate_only, partial_failure: false } as any
        ),
      "createLeadFormAsset"
    );

    if (opts.validate_only) {
      return { validate_only: true, passed: true, ...summarizeLeadFormResult(input, undefined), write_guards: guard.report };
    }

    const results = (result as any).results || [];
    const resourceName: string | undefined = results[0]?.resource_name;

    const overrideLog = await guard.logOverride();
    return { ...summarizeLeadFormResult(input, resourceName), ...UNLABELABLE_AUDIT, write_guards: guard.report, ...overrideLog };
  }

  // Create a responsive search ad (paused by default)
  async createResponsiveSearchAd(customerId: string, ad: {
    ad_group_id: string;
    final_urls: string[];
    headlines: Array<string | { text: string; pinned_position?: number }>; // max 15
    descriptions: Array<string | { text: string; pinned_position?: number }>; // max 4
    path1: string;
    path2: string;
    /** Additional labels to attach beyond the auto-applied claude-YYYY-MM-DD. */
    labels?: string[];
    /** Optional free-text description appended to the auto label as a kebab
     *  slug: claude-MM-DD-YY-<label_descriptor>. */
    label_descriptor?: string;
    /** Internal-only: pass false when cloning a pre-existing ad's exact
     *  content (e.g. from updateAdFinalUrls) so an ad that never had a
     *  display path isn't blocked from being faithfully replicated. Not
     *  exposed on the public create_responsive_search_ad tool schema --
     *  direct callers always get the default (true) hygiene requirement. */
    requirePathSegments?: boolean;
    /** Escape hatch for the 15-headline/4-description house floor. Exposed
     *  on the public create_responsive_search_ad tool schema. */
    allow_partial_assets?: boolean;
  }, guardOpts: WriteGuardOpts = {}) {
    const guard = await this.urlWriteGuard(
      customerId,
      "google_ads_create_responsive_search_ad",
      `new ad in ad group ${ad.ad_group_id}`,
      (ad.final_urls ?? []).map((value: string) => ({ field: "final_urls", kind: "final_url" as const, value })),
      guardOpts
    );
    const customer = this.getCustomer(customerId);

    // Normalize to { text, pinned_position? } format
    const normalizedHeadlines = ad.headlines.map(h =>
      typeof h === "string" ? { text: h } : h
    );
    const normalizedDescriptions = ad.descriptions.map(d =>
      typeof d === "string" ? { text: d } : d
    );

    // Run the same lint rules the google_ads_validate_ad tool enforces.
    // The auto-label satisfies the ≥1 label requirement, so we pass a
    // synthetic label through to the validator (additional caller-supplied
    // labels in ad.labels are tacked on after creation alongside the
    // auto-date label).
    const validation = validateRsa({
      headlines: normalizedHeadlines.map(h => h.text),
      descriptions: normalizedDescriptions.map(d => d.text),
      final_urls: ad.final_urls,
      path1: ad.path1,
      path2: ad.path2,
      labels: ["__auto_claude_label__", ...(ad.labels ?? [])],
      requirePathSegments: ad.requirePathSegments,
      enforceAssetFloor: !ad.allow_partial_assets,
    });
    if (!validation.valid) {
      throw new Error("RSA validation failed:\n" + validation.errors.join("\n"));
    }

    // Map pinned_position to ServedAssetFieldType enum values
    const HEADLINE_PIN_MAP: Record<number, number> = { 1: 2, 2: 3, 3: 4 }; // HEADLINE_1=2, HEADLINE_2=3, HEADLINE_3=4
    const DESCRIPTION_PIN_MAP: Record<number, number> = { 1: 5, 2: 6 }; // DESCRIPTION_1=5, DESCRIPTION_2=6

    const result = await withResilience(
      () =>
        customer.adGroupAds.create([{
          ad_group: `customers/${customerId.replace(/-/g, "")}/adGroups/${ad.ad_group_id}`,
          status: enums.AdGroupAdStatus.PAUSED, // Always create paused
          ad: {
            responsive_search_ad: {
              headlines: normalizedHeadlines.map(h => ({
                text: h.text,
                ...(h.pinned_position && HEADLINE_PIN_MAP[h.pinned_position]
                  ? { pinned_field: HEADLINE_PIN_MAP[h.pinned_position] }
                  : {}),
              })),
              descriptions: normalizedDescriptions.map(d => ({
                text: d.text,
                ...(d.pinned_position && DESCRIPTION_PIN_MAP[d.pinned_position]
                  ? { pinned_field: DESCRIPTION_PIN_MAP[d.pinned_position] }
                  : {}),
              })),
              path1: ad.path1,
              path2: ad.path2,
            },
            final_urls: ad.final_urls,
          },
        }]),
      "createResponsiveSearchAd"
    );

    // GLOBAL rule: auto-apply Claude-MM-DD-YY label to the new ad
    const adRNs = ((result as any).results || []).map((r: any) => r.resource_name).filter(Boolean);
    await this.autoLabelCreated(customerId, adRNs, "ad", ad.label_descriptor);
    // Attach any caller-supplied custom labels on top of the auto-date label.
    // Must run AFTER creation so the ad resource names exist. (Previously
    // omitted, which silently dropped the `labels` array — see BACKLOG.md.)
    await this.applyCustomLabels(customerId, adRNs, "ad", ad.labels);

    const overrideLog = await guard.logOverride();
    return Object.assign(result as any, { write_guards: guard.report, ...overrideLog });
  }

  // Create a Demand Gen multi-asset ad (paused by default). Validates character
  // limits and count caps before hitting the API. Fails fast if the ad_group
  // isn't a DEMAND_GEN_MULTI_ASSET_AD_GROUP. Uses mutateResources because the
  // v23 typed helper doesn't know about DG ad types.
  async createDemandGenMultiAssetAd(
    customerId: string,
    input: DemandGenAdInput & {
      ad_group_id: string;
      labels?: string[];
      /** Not an API field on multi-asset ads; passed through only so this can refuse it loudly. */
      long_headlines?: string[];
      /** Not an API field on multi-asset ads (no videos on DemandGenMultiAssetAdInfo); refused loudly. */
      video_asset_ids?: string[];
      /** Skip the logo name check (logoAssetNames.ts). */
      allow_person_photo_logos?: boolean;
    },
    guardOpts: WriteGuardOpts = {}
  ) {
    // Refused rather than dropped, as in updateDemandGenMultiAssetAd: the
    // library would encode the ad without them and the create would succeed.
    if (input.long_headlines?.length) {
      throw new Error(
        "long_headlines cannot be set on a Demand Gen multi-asset ad: the API has no such field on DemandGenMultiAssetAdInfo (long headlines belong to Demand Gen video ads). Nothing was created."
      );
    }

    // Refused rather than dropped: DemandGenMultiAssetAdInfo has no videos
    // field, so the library drops them on the wire and Google creates an
    // image-only ad (20 ads lost their videos this way on 2026-08-03).
    if (input.video_asset_ids?.length) {
      throw new Error(
        "video_asset_ids cannot be set on a Demand Gen multi-asset ad: the API has no videos field on DemandGenMultiAssetAdInfo, so the videos would be dropped and an image-only ad created. Create a Demand Gen video ad with google_ads_create_demand_gen_video_responsive_ad instead. Nothing was created."
      );
    }

    // Validate before anything else — catches character/count issues cleanly.
    const validation = validateDemandGenAd(input);
    if (!validation.valid) {
      throw new Error("Demand Gen ad validation failed:\n" + validation.errors.join("\n"));
    }

    // Resolve the client's asset-automation policy BEFORE creating anything:
    // a malformed policy file refuses the create rather than leaving an ad
    // behind with Google's default (both automations ON).
    let policy: ResolvedPolicy;
    try {
      policy = resolveDgPolicy(this.getClientForCustomerId(customerId)?.folder);
    } catch (e: any) {
      throw new Error(`Demand Gen ad not created: asset-automation policy unreadable (${e.message})`);
    }

    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");

    // Guard: the ad_group must belong to a Demand Gen campaign. We also read
    // the parent campaign's advertising_channel_type because google-ads-api
    // v23 returns undefined for ad_group.type when the stored proto value
    // (21 = DEMAND_GEN_MULTI_ASSET_AD_GROUP) isn't in its local enum map. The
    // parent campaign's channel type is the authoritative check: DG campaigns
    // can only contain DG ad groups.
    const agRows = await withResilience(
      () =>
        customer.query(
          `SELECT ad_group.id, ad_group.type, campaign.advertising_channel_type FROM ad_group WHERE ad_group.id = ${sanitizeNumericId(
            input.ad_group_id
          )}`
        ),
      "createDemandGenMultiAssetAd.adGroupLookup"
    );
    if (!agRows || agRows.length === 0) {
      throw new Error(`Ad group ${input.ad_group_id} not found`);
    }
    if (!isDemandGenAdGroup(agRows[0])) {
      const agType = (agRows[0] as any)?.ad_group?.type;
      const cType = (agRows[0] as any)?.campaign?.advertising_channel_type;
      throw new Error(
        `Ad group ${input.ad_group_id} is not a Demand Gen ad group (ad_group.type='${agType}', campaign.advertising_channel_type='${cType}'). It must belong to a DEMAND_GEN campaign.`
      );
    }

    // Logo names, before anything is created. The tool input carries logo
    // asset ids only, so a PreToolUse hook can't tell a brand mark from a photo
    // of a person; this read can (logoAssetNames.ts). A failed read refuses:
    // it is never taken to mean the names are fine.
    const logoIds = input.logo_image_asset_ids ?? [];
    if (logoIds.length && !input.allow_person_photo_logos) {
      const gaql = logoAssetNamesQuery(logoIds);
      let logoRows: any[];
      try {
        logoRows = await withResilience(() => customer.query(gaql), "createDemandGenMultiAssetAd.logoAssetNames");
      } catch (e: any) {
        throw new Error(
          `Demand Gen ad not created: could not read the logo assets' names (${e.message}), so the person-photo logo check could not run. Retry, or pass allow_person_photo_logos=true to create without the check.`
        );
      }
      const refusal = logoNameRefusal(logoIds, logoRows ?? []);
      if (refusal) throw new Error(refusal);
    }

    const payload = buildDemandGenAdPayload({
      customer_id_clean: cleanId,
      ad_group_id: input.ad_group_id,
      input,
    });

    const guard = await this.urlWriteGuard(
      customerId,
      "google_ads_create_demand_gen_multi_asset_ad",
      `new Demand Gen ad in ad group ${input.ad_group_id}`,
      (input.final_urls ?? []).map((value: string) => ({ field: "final_urls", kind: "final_url" as const, value })),
      guardOpts
    );

    const mutateResp: any = await withResilience(
      () =>
        customer.mutateResources([
          {
            entity: "ad_group_ad",
            operation: "create",
            resource: payload as any,
          } as any,
        ]),
      "createDemandGenMultiAssetAd"
    );

    const adGroupAdResult = (mutateResp.mutate_operation_responses || [])
      .map((r: any) => r.ad_group_ad_result)
      .filter(Boolean)[0];
    const resourceName: string | undefined = adGroupAdResult?.resource_name;

    let assetAutomationOptOut: string | null = null;
    if (resourceName) {
      await this.autoLabelCreated(customerId, [resourceName], "ad");
      // Extra caller-supplied labels (on top of the auto Claude-MM-DD-YY label)
      for (const lbl of input.labels ?? []) {
        try {
          const labelRN = await this.ensureLabelExists(customerId, lbl);
          await this.labelAdGroupAds(customerId, [resourceName], labelRN);
        } catch (e: any) {
          console.error(`[WARN] extra label '${lbl}' failed: ${e.message}`);
        }
      }

      // Write the client's declared auto-video / adaptive-layouts policy
      // (<client folder>/google_ads/config/platform_policy.yaml; default-off
      // when the client has none). Google defaults both to OPTED_IN on a new
      // DG ad. Best-effort: warn but don't fail the create if the write errors.
      try {
        const statuses = new Set(Object.values(policy.desired));
        if (statuses.size === 0) {
          assetAutomationOptOut = "unmanaged";
        } else {
          await this.writeAdAssetAutomation(customerId, [resourceName], policy.desired);
          assetAutomationOptOut = statuses.size === 1 ? [...statuses][0] : "mixed";
        }
      } catch (e: any) {
        assetAutomationOptOut = `failed: ${e.message}`;
        console.error(`[WARN] auto-asset-automation opt-out failed for ${resourceName}: ${e.message}`);
      }
    }

    // Read the created ad back and fail loudly if any requested asset is not
    // on it (dgAdReadBack.ts). A mutate success proves the write layer only.
    if (!resourceName) {
      throw new Error("Demand Gen ad create returned no resource name, so the ad could not be verified. Check the ad group in Google Ads.");
    }
    const readBack = await verifyCreatedDgAd(
      (gaql) => withResilience(() => customer.query(gaql), "createDemandGenMultiAssetAd.readBack"),
      resourceName,
      "demand_gen_multi_asset_ad",
      {
        marketing_images: input.marketing_image_asset_ids,
        square_marketing_images: input.square_marketing_image_asset_ids,
        portrait_marketing_images: input.portrait_marketing_image_asset_ids,
        logo_images: input.logo_image_asset_ids,
      }
    );

    return {
      resource_name: resourceName,
      ad_id: resourceName ? resourceName.split("~").pop() : undefined,
      asset_automation_opt_out: assetAutomationOptOut,
      asset_automation_policy: policy,
      read_back: readBack,
      write_guards: guard.report,
      ...(await guard.logOverride()),
    };
  }

  // Create a Demand Gen video responsive ad (PAUSED): the Demand Gen ad type
  // that carries YouTube videos. DemandGenMultiAssetAdInfo has no video field,
  // so videos go here. Same guards as the multi-asset create (ad group must be
  // Demand Gen, person-photo logo names refused, URL write guard), and the
  // created ad is read back: a requested asset missing from it fails the call.
  // validate_only sends the create with validate_only set and nothing else.
  async createDemandGenVideoResponsiveAd(
    customerId: string,
    input: DemandGenVideoAdInput & {
      ad_group_id: string;
      labels?: string[];
      allow_person_photo_logos?: boolean;
      validate_only?: boolean;
    },
    guardOpts: WriteGuardOpts = {}
  ) {
    const validation = validateDemandGenVideoAd(input);
    if (!validation.valid) {
      throw new Error("Demand Gen video ad validation failed:\n" + validation.errors.join("\n") + "\nNothing was created.");
    }

    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");

    const agRows = await withResilience(
      () =>
        customer.query(
          `SELECT ad_group.id, ad_group.type, campaign.advertising_channel_type FROM ad_group WHERE ad_group.id = ${sanitizeNumericId(
            input.ad_group_id
          )}`
        ),
      "createDemandGenVideoResponsiveAd.adGroupLookup"
    );
    if (!agRows || agRows.length === 0) {
      throw new Error(`Ad group ${input.ad_group_id} not found`);
    }
    if (!isDemandGenAdGroup(agRows[0])) {
      const agType = (agRows[0] as any)?.ad_group?.type;
      const cType = (agRows[0] as any)?.campaign?.advertising_channel_type;
      throw new Error(
        `Ad group ${input.ad_group_id} is not a Demand Gen ad group (ad_group.type='${agType}', campaign.advertising_channel_type='${cType}'). It must belong to a DEMAND_GEN campaign.`
      );
    }

    const logoIds = input.logo_image_asset_ids ?? [];
    if (logoIds.length && !input.allow_person_photo_logos) {
      let logoRows: any[];
      try {
        logoRows = await withResilience(
          () => customer.query(logoAssetNamesQuery(logoIds)),
          "createDemandGenVideoResponsiveAd.logoAssetNames"
        );
      } catch (e: any) {
        throw new Error(
          `Demand Gen video ad not created: could not read the logo assets' names (${e.message}), so the person-photo logo check could not run. Retry, or pass allow_person_photo_logos=true to create without the check.`
        );
      }
      const refusal = logoNameRefusal(logoIds, logoRows ?? []);
      if (refusal) throw new Error(refusal);
    }

    const payload = buildDemandGenVideoAdPayload({ customer_id_clean: cleanId, ad_group_id: input.ad_group_id, input });

    const guard = await this.urlWriteGuard(
      customerId,
      "google_ads_create_demand_gen_video_responsive_ad",
      `new Demand Gen video ad in ad group ${input.ad_group_id}`,
      (input.final_urls ?? []).map((value: string) => ({ field: "final_urls", kind: "final_url" as const, value })),
      guardOpts
    );

    const ops = [{ entity: "ad_group_ad", operation: "create", resource: payload as any } as any];
    if (input.validate_only) {
      await withResilience(
        () => customer.mutateResources(ops, { validate_only: true, partial_failure: false } as any),
        "createDemandGenVideoResponsiveAd.validateOnly"
      );
      return { validate_only: true, passed: true, payload, write_guards: guard.report };
    }

    const mutateResp: any = await withResilience(
      () => customer.mutateResources(ops),
      "createDemandGenVideoResponsiveAd"
    );
    const resourceName: string | undefined = (mutateResp.mutate_operation_responses || [])
      .map((r: any) => r.ad_group_ad_result)
      .filter(Boolean)[0]?.resource_name;
    if (!resourceName) {
      throw new Error("Demand Gen video ad create returned no resource name, so the ad could not be verified. Check the ad group in Google Ads.");
    }

    await this.autoLabelCreated(customerId, [resourceName], "ad");
    for (const lbl of input.labels ?? []) {
      try {
        const labelRN = await this.ensureLabelExists(customerId, lbl);
        await this.labelAdGroupAds(customerId, [resourceName], labelRN);
      } catch (e: any) {
        console.error(`[WARN] extra label '${lbl}' failed: ${e.message}`);
      }
    }

    const readBack = await verifyCreatedDgAd(
      (gaql) => withResilience(() => customer.query(gaql), "createDemandGenVideoResponsiveAd.readBack"),
      resourceName,
      "demand_gen_video_responsive_ad",
      {
        videos: input.video_asset_ids,
        logo_images: input.logo_image_asset_ids,
        companion_banners: input.companion_banner_asset_ids,
        call_to_actions: input.call_to_action_asset_ids,
      }
    );

    return {
      resource_name: resourceName,
      ad_id: resourceName.split("~").pop(),
      read_back: readBack,
      write_guards: guard.report,
      ...(await guard.logOverride()),
    };
  }

  /**
   * Edit Demand Gen multi-asset ad copy (headlines, descriptions) IN PLACE via
   * AdService: customer.ads.update([{resource_name: customers/X/ads/Y,
   * demand_gen_multi_asset_ad: {...}}]). Same ad id, status and ad-level
   * history kept, which is the edit the Google Ads UI makes. google-ads-api
   * builds the update mask from the payload's keys, so only the fields passed
   * are written; each list passed replaces that field's whole list.
   *
   * Never route this through AdGroupAdService (mutateResources entity
   * "ad_group_ad" with a nested `ad`): that service answers IMMUTABLE_FIELD
   * for any nested ad field, which is where an earlier "multi-asset creative
   * is immutable, rebuild the ad" note came from. A rebuild gets a new ad id,
   * resets history and pauses Google's auto-generated video siblings.
   *
   * An Ad can be linked into several ad groups; AdService edits the shared Ad,
   * so every link changes. All links are returned and labelled.
   *
   * Refused rather than dropped: long_headlines (DemandGenMultiAssetAdInfo has
   * no such field; the client library would drop it silently) and pinned
   * headlines (Demand Gen does not pin).
   *
   * Images are APPEND-only (add_*_image_asset_ids): the API replaces a whole
   * image list, so the live list is read and sent back with the new assets
   * after it. A caller can't drop an image (e.g. the branded variant) by
   * forgetting it. Assets already on the ad are skipped and reported. Accepted
   * by validate_only through AdService on a live DG ad, 2026-12-15. Slot
   * aspect ratios and image counts are left to Google's own check.
   */
  async updateDemandGenMultiAssetAd(customerId: string, input: UpdateDemandGenMultiAssetAdInput) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");

    if (input.long_headlines?.length) {
      throw new Error(
        "long_headlines cannot be set on a Demand Gen multi-asset ad: the API has no such field on DemandGenMultiAssetAdInfo (long headlines belong to Demand Gen video ads). Nothing was changed."
      );
    }
    if ((input.headlines ?? []).some((h) => typeof h === "object" && h.pinned_position !== undefined)) {
      throw new Error("Demand Gen headlines cannot be pinned; pass headline text only. Nothing was changed.");
    }
    const IMAGE_SLOTS = [
      ["marketing_images", input.add_marketing_image_asset_ids],
      ["square_marketing_images", input.add_square_marketing_image_asset_ids],
      ["portrait_marketing_images", input.add_portrait_marketing_image_asset_ids],
      ["logo_images", input.add_logo_image_asset_ids],
    ] as const;
    const imageAdds: Record<string, string[]> = {};
    for (const [slot, ids] of IMAGE_SLOTS) {
      if (!ids?.length) continue;
      imageAdds[slot] = ids.map((id) => {
        const s = String(id ?? "").trim();
        const m = s.match(/^customers\/\d+\/assets\/(\d+)$/) ?? s.match(/^(\d+)$/);
        if (!m) throw new Error(`Unrecognised image asset id for ${slot}: "${s}". Nothing was changed.`);
        return `customers/${cleanId}/assets/${m[1]}`;
      });
    }
    const hasImageAdds = Object.keys(imageAdds).length > 0;
    if (!input.headlines && !input.descriptions && !hasImageAdds) {
      throw new Error("Must provide headlines and/or descriptions, or images to add (add_*_image_asset_ids), to update.");
    }

    // Ad id from a numeric id, customers/X/adGroupAds/AG~AD, or customers/X/ads/AD.
    const raw = String(input.ad_resource_name ?? "");
    const fromName = raw.match(/\/adGroupAds\/\d+~(\d+)$/) ?? raw.match(/\/ads\/(\d+)$/);
    if (raw.startsWith("customers/") && !fromName) {
      throw new Error(`Unrecognised ad resource name: ${raw}`);
    }
    const adId = sanitizeNumericId(fromName ? fromName[1] : raw);

    const rows = await withResilience(
      () =>
        customer.query(`
          SELECT ad_group_ad.resource_name,
                 ad_group_ad.status,
                 ad_group_ad.ad.id,
                 ad_group_ad.ad.type,
                 ad_group_ad.ad.demand_gen_multi_asset_ad.headlines,
                 ad_group_ad.ad.demand_gen_multi_asset_ad.descriptions,
                 ad_group_ad.ad.demand_gen_multi_asset_ad.marketing_images,
                 ad_group_ad.ad.demand_gen_multi_asset_ad.square_marketing_images,
                 ad_group_ad.ad.demand_gen_multi_asset_ad.portrait_marketing_images,
                 ad_group_ad.ad.demand_gen_multi_asset_ad.logo_images,
                 ad_group.id,
                 ad_group.name,
                 campaign.name
          FROM ad_group_ad
          WHERE ad_group_ad.ad.id = ${adId}
            AND ad_group_ad.status != 'REMOVED'
        `),
      "updateDemandGenMultiAssetAd.query"
    );
    if (!rows || rows.length === 0) {
      throw new Error(`Ad ${adId} not found (or removed).`);
    }

    const first: any = rows[0];
    const adType = first.ad_group_ad?.ad?.type;
    if (adType !== 40 && adType !== "DEMAND_GEN_MULTI_ASSET_AD") {
      throw new Error(
        `Ad ${adId} is type ${adType}, not DEMAND_GEN_MULTI_ASSET_AD. This tool only edits Demand Gen multi-asset copy.`
      );
    }

    const dg = first.ad_group_ad?.ad?.demand_gen_multi_asset_ad ?? {};
    const texts = (xs: any[] | undefined) => (xs ?? []).map((x: any) => x?.text ?? "");
    const currentHeadlines = texts(dg.headlines);
    const currentDescriptions = texts(dg.descriptions);
    const newHeadlines = input.headlines?.map((h) => (typeof h === "string" ? h : h.text));
    const newDescriptions = input.descriptions;

    if (input.expected_old) {
      assertExpectedOld("google_ads_update_demand_gen_multi_asset_ad", `ad ${adId}`, [
        { field: "headlines", expected: input.expected_old.headlines, current: currentHeadlines, kind: "set" },
        { field: "descriptions", expected: input.expected_old.descriptions, current: currentDescriptions, kind: "set" },
      ]);
    }

    // Validate the resulting full copy: the changed field(s) plus the live
    // value of whatever is untouched, so a headlines-only edit is checked
    // against the ad's real descriptions. Final URL, business name and CTA are
    // not edited here, so placeholders stand in for them (images too: they
    // are not edited here and the live ad already has its required image).
    const validation = validateDemandGenAd({
      final_urls: ["https://example.com"],
      business_name: "placeholder",
      call_to_action: "LEARN_MORE",
      marketing_image_asset_ids: ["0"],
      headlines: newHeadlines ?? currentHeadlines,
      descriptions: newDescriptions ?? currentDescriptions,
    } as any);
    if (!validation.valid) {
      throw new Error("Demand Gen ad validation failed:\n" + validation.errors.join("\n"));
    }

    const adUpdate: any = { resource_name: buildAdResourceName(cleanId, adId), demand_gen_multi_asset_ad: {} };
    if (newHeadlines) adUpdate.demand_gen_multi_asset_ad.headlines = newHeadlines.map((text) => ({ text }));
    if (newDescriptions) adUpdate.demand_gen_multi_asset_ad.descriptions = newDescriptions.map((text) => ({ text }));

    // Append images: live list first (order kept), then assets not already there.
    const imagesAdded: Record<string, string[]> = {};
    const imagesAlreadyPresent: Record<string, string[]> = {};
    for (const [slot, adds] of Object.entries(imageAdds)) {
      const live: string[] = (dg[slot] ?? []).map((x: any) => x?.asset).filter(Boolean);
      const fresh = [...new Set(adds)].filter((a) => !live.includes(a));
      const present = adds.filter((a) => live.includes(a));
      if (present.length) imagesAlreadyPresent[slot] = present;
      if (fresh.length) {
        imagesAdded[slot] = fresh;
        adUpdate.demand_gen_multi_asset_ad[slot] = [...live, ...fresh].map((asset) => ({ asset }));
      }
    }
    if (!newHeadlines && !newDescriptions && Object.keys(imagesAdded).length === 0) {
      throw new Error(
        `Every image passed is already on the ad ${adId}; nothing to change. Already present: ${JSON.stringify(imagesAlreadyPresent)}`
      );
    }

    const links = (rows as any[]).map((r) => ({
      resource_name: r.ad_group_ad?.resource_name as string,
      ad_group_id: String(r.ad_group?.id ?? ""),
      ad_group_name: r.ad_group?.name ?? "",
      campaign: r.campaign?.name ?? "",
      status: r.ad_group_ad?.status,
    }));
    const linkNames = links.map((l) => l.resource_name).filter(Boolean);
    const updatedFields = [
      newHeadlines && "headlines",
      newDescriptions && "descriptions",
      ...Object.keys(imagesAdded),
    ].filter(Boolean) as string[];
    const mechanism = "in-place update via AdService (customer.ads.update): same ad ID, history kept";

    const resp: any = await withResilience(
      () =>
        customer.ads.update([adUpdate], {
          validate_only: !!input.validate_only,
          partial_failure: false,
        } as any),
      "updateDemandGenMultiAssetAd.mutate"
    );

    const common = {
      customer_id: cleanId,
      ad_id: adId,
      ad_resource_name: adUpdate.resource_name,
      resource_name: linkNames[0],
      mechanism,
      affected_ad_group_ad_links: links,
      shared_across_multiple_ad_groups: links.length > 1,
      updated_fields: updatedFields,
      ...(hasImageAdds ? { images_added: imagesAdded, images_already_present: imagesAlreadyPresent } : {}),
    };

    if (input.validate_only) {
      return { ...common, validate_only: true, passed: true };
    }

    const success = !!resp?.results?.[0]?.resource_name;
    if (success) {
      await this.autoLabelCreated(customerId, linkNames, "ad");
      for (const lbl of input.labels ?? []) {
        try {
          const labelRN = await this.ensureLabelExists(customerId, lbl);
          await this.labelAdGroupAds(customerId, linkNames, labelRN);
        } catch (e: any) {
          console.error(`[WARN] extra label '${lbl}' failed: ${e.message}`);
        }
      }
    }

    return { ...common, success };
  }

  /**
   * Add/replace YouTube videos on an existing video responsive ad (VIDEO
   * channel). Campaign-level VIDEO mutates are MUTATE_NOT_ALLOWED, but the
   * ad-level `video_responsive_ad.videos` update via the `ads` resource is
   * legal and edits in place (same ad ID) — verified live 2026-07-18.
   */
  async updateVideoAdVideos(
    customerId: string,
    input: {
      ad_id: string;
      videos: string[];
      mode?: "append" | "replace";
      skip_visibility_check?: boolean;
      expected_old?: string[];
    }
  ) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");
    const mode = input.mode ?? "append";

    const parsed = validateYoutubeVideoInputs(input.videos);
    if (!parsed.valid) {
      throw new Error("Video input validation failed:\n" + parsed.errors.join("\n"));
    }

    // Accept numeric ad ID or customers/X/ads/Y
    let adId = input.ad_id.trim();
    const rnMatch = adId.match(/^customers\/\d+\/ads\/(\d+)$/);
    if (rnMatch) adId = rnMatch[1];
    if (!/^\d+$/.test(adId)) {
      throw new Error(
        `ad_id must be a numeric ad ID or customers/X/ads/Y resource name, got "${input.ad_id}"`
      );
    }

    // Current state — also yields the adGroupAds resource name for labeling
    const adRows = await withResilience(
      () =>
        customer.query(
          `SELECT ad_group_ad.resource_name, ad_group_ad.ad.type, ad_group_ad.ad.name,
                  ad_group_ad.ad.video_responsive_ad.videos
           FROM ad_group_ad
           WHERE ad_group_ad.ad.id = ${sanitizeNumericId(adId)}
             AND ad_group_ad.status != 'REMOVED'`
        ),
      "updateVideoAdVideos.fetchAd"
    );
    if (!adRows || adRows.length === 0) {
      throw new Error(`Ad ${adId} not found (or removed)`);
    }
    const adRow: any = adRows[0];
    const adType = adRow?.ad_group_ad?.ad?.type;
    if (adType !== enums.AdType.VIDEO_RESPONSIVE_AD && adType !== "VIDEO_RESPONSIVE_AD") {
      throw new Error(
        `Ad ${adId} is not a VIDEO_RESPONSIVE_AD (type=${adType}). This tool only manages videos on video responsive ads.`
      );
    }
    const adGroupAdRN: string = adRow.ad_group_ad.resource_name;
    const currentVideos: string[] = (
      adRow.ad_group_ad.ad.video_responsive_ad?.videos ?? []
    ).map((v: any) => v.asset);

    if (input.expected_old !== undefined) {
      assertExpectedOld("google_ads_update_video_ad_videos", `video ad ${adId} ("${adRow.ad_group_ad.ad?.name ?? ""}")`, [
        { field: "video_asset_ids", expected: input.expected_old.map(idOf), current: currentVideos.map(idOf), kind: "set" },
      ]);
    }

    // Preflight: private videos are rejected by Google Ads (and silently stop
    // serving if flipped private later). oEmbed 200 = Public/Unlisted.
    const visibility: Record<string, VisibilityResult> = {};
    if (!input.skip_visibility_check) {
      for (const videoId of parsed.ids) {
        const check = await checkYoutubeVisibility(videoId);
        visibility[videoId] = check;
        if (check.visible === false) {
          throw new Error(check.reason ?? `Video ${videoId} is not visible`);
        }
      }
    }

    // Find-or-create YouTube video assets
    const idList = parsed.ids.map((id) => `'${id}'`).join(", ");
    const assetRows = await withResilience(
      () =>
        customer.query(
          `SELECT asset.resource_name, asset.youtube_video_asset.youtube_video_id
           FROM asset
           WHERE asset.youtube_video_asset.youtube_video_id IN (${idList})`
        ),
      "updateVideoAdVideos.findAssets"
    );
    const assetByVideoId = new Map<string, string>();
    for (const row of assetRows as any[]) {
      const vid = row?.asset?.youtube_video_asset?.youtube_video_id;
      if (vid && !assetByVideoId.has(vid)) assetByVideoId.set(vid, row.asset.resource_name);
    }
    const toCreate = parsed.ids.filter((id) => !assetByVideoId.has(id));
    const createdAssets: string[] = [];
    if (toCreate.length > 0) {
      const createResp = await withResilience(
        () =>
          customer.assets.create(
            toCreate.map((videoId) => {
              const title = visibility[videoId]?.title ?? `YouTube video ${videoId}`;
              return {
                name: title,
                type: enums.AssetType.YOUTUBE_VIDEO,
                youtube_video_asset: {
                  youtube_video_id: videoId,
                  youtube_video_title: title,
                },
              } as any;
            })
          ),
        "updateVideoAdVideos.createAssets"
      );
      const createResults = ((createResp as any).results || []) as Array<{ resource_name: string }>;
      createResults.forEach((r, i) => {
        assetByVideoId.set(toCreate[i], r.resource_name);
        createdAssets.push(r.resource_name);
      });
    }
    const requestedRNs = parsed.ids.map((id) => assetByVideoId.get(id)!).filter(Boolean);

    const plan = planVideoUpdate(currentVideos, requestedRNs, mode);
    if (plan.videos.length === 0) {
      throw new Error("Refusing to leave the ad with zero videos (mode=replace with empty target).");
    }
    if (plan.unchanged) {
      return {
        success: true,
        unchanged: true,
        ad_id: adId,
        ad_resource_name: `customers/${cleanId}/ads/${adId}`,
        mode,
        videos_before: currentVideos.length,
        videos_after: plan.videos.length,
        added_assets: [] as string[],
        skipped_existing: plan.skipped_existing,
        created_assets: createdAssets,
        video_titles: Object.fromEntries(
          Object.entries(visibility).map(([id, v]) => [id, v.title ?? null])
        ),
        message: "All requested videos are already on the ad — no mutate sent.",
      };
    }

    const resource = buildVideoAdUpdateResource(cleanId, adId, plan.videos);
    await withResilience(
      () =>
        customer.mutateResources([
          {
            entity: "ad",
            operation: "update",
            resource: resource as any,
          } as any,
        ]),
      "updateVideoAdVideos"
    );

    await this.autoLabelCreated(customerId, [adGroupAdRN], "ad");

    return {
      success: true,
      unchanged: false,
      ad_id: adId,
      ad_resource_name: `customers/${cleanId}/ads/${adId}`,
      mode,
      videos_before: currentVideos.length,
      videos_after: plan.videos.length,
      added_assets: plan.added,
      skipped_existing: plan.skipped_existing,
      created_assets: createdAssets,
      video_titles: Object.fromEntries(
        Object.entries(visibility).map(([id, v]) => [id, v.title ?? null])
      ),
    };
  }

  // Create keywords (paused by default, auto-labeled for discoverability).
  // Positive-keyword guardrail (positiveKeywordGuard.ts): before the write,
  // read the negatives already in place for the ad group and report any
  // keyword they would block in keyword_guard. Warn-only: never blocks.
  async createKeywords(customerId: string, keywords: {
    ad_group_id: string;
    keywords: Array<{ text: string; match_type: "BROAD" | "PHRASE" | "EXACT" }>;
    label?: string;
  }): Promise<any> {
    const agId = requireNumericId(keywords.ad_group_id, "ad_group_id");
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");

    const inPlace = await this.readNegativesInPlace(customer, { adGroupId: agId }, "createKeywords");
    const keyword_guard: PositiveKeywordGuardVerdict = evaluatePositiveKeywordGuard({
      keywords: keywords.keywords,
      existing: inPlace.existing,
      target: { ad_group_id: agId, campaign_id: inPlace.campaignId },
    });
    keyword_guard.warnings.push(...inPlace.readWarnings);

    const keywordCriteria = keywords.keywords.map(kw => ({
      ad_group: `customers/${cleanId}/adGroups/${keywords.ad_group_id}`,
      status: enums.AdGroupCriterionStatus.PAUSED, // Always create paused
      keyword: {
        text: kw.text,
        match_type: enums.KeywordMatchType[kw.match_type],
      },
    }));

    const result = await withResilience(() => customer.adGroupCriteria.create(keywordCriteria), "createKeywords");

    const criterionRNs = ((result as any).results || []).map((r: any) => r.resource_name).filter(Boolean);

    // GLOBAL rule: always apply today's Claude-MM-DD-YY audit label
    await this.autoLabelCreated(customerId, criterionRNs, "keyword");

    // Optional user-supplied workflow label (e.g. claude:pending for discoverability)
    const workflowLabel = keywords.label || `${this.config.defaults.label_prefix}pending`;
    try {
      const labelRN = await this.ensureLabelExists(customerId, workflowLabel);
      await this.labelAdGroupCriteria(customerId, criterionRNs, labelRN);
    } catch (e: any) {
      console.error(`[WARN] Failed to apply workflow label '${workflowLabel}' to keywords: ${e.message}`);
    }

    return { ...result, keyword_guard };
  }

  // Pause keywords (ad group criteria)
  // Pause keywords (auto-labels with today's claude-MM-DD-YY + any custom labels).
  // Labelling is best-effort, same as enableKeywords: a label failure never
  // reports a pause that landed as failed.
  async pauseKeywords(customerId: string, criterionResourceNames: string[], labels?: string[]) {
    const customer = this.getCustomer(customerId);

    const operations = criterionResourceNames.map(rn => ({
      resource_name: rn,
      status: enums.AdGroupCriterionStatus.PAUSED,
    }));

    const result = await withResilience(() => customer.adGroupCriteria.update(operations), "pauseKeywords");
    await this.autoLabelCreated(customerId, criterionResourceNames, "keyword");
    await this.applyCustomLabels(customerId, criterionResourceNames, "keyword", labels);
    return result;
  }

  // Enable keywords (auto-labels with today's Claude-MM-DD-YY + any custom labels).
  // Positive-keyword guardrail (positiveKeywordGuard.ts): enabling is when a
  // PAUSED keyword starts serving, so before the write read each keyword and
  // the negatives in place for its ad group, and report any keyword they block
  // in keyword_guard. Warn-only: never blocks the enable.
  async enableKeywords(customerId: string, criterionResourceNames: string[], labels?: string[]): Promise<any> {
    const customer = this.getCustomer(customerId);
    const keyword_guard = await this.enabledKeywordGuard(customer, criterionResourceNames);

    const operations = criterionResourceNames.map(rn => ({
      resource_name: rn,
      status: enums.AdGroupCriterionStatus.ENABLED,
    }));

    const result = await withResilience(() => customer.adGroupCriteria.update(operations), "enableKeywords");
    await this.autoLabelCreated(customerId, criterionResourceNames, "keyword");
    await this.applyCustomLabels(customerId, criterionResourceNames, "keyword", labels);
    return { ...result, keyword_guard };
  }

  /**
   * keyword_guard for an enable: one read for the keywords' text, match type,
   * ad group and campaign, then the negatives in place per campaign. Any
   * failure (a read, a malformed resource name, a keyword not found) is a
   * warning; this never throws.
   */
  private async enabledKeywordGuard(customer: any, criterionResourceNames: string[]): Promise<PositiveKeywordGuardVerdict> {
    const op = "enableKeywords";
    const warnings: string[] = [];
    const groups: PositiveKeywordGuardInput[] = [];
    try {
      const names = criterionResourceNames ?? [];
      const valid = [...new Set(names.filter((n) => parseKeywordCriterionResourceName(String(n)) !== null))];
      const malformed = names.filter((n) => parseKeywordCriterionResourceName(String(n)) === null).length;
      if (malformed > 0) {
        warnings.push(`Keyword guard: ${malformed} resource name(s) are not keyword criterion resource names (customers/<id>/adGroupCriteria/<ad group id>~<criterion id>); not checked against negatives.`);
      }
      if (valid.length > 0) {
        let rows: any[] = [];
        let readFailed = false;
        try {
          rows = (await withResilience(
            () => customer.query(`
              SELECT ad_group_criterion.resource_name, ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type,
                ad_group.id, ad_group.name, campaign.id
              FROM ad_group_criterion
              WHERE ad_group_criterion.resource_name IN (${valid.map((n) => `'${n}'`).join(", ")})
                AND ad_group_criterion.type = 'KEYWORD'
                AND ad_group_criterion.negative = FALSE`),
            `${op}.readEnabledKeywords`
          )) as any[];
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          warnings.push(`Keyword guard could not read the keywords being enabled (${msg}); no negative-conflict check ran.`);
          readFailed = true;
        }
        const found = new Set(rows.map((r) => String(r.ad_group_criterion?.resource_name ?? "")));
        const missing = valid.filter((n) => !found.has(n)).length;
        if (missing > 0 && !readFailed) {
          warnings.push(`Keyword guard: ${missing} keyword(s) were not found as positive keywords; not checked against negatives.`);
        }
        // Keywords by campaign, then by ad group.
        const byCampaign = new Map<string, Map<string, { name: string; keywords: PositiveKeywordGuardInput["keywords"] }>>();
        for (const r of rows) {
          const campaignId = requireNumericId(String(r.campaign?.id ?? ""), "campaign.id");
          const adGroupId = requireNumericId(String(r.ad_group?.id ?? ""), "ad_group.id");
          const adGroups = byCampaign.get(campaignId) ?? new Map();
          byCampaign.set(campaignId, adGroups);
          const group = adGroups.get(adGroupId) ?? { name: String(r.ad_group?.name ?? ""), keywords: [] };
          adGroups.set(adGroupId, group);
          group.keywords.push({
            text: String(r.ad_group_criterion?.keyword?.text ?? ""),
            match_type: enumLabel(enums.KeywordMatchType as any, r.ad_group_criterion?.keyword?.match_type),
            where: `ad group ${group.name} (id ${adGroupId})`,
          });
        }
        for (const [campaignId, adGroups] of byCampaign) {
          const inPlace = await this.readNegativesInPlace(customer, { campaignId }, op);
          for (const w of inPlace.readWarnings) if (!warnings.includes(w)) warnings.push(w);
          for (const [adGroupId, group] of adGroups) {
            groups.push({ keywords: group.keywords, existing: inPlace.existing, target: { ad_group_id: adGroupId, campaign_id: campaignId } });
          }
        }
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      warnings.push(`Keyword guard failed (${msg}); the enable went ahead unchecked.`);
    }
    const verdict = evaluatePositiveKeywordGuardAcross(groups);
    verdict.warnings.push(...warnings);
    return verdict;
  }

  // Create a new shared negative keyword list at account level
  async createSharedSet(customerId: string, name: string) {
    const customer = this.getCustomer(customerId);

    const sharedSet: resources.ISharedSet = {
      name,
      type: enums.SharedSetType.NEGATIVE_KEYWORDS,
      status: enums.SharedSetStatus.ENABLED,
    };

    const result = await withResilience(() => customer.sharedSets.create([sharedSet]), "createSharedSet");

    // Shared sets cannot carry a label; the dispatch says so in its result.
    return result;
  }

  // Link a shared set to campaigns
  async linkSharedSetToCampaigns(customerId: string, sharedSetId: string, campaignIds: string[]) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");

    const campaignSharedSets = campaignIds.map(cid => ({
      campaign: `customers/${cleanId}/campaigns/${cid}`,
      shared_set: `customers/${cleanId}/sharedSets/${sharedSetId}`,
    }));

    const result = await withResilience(() => customer.campaignSharedSets.create(campaignSharedSets), "linkSharedSetToCampaigns");
    return result;
  }

  // ------------------------------------------------------------------
  // Negative-keyword guardrails (negativeKeywordGuard.ts): before a negative
  // is added, read the positive keywords it could block. Always on: no policy
  // file needed. A conflict refuses unless confirm_override + reason.
  // ------------------------------------------------------------------

  /** ENABLED and PAUSED positive keywords matching `scope` (a GAQL condition on campaign.id / ad_group.id). */
  private async readPositiveKeywords(customer: any, scope: string, op: string): Promise<PositiveKeyword[]> {
    const rows = await withResilience(
      () => customer.query(`
        SELECT campaign.id, campaign.name, ad_group.id, ad_group.name,
          ad_group_criterion.criterion_id, ad_group_criterion.keyword.text,
          ad_group_criterion.keyword.match_type, ad_group_criterion.status
        FROM ad_group_criterion
        WHERE ${scope}
          AND ad_group_criterion.type = 'KEYWORD'
          AND ad_group_criterion.negative = FALSE
          AND ad_group_criterion.status IN ('ENABLED', 'PAUSED')
          AND ad_group.status != 'REMOVED'
          AND campaign.status != 'REMOVED'`),
      op
    );
    return (rows as any[]).map((r) => ({
      text: String(r.ad_group_criterion?.keyword?.text ?? ""),
      match_type: enumLabel(enums.KeywordMatchType as any, r.ad_group_criterion?.keyword?.match_type),
      status: enumLabel(enums.AdGroupCriterionStatus as any, r.ad_group_criterion?.status),
      criterion_id: String(r.ad_group_criterion?.criterion_id ?? ""),
      ad_group_id: String(r.ad_group?.id ?? ""),
      ad_group_name: String(r.ad_group?.name ?? ""),
      campaign_id: String(r.campaign?.id ?? ""),
      campaign_name: String(r.campaign?.name ?? ""),
    }));
  }

  /** Campaigns a shared set is attached to (attachment ENABLED, campaign not REMOVED). */
  private async readSharedSetCampaigns(customer: any, sharedSetId: string): Promise<AttachedCampaign[]> {
    const rows = await withResilience(
      () => customer.query(`
        SELECT campaign.id, campaign.name, campaign.status
        FROM campaign_shared_set
        WHERE shared_set.id = ${sharedSetId}
          AND campaign_shared_set.status = 'ENABLED'
          AND campaign.status != 'REMOVED'`),
      "addSharedNegativeKeywords.readAttachedCampaigns"
    );
    return (rows as any[]).map((r) => ({
      campaign_id: String(r.campaign?.id ?? ""),
      campaign_name: String(r.campaign?.name ?? ""),
      campaign_status: enumLabel(enums.CampaignStatus as any, r.campaign?.status),
    }));
  }

  /** Ids of the negative keyword lists attached at the account level. */
  private async readAccountLevelListIds(customer: any, op: string): Promise<string[]> {
    const rows = await withResilience(
      () => customer.query(`
        SELECT customer_negative_criterion.negative_keyword_list.shared_set
        FROM customer_negative_criterion
        WHERE customer_negative_criterion.type = 'NEGATIVE_KEYWORD_LIST'`),
      op
    );
    const ids = (rows as any[])
      .map((r) => String(r.customer_negative_criterion?.negative_keyword_list?.shared_set ?? "").match(/sharedSets\/(\d+)$/)?.[1])
      .filter((id): id is string => !!id);
    return [...new Set(ids)];
  }

  /** Keyword criteria in the given shared lists, with each list's name. */
  private async readListNegatives(
    customer: any,
    setIds: string[],
    op: string
  ): Promise<Array<{ shared_set_id: string; shared_set_name: string } & NegativeInput>> {
    if (setIds.length === 0) return [];
    const rows = await withResilience(
      () => customer.query(`
        SELECT shared_set.id, shared_set.name, shared_criterion.keyword.text, shared_criterion.keyword.match_type
        FROM shared_criterion
        WHERE shared_set.id IN (${setIds.map((id) => requireNumericId(id, "shared_set.id")).join(", ")})
          AND shared_criterion.type = 'KEYWORD'
          AND shared_set.status = 'ENABLED'`),
      op
    );
    return (rows as any[]).map((r) => ({
      shared_set_id: String(r.shared_set?.id ?? ""),
      shared_set_name: String(r.shared_set?.name ?? ""),
      text: String(r.shared_criterion?.keyword?.text ?? ""),
      match_type: enumLabel(enums.KeywordMatchType as any, r.shared_criterion?.keyword?.match_type) as NegativeInput["match_type"],
    }));
  }

  /**
   * Negatives already in place for a campaign or ad-group add: account-level
   * lists, lists attached to the campaign, the campaign's negatives, and the
   * ad group's negatives (or, for a campaign add, every ad group's). A failed
   * read returns a warning instead: it never blocks the write.
   */
  private async readNegativesInPlace(
    customer: any,
    scope: { campaignId?: string; adGroupId?: string },
    op: string
  ): Promise<{ existing: ExistingNegative[]; readWarnings: string[]; campaignId?: string }> {
    let campaignId = scope.campaignId;
    try {
      if (!campaignId && scope.adGroupId) {
        const rows = await withResilience(
          () => customer.query(`SELECT campaign.id FROM ad_group WHERE ad_group.id = ${scope.adGroupId}`),
          `${op}.readAdGroupCampaign`
        );
        const id = (rows as any[])[0]?.campaign?.id;
        campaignId = id === undefined || id === null ? undefined : requireNumericId(String(id), "campaign.id");
      }
      const none = Promise.resolve([] as any[]);
      const [accountSetIds, campaignLists, campaignNegs, adGroupNegs] = await Promise.all([
        this.readAccountLevelListIds(customer, `${op}.readAccountLists`),
        campaignId
          ? (withResilience(
              () => customer.query(`
                SELECT shared_set.id, campaign.id
                FROM campaign_shared_set
                WHERE campaign.id = ${campaignId}
                  AND campaign_shared_set.status = 'ENABLED'
                  AND shared_set.type = 'NEGATIVE_KEYWORDS'`),
              `${op}.readCampaignLists`
            ) as Promise<any[]>)
          : none,
        campaignId
          ? (withResilience(
              () => customer.query(`
                SELECT campaign.id, campaign.name, campaign_criterion.keyword.text, campaign_criterion.keyword.match_type
                FROM campaign_criterion
                WHERE campaign.id = ${campaignId}
                  AND campaign_criterion.type = 'KEYWORD'
                  AND campaign_criterion.negative = TRUE
                  AND campaign_criterion.status != 'REMOVED'`),
              `${op}.readCampaignNegatives`
            ) as Promise<any[]>)
          : none,
        withResilience(
          () => customer.query(`
            SELECT campaign.id, ad_group.id, ad_group.name, ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type
            FROM ad_group_criterion
            WHERE ${scope.adGroupId ? `ad_group.id = ${scope.adGroupId}` : `campaign.id = ${campaignId}`}
              AND ad_group_criterion.type = 'KEYWORD'
              AND ad_group_criterion.negative = TRUE
              AND ad_group_criterion.status != 'REMOVED'
              AND ad_group.status != 'REMOVED'`),
          `${op}.readAdGroupNegatives`
        ) as Promise<any[]>,
      ]);
      const accountSet = new Set(accountSetIds);
      const campaignListIds = campaignLists.map((r) => String(r.shared_set?.id ?? "")).filter((id) => id && !accountSet.has(id));
      const listRows = await this.readListNegatives(customer, [...new Set([...accountSetIds, ...campaignListIds])], `${op}.readListNegatives`);
      const existing: ExistingNegative[] = [
        ...listRows.map((r): ExistingNegative => {
          const account = accountSet.has(r.shared_set_id);
          return {
            text: r.text,
            match_type: r.match_type,
            level: account ? "account" : "shared_list",
            source: `${account ? "account-level" : "shared"} negative list ${r.shared_set_name} (id ${r.shared_set_id})`,
            shared_set_id: r.shared_set_id,
            campaign_ids: account || !campaignId ? [] : [campaignId],
            ad_group_ids: [],
          };
        }),
        ...campaignNegs.map((r): ExistingNegative => ({
          text: String(r.campaign_criterion?.keyword?.text ?? ""),
          match_type: enumLabel(enums.KeywordMatchType as any, r.campaign_criterion?.keyword?.match_type) as NegativeInput["match_type"],
          level: "campaign",
          source: `campaign ${String(r.campaign?.name ?? "")} (id ${String(r.campaign?.id ?? campaignId)})`,
          campaign_ids: [String(r.campaign?.id ?? campaignId)],
          ad_group_ids: [],
        })),
        ...adGroupNegs.map((r): ExistingNegative => ({
          text: String(r.ad_group_criterion?.keyword?.text ?? ""),
          match_type: enumLabel(enums.KeywordMatchType as any, r.ad_group_criterion?.keyword?.match_type) as NegativeInput["match_type"],
          level: "ad_group",
          source: `ad group ${String(r.ad_group?.name ?? "")} (id ${String(r.ad_group?.id ?? "")})`,
          campaign_ids: [],
          ad_group_ids: [String(r.ad_group?.id ?? "")],
        })),
      ];
      return { existing, readWarnings: [], campaignId };
    } catch (e) {
      return { existing: [], readWarnings: [couldNotReadNegativesInPlace(e)], campaignId };
    }
  }

  /** The negative_guard block a negatives tool returns, plus the override-log step to run after the write. */
  private negativeGuardOutcome(
    tool: string,
    entity: string,
    negatives: NegativeInput[],
    positives: PositiveKeyword[],
    guard: WriteGuardOpts,
    inPlace: { existing: ExistingNegative[]; target: NegativeTarget; readWarnings: string[] }
  ): { negative_guard: NegativeGuardVerdict; logOverride: () => Promise<{ override_log?: unknown }> } {
    const verdict = evaluateNegativeGuard({
      tool,
      entity,
      negatives,
      positives,
      existing: inPlace.existing,
      target: inPlace.target,
      confirmOverride: guard.confirm_override,
      reason: guard.reason,
    });
    verdict.warnings.push(...inPlace.readWarnings);
    const logOverride = async (): Promise<{ override_log?: unknown }> =>
      verdict.override
        ? {
            override_log: await recordOverride(
              {
                tool,
                entity,
                old: `${verdict.conflicts.length} positive keyword(s) the negatives block`,
                new: verdict.findings.join(" | "),
                reason: guard.reason ?? null,
                kind: "write_guard",
              },
              guard.overrideLog
            ),
          }
        : {};
    return { negative_guard: verdict, logOverride };
  }

  // Add keywords to a shared negative keyword list
  async addSharedNegativeKeywords(
    customerId: string,
    sharedSetId: string,
    keywords: Array<{ text: string; match_type: "BROAD" | "PHRASE" | "EXACT" }>,
    guard: WriteGuardOpts = {}
  ) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");
    const setId = requireNumericId(sharedSetId, "shared_set_id");

    // A list attached at the account level applies to every campaign, not
    // only the ones campaign_shared_set names. If that read fails, fall back
    // to the campaign attachments and say so.
    const readWarnings: string[] = [];
    let accountSetIds: string[] = [];
    try {
      accountSetIds = await this.readAccountLevelListIds(customer, "addSharedNegativeKeywords.readAccountLists");
    } catch (e) {
      readWarnings.push(couldNotReadNegativesInPlace(e) + " Whether this list is attached at the account level is unknown.");
    }
    const accountLevel = accountSetIds.includes(setId);
    const attached = await this.readSharedSetCampaigns(customer, setId);
    const attachedIds = attached.map((c) => requireNumericId(c.campaign_id, "campaign.id"));
    const blast_radius: BlastRadius = sharedSetBlastRadius(attached, { accountLevel });
    const positives = accountLevel
      ? await this.readPositiveKeywords(customer, "campaign.status != 'REMOVED'", "addSharedNegativeKeywords.readKeywords")
      : attached.length
        ? await this.readPositiveKeywords(customer, `campaign.id IN (${attachedIds.join(", ")})`, "addSharedNegativeKeywords.readKeywords")
        : [];
    let existing: ExistingNegative[] = [];
    try {
      const listRows = await this.readListNegatives(
        customer,
        [...new Set([setId, ...accountSetIds])],
        "addSharedNegativeKeywords.readListNegatives"
      );
      existing = listRows.map((r): ExistingNegative => {
        const account = accountSetIds.includes(r.shared_set_id);
        return {
          text: r.text,
          match_type: r.match_type,
          level: account ? "account" : "shared_list",
          source: `${account ? "account-level" : "shared"} negative list ${r.shared_set_name} (id ${r.shared_set_id})`,
          shared_set_id: r.shared_set_id,
          campaign_ids: account ? [] : attachedIds,
          ad_group_ids: [],
        };
      });
    } catch (e) {
      readWarnings.push(couldNotReadNegativesInPlace(e));
    }
    const { negative_guard, logOverride } = this.negativeGuardOutcome(
      "google_ads_add_shared_negatives",
      accountLevel
        ? `shared negative list (id ${setId}) attached at the account level`
        : `shared negative list (id ${setId}) attached to ${attached.length} campaign(s)`,
      keywords,
      positives,
      guard,
      { existing, target: { campaign_ids: attachedIds, shared_set_id: setId, account_level: accountLevel }, readWarnings }
    );

    const sharedCriteria: resources.ISharedCriterion[] = keywords.map(kw => ({
      shared_set: `customers/${cleanId}/sharedSets/${sharedSetId}`,
      keyword: {
        text: kw.text,
        match_type: enums.KeywordMatchType[kw.match_type],
      },
    }));

    const result = await withResilience(() => customer.sharedCriteria.create(sharedCriteria), "addSharedNegativeKeywords");
    return { ...result, negative_guard, blast_radius, ...(await logOverride()) };
  }

  // Unlink a shared set from campaigns
  async unlinkSharedSetFromCampaigns(customerId: string, sharedSetId: string, campaignIds: string[]) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");

    const resourceNames = campaignIds.map(cid =>
      `customers/${cleanId}/campaignSharedSets/${cid}~${sharedSetId}`
    );

    const result = await withResilience(() => customer.campaignSharedSets.remove(resourceNames), "unlinkSharedSetFromCampaigns");
    return result;
  }

  // Remove negative keywords from a shared negative keyword list
  async removeSharedNegativeKeywords(customerId: string, resourceNames: string[]) {
    const customer = this.getCustomer(customerId);
    const result = await withResilience(() => customer.sharedCriteria.remove(resourceNames), "removeSharedNegativeKeywords");
    return result;
  }

  // Add campaign-level negative keywords
  async addCampaignNegativeKeywords(
    customerId: string,
    campaignId: string,
    keywords: Array<{ text: string; match_type: "BROAD" | "PHRASE" | "EXACT" }>,
    guard: WriteGuardOpts = {}
  ) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");
    const cid = requireNumericId(campaignId, "campaign_id");
    const positives = await this.readPositiveKeywords(customer, `campaign.id = ${cid}`, "addCampaignNegativeKeywords.readKeywords");
    const inPlace = await this.readNegativesInPlace(customer, { campaignId: cid }, "addCampaignNegativeKeywords");
    const { negative_guard, logOverride } = this.negativeGuardOutcome(
      "google_ads_add_campaign_negatives",
      positives.length ? `campaign ${positives[0].campaign_name} (id ${cid})` : `campaign (id ${cid})`,
      keywords,
      positives,
      guard,
      { ...inPlace, target: { campaign_ids: [cid] } }
    );

    const criteria = keywords.map(kw => ({
      campaign: `customers/${cleanId}/campaigns/${campaignId}`,
      negative: true,
      keyword: {
        text: kw.text,
        match_type: enums.KeywordMatchType[kw.match_type],
      },
    }));

    const result = await withResilience(() => customer.campaignCriteria.create(criteria), "addCampaignNegativeKeywords");
    const audit_label = await this.autoLabelCreated(customerId, [`customers/${cleanId}/campaigns/${campaignId}`], "campaign");
    return { ...result, audit_label, audit_label_note: PARENT_LABEL_NOTE.campaignCriterion, negative_guard, ...(await logOverride()) };
  }

  // Add location (geo) targeting criteria at the AD GROUP level.
  // Required for Demand Gen campaigns — DG sets location at ad group, not campaign.
  // Uses string type "LOCATION" (integer 77) — not in v23 enum map, same pattern
  // as DEMAND_GEN_MULTI_ASSET_AD_GROUP and EuPoliticalAdvertising fixes.
  async setAdGroupLocationTargeting(customerId: string, adGroupId: string, geoTargetIds: string[]) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");
    const adGroupRN = `customers/${cleanId}/adGroups/${adGroupId}`;
    const criteria = geoTargetIds.map(id => ({
      ad_group: adGroupRN,
      type: "LOCATION",
      location: { geo_target_constant: `geoTargetConstants/${id}` },
    }));
    const result = await withResilience(
      () => customer.adGroupCriteria.create(criteria as any),
      "setAdGroupLocationTargeting"
    );
    const audit_label = await this.autoLabelCreated(customerId, createdResourceNames(result), "keyword");
    return { ...result, audit_label };
  }

  // Add location (geo) targeting criteria to an existing campaign.
  // Uses mutateResources (not campaignCriteria.create) because the v23 typed
  // path doesn't recognize the `location` criterion field — same pattern as
  // DEMAND_GEN campaign/ad-group creation.
  async setCampaignLocationTargeting(customerId: string, campaignId: string, geoTargetIds: string[]) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");
    const campaignRN = `customers/${cleanId}/campaigns/${campaignId}`;
    // Pass type as string "LOCATION" (integer 77) — not in v23 enum map, same
    // issue as DEMAND_GEN_MULTI_ASSET_AD_GROUP (21) and EuPoliticalAdvertising (3).
    const criteria = geoTargetIds.map(id => ({
      campaign: campaignRN,
      type: "LOCATION",
      location: { geo_target_constant: `geoTargetConstants/${id}` },
    }));
    const result = await withResilience(
      () => customer.campaignCriteria.create(criteria as any),
      "setCampaignLocationTargeting"
    );
    const audit_label = await this.autoLabelCreated(customerId, [campaignRN], "campaign");
    return { ...result, audit_label, audit_label_note: PARENT_LABEL_NOTE.campaignCriterion };
  }

  // Remove targeted locations from a campaign, guarded. Reads the campaign's
  // live LOCATION criteria first and refuses (nothing written): an id that is
  // not a targeted (positive) location, a removal that would leave no targeted
  // location (zero locations = serves worldwide), and VIDEO campaigns (the API
  // refuses their targeting mutates). Dry-run unless confirm.
  async removeCampaignLocations(customerId: string, campaignId: string, geoTargetIds: string[], confirm: boolean) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");
    const campId = requireNumericId(campaignId, "campaign_id");
    const ids = geoTargetIds.map((g) => requireNumericId(g, "geo_target_ids[]"));
    if (ids.length === 0) return { ok: false as const, error: "geo_target_ids is empty. Nothing was changed." };
    const rows = (await withResilience(
      () => customer.query(`
          SELECT campaign.id, campaign.name, campaign.advertising_channel_type,
                 campaign_criterion.criterion_id, campaign_criterion.negative
          FROM campaign_criterion
          WHERE campaign.id = ${campId}
            AND campaign_criterion.type = 'LOCATION'
            AND campaign_criterion.status != 'REMOVED'`),
      "removeCampaignLocations.read",
    )) as any[];
    const name = rows[0]?.campaign?.name ?? `campaign ${campId}`;
    const channel = rows[0]?.campaign?.advertising_channel_type;
    if (channel === "VIDEO" || channel === enums.AdvertisingChannelType.VIDEO) {
      return { ok: false as const, error: `${name} (id ${campId}) is a VIDEO campaign: the API refuses its targeting changes. Edit its locations in the Google Ads UI. Nothing was changed.` };
    }
    const targeted = new Set(rows.filter((r) => !r.campaign_criterion?.negative).map((r) => String(r.campaign_criterion?.criterion_id)));
    const notTargeted = ids.filter((g) => !targeted.has(g));
    if (notTargeted.length) {
      return { ok: false as const, error: `${name} (id ${campId}) does not target ${notTargeted.join(", ")} as a location (absent, or an excluded location). Nothing was changed.` };
    }
    const remaining = [...targeted].filter((g) => !ids.includes(g)).sort();
    if (remaining.length === 0) {
      return { ok: false as const, error: `Removing ${ids.join(", ")} would leave ${name} (id ${campId}) with no targeted location, so it would serve worldwide. Add the replacement locations first. Nothing was changed.` };
    }
    if (!confirm) {
      return { ok: true as const, dry_run: true, campaign: name, would_remove: ids, remaining_location_ids: remaining };
    }
    const campaignRN = `customers/${cleanId}/campaigns/${campId}`;
    const resourceNames = ids.map((g) => `customers/${cleanId}/campaignCriteria/${campId}~${g}`);
    const result = await withResilience(() => customer.campaignCriteria.remove(resourceNames), "removeCampaignLocations");
    const audit_label = await this.autoLabelCreated(customerId, [campaignRN], "campaign");
    return { ok: true as const, dry_run: false, campaign: name, removed: ids, remaining_location_ids: remaining, result, audit_label, audit_label_note: PARENT_LABEL_NOTE.removedCampaignCriterion };
  }

  // Remove campaign-level negative keywords by resource name
  async removeCampaignNegativeKeywords(customerId: string, resourceNames: string[]) {
    const customer = this.getCustomer(customerId);
    const result = await withResilience(() => customer.campaignCriteria.remove(resourceNames), "removeCampaignNegativeKeywords");
    const audit_label = await this.autoLabelCreated(customerId, criterionParents(resourceNames, "campaignCriteria"), "campaign");
    return { ...result, audit_label, audit_label_note: PARENT_LABEL_NOTE.removedCampaignCriterion };
  }

  // Remove ad-group-level negative keywords by resource name
  async removeAdGroupNegativeKeywords(customerId: string, resourceNames: string[]) {
    const customer = this.getCustomer(customerId);
    const result = await withResilience(() => customer.adGroupCriteria.remove(resourceNames), "removeAdGroupNegativeKeywords");
    const audit_label = await this.autoLabelCreated(customerId, criterionParents(resourceNames, "adGroupCriteria"), "ad_group");
    return { ...result, audit_label, audit_label_note: PARENT_LABEL_NOTE.removedAdGroupCriterion };
  }

  // Add ad-group-level negative keywords. Mirrors addCampaignNegativeKeywords
  // but scopes negation to a single ad group instead of the whole campaign —
  // use when other ad groups in the same campaign legitimately need the term.
  async addAdGroupNegativeKeywords(
    customerId: string,
    adGroupId: string,
    keywords: Array<{ text: string; match_type: "BROAD" | "PHRASE" | "EXACT" }>,
    guard: WriteGuardOpts = {}
  ) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");
    const agId = requireNumericId(adGroupId, "ad_group_id");
    const positives = await this.readPositiveKeywords(customer, `ad_group.id = ${agId}`, "addAdGroupNegativeKeywords.readKeywords");
    const campaignOfAdGroup = positives.length ? requireNumericId(positives[0].campaign_id, "campaign.id") : undefined;
    const inPlace = await this.readNegativesInPlace(
      customer,
      { adGroupId: agId, campaignId: campaignOfAdGroup },
      "addAdGroupNegativeKeywords"
    );
    const { negative_guard, logOverride } = this.negativeGuardOutcome(
      "google_ads_add_adgroup_negatives",
      positives.length ? `ad group ${positives[0].ad_group_name} (id ${agId})` : `ad group (id ${agId})`,
      keywords,
      positives,
      guard,
      { ...inPlace, target: { campaign_ids: inPlace.campaignId ? [inPlace.campaignId] : [], ad_group_id: agId } }
    );

    const criteria = keywords.map(kw => ({
      ad_group: `customers/${cleanId}/adGroups/${adGroupId}`,
      negative: true,
      keyword: {
        text: kw.text,
        match_type: enums.KeywordMatchType[kw.match_type],
      },
    }));

    const result = await withResilience(() => customer.adGroupCriteria.create(criteria), "addAdGroupNegativeKeywords");
    const audit_label = await this.autoLabelCreated(customerId, [`customers/${cleanId}/adGroups/${adGroupId}`], "ad_group");
    return { ...result, audit_label, audit_label_note: PARENT_LABEL_NOTE.negativeAdGroupCriterion, negative_guard, ...(await logOverride()) };
  }

  // Attach a user_list (Customer Match list, similar audience, etc.) to one or
  // more ad groups. Default mode = OBSERVATION (does not restrict delivery —
  // only enables reporting on list members). Mode = TARGETING restricts the
  // ad group to deliver only to list members.
  //
  // Observation vs targeting in Google Ads is governed by targeting_setting's
  // AUDIENCE entry (bid_only=true → observation, false → targeting), and Google
  // treats a missing entry as targeting. Both modes write the entry on each ad
  // group that is not already in that mode, in the same atomic mutate as the
  // attach: the list is never attached in the wrong mode, and a refused attach
  // leaves the setting as it was. OBSERVATION refuses an ad group that is on
  // Targeting (observationAttachRefusal).
  async attachUserListAudience(
    customerId: string,
    adGroupIds: string[],
    userListId: string,
    mode: AudienceMode = "OBSERVATION",
    guardOpts: WriteGuardOpts & { dry_run?: boolean } = {},
  ) {
    const tool = "google_ads_attach_user_list_audience";
    if (!Array.isArray(adGroupIds) || adGroupIds.length === 0) throw new Error("ad_group_ids is required.");
    const ids = [...new Set(adGroupIds.map((id) => requireNumericId(id, "ad_group_ids[]")))];
    const cleanId = customerId.replace(/-/g, "");
    const rn = (id: string) => `customers/${cleanId}/adGroups/${id}`;
    const before = await this.readAdGroupAudienceState(customerId, ids, "attachUserListAudience.read");

    const refusals =
      mode === "OBSERVATION" ? ids.map((id) => observationAttachRefusal(before.get(id)!)).filter((r) => r !== null) : [];
    const refusal = refusals.length
      ? `${tool}: refused, an OBSERVATION attach does not switch an ad group off Targeting: ${refusals.join("; ")}. ` +
        `Set Observation there first (Google Ads UI, or google_ads_update_campaign_audience_mode for a campaign setting), ` +
        `or pass mode TARGETING to restrict delivery. No write was made.`
      : null;
    if (refusal && !guardOpts.dry_run) throw new Error(refusal);

    // RTG token check: a campaign named as retargeting must target a
    // site-visitor list once this list is attached (OBSERVATION and TARGETING
    // both count as targeted, as in the client's reference lint).
    const guard = await this.runWriteGuard(
      customerId,
      tool,
      `user list ${userListId} on ${ids.length} ad group(s)`,
      async (policy) =>
        policy.name_tokens?.rtg
          ? this.rtgGuardFindings(customerId, policy, ids, await this.userListRefs(customerId, [userListId]))
          : { checked: [], findings: [] },
      guardOpts,
      !guardOpts.dry_run
    );

    // An ad group whose campaign is already in this mode needs no entry of its
    // own, and Google refuses one while the campaign has a targeting_setting.
    const changing = ids.filter((id) => effectiveAudienceMode(before.get(id)!) !== mode);
    if (guardOpts.dry_run) {
      return {
        dry_run: true as const,
        ...(refusal ? { would_refuse: refusal } : {}),
        write_guards: guard.report,
        ad_groups: ids.map((id) => {
          const s = before.get(id)!;
          return {
            id,
            name: s.name,
            campaign: s.campaign,
            current_mode: s.mode,
            campaign_mode: s.campaign_mode,
            new_mode: changing.includes(id) ? mode : s.mode,
            will_change_setting: changing.includes(id),
            other_restrictions_kept: s.others,
          };
        }),
      };
    }

    const customer = this.getCustomer(customerId);
    const criteria = ids.map((id) => ({
      ad_group: rn(id),
      user_list: { user_list: `customers/${cleanId}/userLists/${userListId}` },
    }));

    let createResult: any;
    if (changing.length > 0) {
      const ops: any[] = [
        ...changing.map((id) => ({ entity: "ad_group", operation: "update", resource: buildAudienceModeUpdate(rn(id), mode) })),
        ...criteria.map((resource) => ({ entity: "ad_group_criterion", operation: "create", resource })),
      ];
      const response: any = await withResilience(
        () => customer.mutateResources(ops, { partial_failure: false } as any),
        "attachUserListAudience.atomicMutate",
      );
      createResult = {
        results: (response?.mutate_operation_responses ?? []).map((r: any) => r?.ad_group_criterion_result).filter(Boolean),
      };
    } else {
      createResult = await withResilience(
        () => customer.adGroupCriteria.create(criteria as any),
        "attachUserListAudience",
      );
    }

    const audit_label = await this.autoLabelCreated(customerId, createdResourceNames(createResult), "keyword");
    if (changing.length > 0) await this.autoLabelCreated(customerId, changing.map(rn), "ad_group");
    const overrideLog = await guard.logOverride();

    // The write has landed: a failed read-back is reported, not thrown, so the
    // caller does not retry an attach that worked.
    let after: Map<string, AdGroupAudienceState> | null = null;
    let readBackError: string | null = null;
    try {
      after = await this.readAdGroupAudienceState(customerId, ids, "attachUserListAudience.readBack");
    } catch (err) {
      readBackError = err instanceof Error ? err.message : String(err);
    }
    const key = (s: AdGroupAudienceState) => s.others.map((r) => `${r.targeting_dimension}=${r.bid_only}`).sort().join(",");
    const adGroups = ids.map((id) => {
      const b = before.get(id)!;
      const a = after?.get(id);
      return {
        id,
        name: b.name,
        before: b.mode,
        after: a?.mode ?? null,
        effective_mode: a ? effectiveAudienceMode(a) : null,
        other_restrictions_unchanged: a ? key(a) === key(b) : null,
      };
    });
    return {
      ...createResult,
      audit_label,
      write_guards: guard.report,
      ...overrideLog,
      ...(readBackError ? { read_back_error: readBackError } : {}),
      all_match: adGroups.every((g) => g.effective_mode === mode && g.other_restrictions_unchanged === true),
      ad_groups: adGroups,
    };
  }

  /** Audience mode, other restrictions and existing audiences of each ad group, keyed by id; throws when one is missing. */
  private async readAdGroupAudienceState(customerId: string, ids: string[], operation: string) {
    const customer = this.getCustomer(customerId);
    const [rows, criteria] = (await Promise.all([
      withResilience(
        () =>
          customer.query(`
            SELECT ad_group.id, ad_group.name, ad_group.targeting_setting.target_restrictions,
                   campaign.id, campaign.name, campaign.targeting_setting.target_restrictions
            FROM ad_group
            WHERE ad_group.id IN (${ids.join(",")})
          `),
        operation
      ),
      withResilience(
        () =>
          customer.query(`
            SELECT ad_group.id, ad_group_criterion.criterion_id
            FROM ad_group_criterion
            WHERE ad_group.id IN (${ids.join(",")})
              AND ad_group_criterion.type IN (${AUDIENCE_CRITERION_TYPES.join(",")})
              AND ad_group_criterion.negative = FALSE
              AND ad_group_criterion.status != REMOVED
          `),
        `${operation}.criteria`
      ),
    ])) as [any[], any[]];
    const out = new Map<string, AdGroupAudienceState>();
    for (const r of rows) {
      const id = String(r.ad_group?.id);
      const restrictions = r.ad_group?.targeting_setting?.target_restrictions;
      out.set(id, {
        id,
        name: String(r.ad_group?.name ?? ""),
        campaign: { id: String(r.campaign?.id ?? ""), name: String(r.campaign?.name ?? "") },
        mode: audienceModeOf(restrictions),
        campaign_mode: audienceModeOf(r.campaign?.targeting_setting?.target_restrictions),
        others: describeRestrictions(restrictions).filter((x) => x.targeting_dimension !== "AUDIENCE"),
        existing_audiences: criteria.filter((c) => String(c.ad_group?.id) === id).length,
      });
    }
    const missing = ids.filter((id) => !out.has(id));
    if (missing.length > 0) throw new Error(`Ad group ID(s) not found in customer ${customerId}: ${missing.join(", ")}. No write was made.`);
    return out;
  }

  // Create an Audience resource bundling one or more user_lists and attach it
  // to ad groups. This is required for Demand Gen ad groups whose
  // use_audience_grouped flag is set (where direct user_list criterion attach
  // returns CANNOT_ADD_AUDIENCE_SEGMENT_CRITERION_WHEN_AUDIENCE_GROUPED_IS_SET)
  // and for Lookalike audiences which can never be attached as direct
  // user_list criteria.
  //
  // Two-step API flow:
  //   1. customer.audiences.create({...})  → creates the Audience resource
  //   2. customer.adGroupCriteria.create({audience: {audience: <RN>}, ad_group: ...})
  //      → attaches the audience to each ad group as a criterion
  //
  // This writes no targeting_setting, and Google treats a missing AUDIENCE entry
  // as targeting (bid_only=false). Delivery on Demand Gen then depends on
  // ad_group.optimized_targeting_enabled:
  //   off: the ad group serves only to the attached audience. Seen in live
  //        reporting: the attached lists held all of each ad group's impressions.
  //   on:  the audience is a signal and ads may show to users beyond it
  //        (support.google.com/google-ads/answer/10537509). Not tested here.
  // Lookalike segments default to a suggestion mode that can reach past their
  // similarity threshold (support.google.com/google-ads/answer/13541369).
  // Per-segment metrics surface in ad_group_audience_view reports.
  async createAndAttachAudienceBundle(
    customerId: string,
    name: string,
    description: string,
    userListIds: string[],
    adGroupIds: string[],
    existingAudienceId?: string,
    guardOpts: WriteGuardOpts & { dry_run?: boolean } = {},
  ) {
    const guard = await this.runWriteGuard(
      customerId,
      "google_ads_create_and_attach_audience_bundle",
      existingAudienceId ? `audience ${existingAudienceId} on ${adGroupIds.length} ad group(s)` : `audience "${name}" on ${adGroupIds.length} ad group(s)`,
      async (policy) => {
        if (!policy.name_tokens?.rtg) return { checked: [], findings: [] };
        const listIds = existingAudienceId ? await this.audienceUserListIds(customerId, existingAudienceId) : userListIds;
        return this.rtgGuardFindings(customerId, policy, adGroupIds, await this.userListRefs(customerId, listIds));
      },
      guardOpts,
      !guardOpts.dry_run
    );
    if (guardOpts.dry_run) return { dry_run: true as const, write_guards: guard.report };

    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");

    let audienceRN: string;

    if (existingAudienceId) {
      // Skip creation: use the supplied existing Audience resource.
      audienceRN = `customers/${cleanId}/audiences/${existingAudienceId}`;
    } else {
      // Step 1: create the Audience resource bundling the user_lists.
      if (!name) throw new Error("name is required when creating a new Audience");
      if (!userListIds || userListIds.length === 0) {
        throw new Error("user_list_ids is required when creating a new Audience");
      }

      const audiencePayload = [{
        name,
        description: description || "",
        dimensions: [{
          audience_segments: {
            segments: userListIds.map(id => ({
              user_list: { user_list: `customers/${cleanId}/userLists/${id}` },
            })),
          },
        }],
      }];

      const audienceResult: any = await withResilience(
        () => customer.audiences.create(audiencePayload as any),
        "createAndAttachAudienceBundle.createAudience",
      );

      audienceRN =
        audienceResult?.results?.[0]?.resource_name ??
        audienceResult?.[0]?.resource_name ??
        "";

      if (!audienceRN) {
        throw new Error(
          `Audience created but resource_name not returned: ${JSON.stringify(audienceResult)}`,
        );
      }
    }

    // Step 2: attach the audience to each ad group via ad_group_criterion.
    const criteria = adGroupIds.map(adGroupId => ({
      ad_group: `customers/${cleanId}/adGroups/${adGroupId}`,
      audience: { audience: audienceRN },
    }));

    const criteriaResult = await withResilience(
      () => customer.adGroupCriteria.create(criteria as any),
      "createAndAttachAudienceBundle.attachToAdGroups",
    );
    const audit_label = await this.autoLabelCreated(customerId, createdResourceNames(criteriaResult), "keyword");

    const overrideLog = await guard.logOverride();
    return {
      audience_resource_name: audienceRN,
      ad_group_criteria: criteriaResult,
      audit_label,
      write_guards: guard.report,
      ...overrideLog,
      ...(existingAudienceId ? {} : { audit_label_note: PARENT_LABEL_NOTE.newAudience }),
    };
  }

  // Resolve plain ad IDs to the composite ad_group_ad resource name
  // (`customers/{cid}/adGroupAds/{adGroupId}~{adId}`) required by every
  // adGroupAd mutation and label endpoint. Passing just `{adId}` is a
  // Google Ads API error — this helper fixes that by looking up the
  // adGroupId for each adId via GAQL in a single query.
  private async resolveAdGroupAdResourceNames(
    customerId: string,
    adIds: string[]
  ): Promise<string[]> {
    if (!adIds || adIds.length === 0) return [];
    const cleanId = customerId.replace(/-/g, "");
    const customer = this.getCustomer(customerId);
    const sanitized = adIds.map(id => sanitizeNumericId(String(id)));
    // Skip links in REMOVED campaigns (e.g. old [TRIAL] experiment campaigns that
    // share the Ad): mutating them fails the whole atomic batch with
    // OPERATION_NOT_PERMITTED_FOR_REMOVED_RESOURCE.
    const query = `SELECT ad_group.id, ad_group_ad.ad.id FROM ad_group_ad WHERE ad_group_ad.ad.id IN (${sanitized.join(",")}) AND campaign.status != 'REMOVED'`;
    const rows: any[] = await withResilience(
      () => customer.query(query),
      "resolveAdGroupAdResourceNames"
    );
    const resolved: string[] = [];
    const foundIds = new Set<string>();
    for (const row of rows) {
      const adGroupId = row?.ad_group?.id;
      const adId = row?.ad_group_ad?.ad?.id;
      if (adGroupId != null && adId != null) {
        resolved.push(buildAdGroupAdResourceName(cleanId, adGroupId, adId));
        foundIds.add(String(adId));
      }
    }
    const missing = sanitized.filter(id => !foundIds.has(id));
    if (missing.length > 0) {
      throw new Error(
        `Could not resolve ad_group_id for ${missing.length}/${adIds.length} ad IDs: ${missing.join(", ")}`
      );
    }
    return resolved;
  }

  // Enable ads (auto-labels with today's Claude-MM-DD-YY + any custom labels)
  async enableAds(customerId: string, adIds: string[], labels?: string[]) {
    const customer = this.getCustomer(customerId);

    // Full ad_group_ad resource names target one link exactly (same as pauseAds).
    const resourceNames = adIds.some(id => id.startsWith("customers/"))
      ? adIds
      : await this.resolveAdGroupAdResourceNames(customerId, adIds);
    const operations = resourceNames.map(rn => ({
      resource_name: rn,
      status: enums.AdGroupAdStatus.ENABLED,
    }));

    const before = await this.readStatusesForCapture(customerId, "ad", resourceNames);
    const result = await withResilience(() => customer.adGroupAds.update(operations), "enableAds");
    await this.autoLabelCreated(customerId, resourceNames, "ad");
    await this.applyCustomLabels(customerId, resourceNames, "ad", labels);
    const change_log = await this.captureStatusChanges(customerId, "google_ads_enable_items", "ad", resourceNames, "ENABLED", before);
    return { ...result, change_log };
  }

  // Enable ad groups (auto-labels with today's Claude-MM-DD-YY + any custom labels)
  async enableAdGroups(customerId: string, adGroupIds: string[], labels?: string[]) {
    const customer = this.getCustomer(customerId);

    const resourceNames = adGroupIds.map(
      id => `customers/${customerId.replace(/-/g, "")}/adGroups/${id}`
    );
    const operations = resourceNames.map(rn => ({
      resource_name: rn,
      status: enums.AdGroupStatus.ENABLED,
    }));

    const before = await this.readStatusesForCapture(customerId, "ad_group", resourceNames);
    const result = await withResilience(() => customer.adGroups.update(operations), "enableAdGroups");
    await this.autoLabelCreated(customerId, resourceNames, "ad_group");
    await this.applyCustomLabels(customerId, resourceNames, "ad_group", labels);
    const change_log = await this.captureStatusChanges(customerId, "google_ads_enable_items", "ad_group", resourceNames, "ENABLED", before);
    return { ...result, change_log };
  }

  // Enable campaigns (auto-labels with today's Claude-MM-DD-YY + any custom labels)
  async enableCampaigns(customerId: string, campaignIds: string[], labels?: string[]) {
    const customer = this.getCustomer(customerId);

    const resourceNames = campaignIds.map(
      id => `customers/${customerId.replace(/-/g, "")}/campaigns/${id}`
    );
    const operations = resourceNames.map(rn => ({
      resource_name: rn,
      status: enums.CampaignStatus.ENABLED,
    }));

    const before = await this.readStatusesForCapture(customerId, "campaign", resourceNames);
    const result = await withResilience(() => customer.campaigns.update(operations), "enableCampaigns");
    await this.autoLabelCreated(customerId, resourceNames, "campaign");
    await this.applyCustomLabels(customerId, resourceNames, "campaign", labels);
    const change_log = await this.captureStatusChanges(customerId, "google_ads_enable_items", "campaign", resourceNames, "ENABLED", before);
    return { ...result, change_log };
  }

  // Apply one or more custom labels to resources of a given asset type.
  // Best-effort: logs and swallows errors so the calling mutation isn't rolled
  // back on a labeling failure. Creates labels that don't yet exist.
  private async applyCustomLabels(
    customerId: string,
    resourceNames: string[],
    assetType: "campaign" | "ad_group" | "ad" | "keyword",
    labelNames: string[] | undefined
  ): Promise<void> {
    const clean = (labelNames ?? []).map(l => l?.trim()).filter((l): l is string => !!l);
    if (clean.length === 0 || resourceNames.length === 0) return;
    for (const labelName of clean) {
      try {
        const labelRN = await this.ensureLabelExists(customerId, labelName);
        switch (assetType) {
          case "campaign":
            await this.labelCampaigns(customerId, resourceNames, labelRN);
            break;
          case "ad_group":
            await this.labelAdGroups(customerId, resourceNames, labelRN);
            break;
          case "ad":
            await this.labelAdGroupAds(customerId, resourceNames, labelRN);
            break;
          case "keyword":
            await this.labelAdGroupCriteria(customerId, resourceNames, labelRN);
            break;
        }
      } catch (e: any) {
        console.error(`[WARN] applyCustomLabels(${assetType}, '${labelName}') failed: ${e.message}`);
      }
    }
  }

  // Pause ads (auto-labels with today's Claude-MM-DD-YY + any custom labels)
  async pauseAds(customerId: string, adIds: string[], labels?: string[]) {
    const customer = this.getCustomer(customerId);

    // If adIds are ad_group_ad resource names (e.g. "customers/.../adGroupAds/..."),
    // use them directly so we don't accidentally pause the same ad in other campaigns.
    const resourceNames = adIds.some(id => id.startsWith("customers/"))
      ? adIds
      : await this.resolveAdGroupAdResourceNames(customerId, adIds);
    const operations = resourceNames.map(rn => ({
      resource_name: rn,
      status: enums.AdGroupAdStatus.PAUSED,
    }));

    const before = await this.readStatusesForCapture(customerId, "ad", resourceNames);
    const result = await withResilience(() => customer.adGroupAds.update(operations), "pauseAds");
    await this.autoLabelCreated(customerId, resourceNames, "ad");
    await this.applyCustomLabels(customerId, resourceNames, "ad", labels);
    const change_log = await this.captureStatusChanges(customerId, "google_ads_pause_items", "ad", resourceNames, "PAUSED", before);
    return { ...result, change_log };
  }

  // Write a per-type desired state onto AdGroupAds in ONE update operation per
  // ad. Every managed type goes in the same op: Google re-populates any type
  // left out as OPTED_IN, so splitting by status would undo the first write.
  // For an ad just created, whose settings are still Google's defaults; an
  // existing ad goes through updateAdAssetAutomation, which reads them first.
  async writeAdAssetAutomation(customerId: string, resourceNames: string[], desired: DesiredState) {
    const settings = buildAssetAutomationSettings(
      desired,
      (enums as any).AssetAutomationType,
      (enums as any).AssetAutomationStatus
    );
    return this.mutateAdAssetAutomation(customerId, resourceNames.map(rn => ({ rn, settings })));
  }

  private async mutateAdAssetAutomation(
    customerId: string,
    ads: Array<{ rn: string; settings: AssetAutomationSetting[] }>
  ) {
    const customer = this.getCustomer(customerId);
    const operations = ads.map(({ rn, settings }) => ({
      entity: "ad_group_ad",
      operation: "update",
      resource: {
        resource_name: rn,
        // Proto field on AdGroupAd is `ad_group_ad_asset_automation_settings`,
        // NOT `asset_automation_settings` (verified against v23 fields.js).
        ad_group_ad_asset_automation_settings: settings,
      },
    } as any));
    return withResilience(() => customer.mutateResources(operations), "updateAdAssetAutomation");
  }

  // Each ad's current asset automation settings, by resource name. Throws if
  // any ad is not returned: its settings would then be unknown, not empty.
  private async readAdAssetAutomation(customerId: string, resourceNames: string[]) {
    const bad = resourceNames.filter(rn => !/^customers\/\d+\/adGroupAds\/\d+~\d+$/.test(rn));
    if (bad.length > 0) {
      throw new Error(`Not an ad_group_ad resource name (customers/<id>/adGroupAds/<ad group>~<ad>): ${bad.join(", ")}`);
    }
    const customer = this.getCustomer(customerId);
    const rows: any[] = await withResilience(
      () => customer.query(
        `SELECT ad_group_ad.resource_name, ad_group_ad.ad_group_ad_asset_automation_settings FROM ad_group_ad WHERE ad_group_ad.resource_name IN (${resourceNames.map(rn => `'${rn}'`).join(", ")})`
      ),
      "readAdAssetAutomation"
    );
    const current = new Map<string, any[]>(
      rows.map(r => [r.ad_group_ad.resource_name, r.ad_group_ad.ad_group_ad_asset_automation_settings ?? []])
    );
    const missing = resourceNames.filter(rn => !current.has(rn));
    if (missing.length > 0) {
      throw new Error(`Nothing changed: could not read the current settings of ${missing.join(", ")}`);
    }
    return current;
  }

  // Set asset_automation_settings on AdGroupAds (Demand Gen video / image
  // generation opt-outs). Field is not in the v23 typed-client schema for
  // adGroupAds.update, so we go through mutateResources and let the lib's
  // patched getFieldMask derive the update_mask from the resource keys.
  // Caller passes enum NAME strings (e.g. "GENERATE_VIDEOS_FROM_OTHER_ASSETS");
  // we map to the numeric enum value at the boundary. Every other setting an ad
  // has is read first and sent back unchanged (mergeAssetAutomationSettings).
  async updateAdAssetAutomation(
    customerId: string,
    adIds: string[],
    automationTypes: string[],
    status: "OPTED_IN" | "OPTED_OUT" = "OPTED_OUT",
    labels?: string[]
  ) {
    const resourceNames = adIds.some(id => id.startsWith("customers/"))
      ? adIds
      : await this.resolveAdGroupAdResourceNames(customerId, adIds);

    const typeEnum = (enums as any).AssetAutomationType;
    const validNames = Object.keys(typeEnum).filter(k => isNaN(Number(k)));
    const unknown = automationTypes.filter(n => typeEnum[n] === undefined);
    if (unknown.length > 0) {
      throw new Error("Unknown AssetAutomationType value(s); valid set: " + validNames.join(", "));
    }
    const desired: DesiredState = Object.fromEntries(automationTypes.map(n => [n, status]));
    const current = await this.readAdAssetAutomation(customerId, resourceNames);
    const ads = resourceNames.map(rn => {
      try {
        const merged = mergeAssetAutomationSettings(current.get(rn)!, desired, typeEnum, (enums as any).AssetAutomationStatus);
        return { rn, ...merged };
      } catch (e: any) {
        throw new Error(`Nothing changed: ${rn} ${e.message}`);
      }
    });
    const mutateResp = await this.mutateAdAssetAutomation(customerId, ads);

    const responses = (mutateResp as any).mutate_operation_responses || [];
    const partialFailure = (mutateResp as any).partial_failure_error || null;
    const successCount = responses.filter((r: any) => r.ad_group_ad_result).length;

    await this.autoLabelCreated(customerId, resourceNames, "ad");
    await this.applyCustomLabels(customerId, resourceNames, "ad", labels);

    return {
      requested_count: resourceNames.length,
      success_count: successCount,
      partial_failure_error: partialFailure,
      results: responses.map((r: any) => r.ad_group_ad_result?.resource_name).filter(Boolean),
      applied_settings: automationTypes.map(name => ({ type: name, status })),
      preserved_settings: ads.map(({ rn, preserved }) => ({ resource_name: rn, settings: preserved })),
    };
  }

  // Pause ad groups (auto-labels with today's Claude-MM-DD-YY + any custom labels)
  async pauseAdGroups(customerId: string, adGroupIds: string[], labels?: string[]) {
    const customer = this.getCustomer(customerId);

    const resourceNames = adGroupIds.map(
      id => `customers/${customerId.replace(/-/g, "")}/adGroups/${id}`
    );
    const operations = resourceNames.map(rn => ({
      resource_name: rn,
      status: enums.AdGroupStatus.PAUSED,
    }));

    const before = await this.readStatusesForCapture(customerId, "ad_group", resourceNames);
    const result = await withResilience(() => customer.adGroups.update(operations), "pauseAdGroups");
    await this.autoLabelCreated(customerId, resourceNames, "ad_group");
    await this.applyCustomLabels(customerId, resourceNames, "ad_group", labels);
    const change_log = await this.captureStatusChanges(customerId, "google_ads_pause_items", "ad_group", resourceNames, "PAUSED", before);
    return { ...result, change_log };
  }

  // Pause campaigns (auto-labels with today's Claude-MM-DD-YY + any custom labels)
  async pauseCampaigns(customerId: string, campaignIds: string[], labels?: string[]) {
    const customer = this.getCustomer(customerId);

    const resourceNames = campaignIds.map(
      id => `customers/${customerId.replace(/-/g, "")}/campaigns/${id}`
    );
    const operations = resourceNames.map(rn => ({
      resource_name: rn,
      status: enums.CampaignStatus.PAUSED,
    }));

    const before = await this.readStatusesForCapture(customerId, "campaign", resourceNames);
    const result = await withResilience(() => customer.campaigns.update(operations), "pauseCampaigns");
    await this.autoLabelCreated(customerId, resourceNames, "campaign");
    await this.applyCustomLabels(customerId, resourceNames, "campaign", labels);
    const change_log = await this.captureStatusChanges(customerId, "google_ads_pause_items", "campaign", resourceNames, "PAUSED", before);
    return { ...result, change_log };
  }

  // Remove ads permanently. Reports on removed ads still work.
  async removeAds(customerId: string, adIds: string[]) {
    const customer = this.getCustomer(customerId);
    const resourceNames = await this.resolveAdGroupAdResourceNames(customerId, adIds);
    return withResilience(() => customer.adGroupAds.remove(resourceNames), "removeAds");
  }

  // Remove ad groups permanently. Cascades to child ads.
  async removeAdGroups(customerId: string, adGroupIds: string[]) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");
    const resourceNames = adGroupIds.map(id => `customers/${cleanId}/adGroups/${id}`);
    return withResilience(() => customer.adGroups.remove(resourceNames), "removeAdGroups");
  }

  // Remove campaigns permanently. Cascades to child ad groups and ads.
  async removeCampaigns(customerId: string, campaignIds: string[]) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");
    const resourceNames = campaignIds.map(id => `customers/${cleanId}/campaigns/${id}`);
    return withResilience(() => customer.campaigns.remove(resourceNames), "removeCampaigns");
  }

  // Attach a label to existing resources without changing status.
  // Unlike applyCustomLabels (which swallows errors to protect a parent mutation),
  // this surfaces errors to the caller so label-first-then-remove can abort cleanly.
  async applyLabel(
    customerId: string,
    label: string,
    targets: { campaignIds?: string[]; adGroupIds?: string[]; adIds?: string[]; criterionResourceNames?: string[] }
  ) {
    const cleanId = customerId.replace(/-/g, "");
    // Keyword targets arrive as full resource names, not ids, so check every one
    // belongs to this customer before touching anything (labels nothing on a miss).
    const criterionPrefix = `customers/${cleanId}/adGroupCriteria/`;
    const badCriteria = (targets.criterionResourceNames ?? []).filter(rn => !rn.startsWith(criterionPrefix));
    if (badCriteria.length) {
      throw new Error(`criterion_resource_names must start with '${criterionPrefix}': ${badCriteria.join(", ")}`);
    }
    const labelRN = await this.ensureLabelExists(customerId, label);
    const result: any = { label, label_resource_name: labelRN };

    if (targets.campaignIds?.length) {
      const rns = targets.campaignIds.map(id => `customers/${cleanId}/campaigns/${id}`);
      await this.labelCampaigns(customerId, rns, labelRN);
      result.campaigns_labeled = rns.length;
    }
    if (targets.adGroupIds?.length) {
      const rns = targets.adGroupIds.map(id => `customers/${cleanId}/adGroups/${id}`);
      await this.labelAdGroups(customerId, rns, labelRN);
      result.ad_groups_labeled = rns.length;
    }
    if (targets.adIds?.length) {
      const rns = await this.resolveAdGroupAdResourceNames(customerId, targets.adIds);
      await this.labelAdGroupAds(customerId, rns, labelRN);
      result.ads_labeled = rns.length;
    }
    if (targets.criterionResourceNames?.length) {
      await this.labelAdGroupCriteria(customerId, targets.criterionResourceNames, labelRN);
      result.keywords_labeled = targets.criterionResourceNames.length;
    }
    return result;
  }

  // Update campaign tracking parameters (final_url_suffix, tracking_url_template, custom params)
  async updateCampaignTracking(customerId: string, campaignId: string, updates: {
    final_url_suffix?: string;
    tracking_url_template?: string;
    url_custom_parameters?: Array<{ key: string; value: string }>;
  }, opts: { expected_old?: { final_url_suffix?: string | null; tracking_url_template?: string | null }; clear_lists?: boolean } & WriteGuardOpts = {}) {
    // google-ads-api 26 puts an empty array in the update mask, so [] clears
    // the campaign's custom parameters (24.1 silently dropped it). Refuse
    // unless the caller says so (Mark, 2026-12-15).
    if (Array.isArray(updates.url_custom_parameters) && updates.url_custom_parameters.length === 0 && opts.clear_lists !== true) {
      throw new Error(
        "url_custom_parameters is an empty list, which clears every custom parameter on the campaign. " +
        "Pass clear_lists: true to clear them, or omit url_custom_parameters to leave them unchanged."
      );
    }
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");

    if (opts.expected_old) {
      const live: any = await this.getCampaignTracking(customerId, campaignId);
      assertExpectedOld("google_ads_update_campaign_tracking", `campaign "${live.campaign_name}" (id ${campaignId})`, [
        { field: "final_url_suffix", expected: opts.expected_old.final_url_suffix, current: live.final_url_suffix, kind: "exact" },
        { field: "tracking_url_template", expected: opts.expected_old.tracking_url_template, current: live.tracking_url_template, kind: "exact" },
      ]);
    }

    const fields: UrlField[] = [];
    if (updates.final_url_suffix !== undefined) {
      fields.push({ field: "final_url_suffix", kind: "final_url_suffix", value: updates.final_url_suffix });
    }
    if (updates.tracking_url_template !== undefined) {
      fields.push({ field: "tracking_url_template", kind: "tracking_template", value: updates.tracking_url_template });
    }
    const guard = await this.urlWriteGuard(
      customerId,
      "google_ads_update_campaign_tracking",
      `campaign ${campaignId}`,
      fields,
      opts,
      true,
      updates.url_custom_parameters ?? []
    );

    const campaignUpdate: any = {
      resource_name: `customers/${cleanId}/campaigns/${campaignId}`,
    };

    if (updates.final_url_suffix !== undefined) {
      campaignUpdate.final_url_suffix = updates.final_url_suffix;
    }
    if (updates.tracking_url_template !== undefined) {
      campaignUpdate.tracking_url_template = updates.tracking_url_template;
    }
    if (updates.url_custom_parameters !== undefined) {
      campaignUpdate.url_custom_parameters = updates.url_custom_parameters;
    }

    const result = await withResilience(() => customer.campaigns.update([campaignUpdate]), "updateCampaignTracking");
    const audit_label = await this.autoLabelCreated(customerId, [campaignUpdate.resource_name], "campaign");
    const overrideLog = await guard.logOverride();
    return { ...result, audit_label, write_guards: guard.report, ...overrideLog };
  }

  // Update campaign bidding strategy (and/or target CPA / target ROAS).
  // If `strategy` is omitted, the current strategy is preserved and only the target is updated.
  //
  // Magnitude-ceiling guard (2026-07-31, client session origin — see
  // biddingUpdate.ts): blocks a >20% target delta or a target-based ->
  // untargeted "loosening" change unless the caller passes
  // confirm_large_change: true. A companion gate exists in a different repo
  // (automation/quality-control's gads_apply.py) but has zero integration
  // with this MCP server — this is the actual enforcement point for direct/
  // manual bidding changes made through Claude Code or any other caller.
  async updateCampaignBidding(customerId: string, campaignId: string, updates: {
    strategy?: "MAXIMIZE_CONVERSIONS" | "MAXIMIZE_CONVERSION_VALUE" | "TARGET_CPA" | "TARGET_ROAS" | "MANUAL_CPC" | "MAXIMIZE_CLICKS";
    target_cpa_dollars?: number;
    target_roas?: number;
    cpc_bid_ceiling_dollars?: number;
    confirm_large_change?: boolean;
    reason?: string;
    expected_old?: { strategy?: string; target_cpa_dollars?: number | null; target_roas?: number | null };
    overrideLog?: OverrideLogTarget;
  }) {
    campaignId = requireNumericId(campaignId, "campaign_id");
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");

    const [current] = await withResilience(
      () =>
        customer.query(`
          SELECT campaign.id, campaign.name, campaign.bidding_strategy_type,
                 campaign.bidding_strategy,
                 campaign.advertising_channel_type,
                 campaign.target_cpa.target_cpa_micros,
                 campaign.maximize_conversions.target_cpa_micros,
                 campaign.target_roas.target_roas,
                 campaign.maximize_conversion_value.target_roas
          FROM campaign
          WHERE campaign.id = ${campaignId}
        `),
      "updateCampaignBidding.query"
    );

    if (!current?.campaign?.name) {
      throw new Error(`Campaign ${campaignId} not found`);
    }

    if (wouldDetachPortfolioStrategy(current.campaign.bidding_strategy)) {
      throw new PortfolioDetachBlocked(
        campaignId,
        current.campaign.name,
        current.campaign.bidding_strategy
      );
    }

    const currentTypeEnum = current.campaign.bidding_strategy_type as number;
    const currentStrategy = BIDDING_TYPE_ENUM_TO_NAME[currentTypeEnum] || "UNKNOWN";
    const resolvedStrategy = updates.strategy || currentStrategy;

    assertStrategySupportedForChannel(resolvedStrategy, current.campaign.advertising_channel_type as any);

    const targetCpaMicros = updates.target_cpa_dollars !== undefined
      ? Math.round(updates.target_cpa_dollars * 1_000_000)
      : undefined;

    const oldTargetCpaMicros =
      current.campaign.target_cpa?.target_cpa_micros ??
      current.campaign.maximize_conversions?.target_cpa_micros ??
      undefined;
    const oldTargetRoas =
      current.campaign.target_roas?.target_roas ??
      current.campaign.maximize_conversion_value?.target_roas ??
      undefined;

    if (updates.expected_old) {
      const liveCpaDollars =
        typeof oldTargetCpaMicros === "number" && oldTargetCpaMicros > 0 ? oldTargetCpaMicros / 1_000_000 : null;
      const liveRoas = typeof oldTargetRoas === "number" && oldTargetRoas > 0 ? oldTargetRoas : null;
      assertExpectedOld("google_ads_update_campaign_bidding", `campaign "${current.campaign.name}" (id ${campaignId})`, [
        { field: "strategy", expected: updates.expected_old.strategy, current: currentStrategy, kind: "exact" },
        { field: "target_cpa_dollars", expected: updates.expected_old.target_cpa_dollars, current: liveCpaDollars, kind: "money" },
        { field: "target_roas", expected: updates.expected_old.target_roas, current: liveRoas, kind: "number" },
      ]);
    }

    // Evaluate the gate regardless of confirm_large_change so an override that
    // actually bypassed it can be logged.
    const gateLoosening =
      isStrategyLooseningChange(oldTargetCpaMicros, targetCpaMicros, currentStrategy, resolvedStrategy) ||
      isStrategyLooseningChange(oldTargetRoas, updates.target_roas, currentStrategy, resolvedStrategy);
    const gateOverCeiling =
      exceedsMagnitudeCeiling(oldTargetCpaMicros, targetCpaMicros) ||
      exceedsMagnitudeCeiling(oldTargetRoas, updates.target_roas);
    const biddingOverride = updates.confirm_large_change === true && (gateLoosening || gateOverCeiling);
    if (biddingOverride && !(typeof updates.reason === "string" && updates.reason.trim().length > 0)) {
      throw new Error(
        `Bidding change on campaign ${campaignId} (${current.campaign.name}) needs an override, and ` +
        `confirm_large_change was passed without a reason: add a non-empty reason string to proceed.`
      );
    }

    if (!updates.confirm_large_change) {
      const looseningCpa = isStrategyLooseningChange(
        oldTargetCpaMicros, targetCpaMicros, currentStrategy, resolvedStrategy
      );
      const looseningRoas = isStrategyLooseningChange(
        oldTargetRoas, updates.target_roas, currentStrategy, resolvedStrategy
      );
      const cpaOverCeiling = exceedsMagnitudeCeiling(oldTargetCpaMicros, targetCpaMicros);
      const roasOverCeiling = exceedsMagnitudeCeiling(oldTargetRoas, updates.target_roas);

      if (looseningCpa || looseningRoas) {
        throw new Error(
          `Bidding change on campaign ${campaignId} (${current.campaign.name}) removes an ` +
          `existing target or switches off a target-based strategy (${currentStrategy} -> ` +
          `${resolvedStrategy}) — this is a "loosening" change with no percentage delta to ` +
          `measure, and is the exact class of change (silent target/portfolio detach) that ` +
          `caused a real incident. Pass confirm_large_change: true to proceed anyway.`
        );
      }
      if (cpaOverCeiling || roasOverCeiling) {
        const deltaPct = cpaOverCeiling
          ? computeMagnitudeDeltaPct(oldTargetCpaMicros, targetCpaMicros)
          : computeMagnitudeDeltaPct(oldTargetRoas, updates.target_roas);
        throw new Error(
          `Bidding change on campaign ${campaignId} (${current.campaign.name}) implies a ` +
          `${deltaPct! >= 0 ? "+" : ""}${deltaPct!.toFixed(0)}% target change, exceeding the ` +
          `${DEFAULT_MAGNITUDE_CEILING_PCT}% learning-phase-safe ceiling — learning phase reset ` +
          `risk. Pass confirm_large_change: true to proceed anyway.`
        );
      }
    }

    const campaignUpdate = buildBiddingCampaignUpdate(resolvedStrategy, {
      resourceName: `customers/${cleanId}/campaigns/${campaignId}`,
      targetCpaMicros,
      targetRoas: updates.target_roas,
      cpcBidCeilingMicros: updates.cpc_bid_ceiling_dollars !== undefined
        ? Math.round(updates.cpc_bid_ceiling_dollars * 1_000_000)
        : undefined,
    });

    await withResilience(
      () => customer.campaigns.update([campaignUpdate]),
      "updateCampaignBidding.update"
    );
    const audit_label = await this.autoLabelCreated(customerId, [`customers/${cleanId}/campaigns/${campaignId}`], "campaign");
    const change_log = await this.captureBidChange(cleanId, campaignId, current.campaign.name, currentStrategy, resolvedStrategy, {
      oldCpaMicros: oldTargetCpaMicros,
      oldRoas: oldTargetRoas,
      campaignUpdate,
    });

    let overrideLogResult: Record<string, unknown> = {};
    if (biddingOverride) {
      const describe = (strategy: string, cpaMicros: number | undefined | null, roas: number | undefined | null) => {
        const parts = [strategy];
        if (typeof cpaMicros === "number" && cpaMicros > 0) parts.push(formatDollarsFromMicros(cpaMicros));
        if (typeof roas === "number" && roas > 0) parts.push(`tROAS ${roas}`);
        return parts.join(" ");
      };
      const pct =
        computeMagnitudeDeltaPct(oldTargetCpaMicros, targetCpaMicros) ??
        computeMagnitudeDeltaPct(oldTargetRoas, updates.target_roas);
      overrideLogResult = {
        large_change_override: true,
        override_log: await recordOverride(
          {
            tool: "google_ads_update_campaign_bidding",
            entity: `campaign "${current.campaign.name}" (id ${campaignId})`,
            old: describe(currentStrategy, oldTargetCpaMicros, oldTargetRoas),
            new: describe(resolvedStrategy, targetCpaMicros, updates.target_roas),
            change_pct: pct,
            reason: updates.reason ?? null,
          },
          updates.overrideLog
        ),
      };
    }

    return {
      ...overrideLogResult,
      change_log,
      campaign_id: campaignId,
      campaign_name: current.campaign.name,
      previous_strategy: currentStrategy,
      new_strategy: resolvedStrategy,
      target_cpa_dollars: updates.target_cpa_dollars,
      target_roas: updates.target_roas,
      audit_label,
    };
  }

  // Set a campaign's Selective Optimization conversion actions. Full-array
  // replace, not additive — the conversion_action_ids list passed in entirely
  // replaces campaign.selective_optimization.conversion_actions.
  async updateCampaignSelectiveOptimization(
    customerId: string,
    campaignId: string,
    conversionActionIds: string[],
    opts: { expected_old?: string[] } = {}
  ) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");

    if (opts.expected_old !== undefined) {
      const [row] = await withResilience(
        () =>
          customer.query(`
            SELECT campaign.id, campaign.name, campaign.selective_optimization.conversion_actions
            FROM campaign
            WHERE campaign.id = ${sanitizeNumericId(campaignId)}
          `),
        "updateCampaignSelectiveOptimization.expectedOld"
      );
      if (!row?.campaign) throw new Error(`Campaign ${campaignId} not found`);
      const liveIds = (row.campaign.selective_optimization?.conversion_actions ?? []).map(idOf);
      assertExpectedOld("google_ads_update_campaign_selective_optimization", `campaign "${row.campaign.name}" (id ${campaignId})`, [
        { field: "conversion_action_ids", expected: opts.expected_old.map(idOf), current: liveIds, kind: "set" },
      ]);
    }

    const campaignUpdate = {
      resource_name: `customers/${cleanId}/campaigns/${campaignId}`,
      selective_optimization: {
        conversion_actions: conversionActionIds.map(
          (id) => `customers/${cleanId}/conversionActions/${id}`
        ),
      },
    };

    await withResilience(
      () => customer.campaigns.update([campaignUpdate]),
      "updateCampaignSelectiveOptimization.update"
    );
    const audit_label = await this.autoLabelCreated(customerId, [campaignUpdate.resource_name], "campaign");

    return {
      campaign_id: campaignId,
      conversion_action_ids: conversionActionIds,
      audit_label,
    };
  }

  // Update campaign ad rotation (ad_serving_optimization_status). ROTATE
  // self-reverts to OPTIMIZE after ~90 days (Google-managed); ROTATE_INDEFINITELY
  // does not. Caller must pass an explicit mode — no default, so ROTATE_INDEFINITELY
  // can never be applied by omission.
  async updateCampaignAdRotation(customerId: string, campaignId: string, mode: string, opts: { expected_old?: string } = {}) {
    campaignId = requireNumericId(campaignId, "campaign_id");
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");
    const resourceName = `customers/${cleanId}/campaigns/${campaignId}`;

    const [current] = await withResilience(
      () =>
        customer.query(`
          SELECT campaign.id, campaign.name, campaign.ad_serving_optimization_status
          FROM campaign
          WHERE campaign.id = ${campaignId}
        `),
      "updateCampaignAdRotation.query"
    );

    if (!current?.campaign?.name) {
      throw new Error(`Campaign ${campaignId} not found`);
    }

    const previousEnum = current.campaign.ad_serving_optimization_status as number;
    const previousMode = AD_SERVING_OPTIMIZATION_STATUS_ENUM_TO_NAME[previousEnum] || "UNKNOWN";

    assertExpectedOld("google_ads_update_campaign_ad_rotation", `campaign "${current.campaign.name}" (id ${campaignId})`, [
      { field: "mode", expected: opts.expected_old, current: previousMode, kind: "exact" },
    ]);

    const campaignUpdate = buildAdRotationCampaignUpdate(resourceName, mode);

    await withResilience(
      () => customer.campaigns.update([campaignUpdate]),
      "updateCampaignAdRotation.update"
    );
    const audit_label = await this.autoLabelCreated(customerId, [resourceName], "campaign");

    return {
      campaign_id: campaignId,
      campaign_name: current.campaign.name,
      previous_mode: previousMode,
      new_mode: mode,
      audit_label,
    };
  }

  // Set one or more campaigns' geo_target_type_setting.positive_geo_target_type
  // (PRESENCE vs PRESENCE_OR_INTEREST). Applies the same mode to every
  // campaign_id in one mutate call. If a label is passed, it's applied to
  // every one of those campaigns as part of the same call.
  async updateCampaignGeoTargetType(
    customerId: string,
    campaignIds: string[],
    mode: string,
    label?: string,
    opts: { expected_old?: string } = {}
  ) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");
    const resourceNames = campaignIds.map((id) => `customers/${cleanId}/campaigns/${id}`);

    if (opts.expected_old !== undefined) {
      const wanted = new Set(campaignIds.map((id) => sanitizeNumericId(id)));
      const rows = await withResilience(
        () =>
          customer.query(`
            SELECT campaign.id, campaign.name, campaign.geo_target_type_setting.positive_geo_target_type
            FROM campaign
            WHERE campaign.id IN (${[...wanted].join(",")})
          `),
        "updateCampaignGeoTargetType.expectedOld"
      );
      const enumToName: Record<number, string> = Object.fromEntries(
        Object.entries(POSITIVE_GEO_TARGET_TYPE).map(([k, v]) => [v, k])
      );
      const fields: ExpectedOldField[] = (rows as any[])
        .filter((r) => wanted.has(String(r.campaign?.id)))
        .map((r) => {
          const raw = r.campaign?.geo_target_type_setting?.positive_geo_target_type;
          return {
            field: `"${r.campaign?.name}" (id ${r.campaign?.id}).mode`,
            expected: opts.expected_old,
            current: typeof raw === "number" ? enumToName[raw] ?? `UNKNOWN(${raw})` : raw,
            kind: "exact" as const,
          };
        });
      assertExpectedOld("google_ads_update_campaign_geo_target_type", `${fields.length} campaign(s)`, fields);
    }
    const operations = buildGeoTargetTypeCampaignUpdates(resourceNames, mode);

    await withResilience(
      () => customer.campaigns.update(operations),
      "updateCampaignGeoTargetType.update"
    );

    const auditLabel = await this.autoLabelCreated(customerId, resourceNames, "campaign");
    await this.applyCustomLabels(customerId, resourceNames, "campaign", label ? [label] : undefined);

    return {
      campaign_ids: campaignIds,
      mode,
      audit_label: auditLabel,
      label_applied: label ?? null,
    };
  }

  // Set the last serving day (Campaign.end_date_time, 23:59:59 customer time)
  // on one or more existing campaigns. Reads every campaign first: an unknown
  // id or an expected_old mismatch refuses with no write. dry_run returns the
  // names with current -> new and writes nothing. Applies the auto
  // claude-MM-DD-YY label plus any `label`, then reads back.
  async updateCampaignEndDate(
    customerId: string,
    campaignIds: string[],
    endDate: string,
    label?: string,
    opts: { expected_old?: string; dry_run?: boolean } & WriteGuardOpts = {}
  ) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");
    const ids = campaignIds.map((id) => sanitizeNumericId(id));
    const resourceNames = ids.map((id) => `customers/${cleanId}/campaigns/${id}`);
    // Validate the date before any read or write.
    const operations = buildCampaignEndDateUpdates(resourceNames, endDate);
    const newEnd = operations[0]?.end_date_time;

    const read = async (tag: string) => {
      const rows = await withResilience(
        () =>
          customer.query(`
            SELECT campaign.id, campaign.name, campaign.status, campaign.end_date_time,
                   campaign.advertising_channel_type
            FROM campaign
            WHERE campaign.id IN (${ids.join(",")})
          `),
        `updateCampaignEndDate.${tag}`
      );
      const byId = new Map<string, any>();
      for (const r of rows as any[]) byId.set(String(r.campaign?.id), r.campaign);
      return byId;
    };

    const before = await read("read");
    const missing = ids.filter((id) => !before.has(id));
    if (missing.length) {
      throw new Error(`google_ads_update_campaign_end_date: campaign id(s) not found in ${cleanId}: ${missing.join(", ")}. No write was made.`);
    }
    // Google refuses every campaign-level mutate on the VIDEO channel
    // (MUTATE_NOT_ALLOWED), so refuse here, in dry run and apply alike, rather
    // than preview a call that can only fail.
    const isVideo = (t: unknown) => t === enums.AdvertisingChannelType.VIDEO || t === "VIDEO";
    const video = ids.filter((id) => isVideo(before.get(id).advertising_channel_type));
    if (video.length) {
      const names = video.map((id) => `"${before.get(id).name}" (id ${id})`).join(", ");
      throw new Error(
        `google_ads_update_campaign_end_date: VIDEO campaigns can't be changed through the API (MUTATE_NOT_ALLOWED): ${names}. ` +
          "Set their end date in the Google Ads UI. No write was made."
      );
    }
    if (opts.expected_old !== undefined) {
      const fields: ExpectedOldField[] = ids.map((id) => ({
        field: `"${before.get(id).name}" (id ${id}).end_date`,
        expected: opts.expected_old,
        current: normalizeEndDate(before.get(id).end_date_time),
        kind: "exact" as const,
      }));
      assertExpectedOld("google_ads_update_campaign_end_date", `${fields.length} campaign(s)`, fields);
    }

    // Each campaign's timeframe token must agree with the NEW end date.
    const guard = await this.runWriteGuard(
      customerId,
      "google_ads_update_campaign_end_date",
      `${ids.length} campaign(s), end date ${endDate}`,
      (policy) => {
        const checked = new Set<string>();
        const findings: string[] = [];
        for (const id of ids) {
          const name = String(before.get(id).name ?? "");
          const r = this.nameGuardFindings(policy, name, flightEndFromGoogle(newEnd), { length: false });
          r.checked.forEach((c) => checked.add(c));
          findings.push(...r.findings.map((f) => `campaign "${name}" (id ${id}): ${f}`));
        }
        return { checked: [...checked], findings };
      },
      opts,
      !opts.dry_run
    );

    const statusName = (raw: any) =>
      typeof raw === "number" ? (enums.CampaignStatus as any)[raw] ?? `UNKNOWN(${raw})` : raw;

    if (opts.dry_run) {
      return {
        dry_run: true as const,
        end_date_time: newEnd,
        label: label ?? null,
        write_guards: guard.report,
        campaigns: ids.map((id) => ({
          id,
          name: before.get(id).name,
          status: statusName(before.get(id).status),
          current_end: normalizeEndDate(before.get(id).end_date_time),
          new_end: newEnd,
        })),
      };
    }

    await withResilience(() => customer.campaigns.update(operations), "updateCampaignEndDate.update");
    const overrideLog = await guard.logOverride();
    await this.autoLabelCreated(customerId, resourceNames, "campaign");
    await this.applyCustomLabels(customerId, resourceNames, "campaign", label ? [label] : undefined);

    const after = await read("readBack");
    const campaigns = ids.map((id) => ({
      id,
      name: before.get(id).name,
      status: statusName(after.get(id)?.status ?? before.get(id).status),
      before: normalizeEndDate(before.get(id).end_date_time),
      after: after.get(id)?.end_date_time || "NONE",
    }));
    const mismatched = campaigns.filter((c) => c.after !== newEnd).map((c) => c.id);
    return {
      dry_run: false as const,
      end_date_time: newEnd,
      label_applied: label ?? null,
      all_match: mismatched.length === 0,
      mismatched,
      campaigns,
      write_guards: guard.report,
      ...overrideLog,
    };
  }

  // Set campaign network_settings.target_search_network (search partners) and/or
  // target_content_network (Display Network) on SEARCH campaigns. Writes only the
  // leaves given; the whole message is never sent (it would wipe
  // target_google_search). Refuses non-SEARCH campaigns, applies the auto
  // claude-MM-DD-YY campaign label, and any extra `label`.
  async updateCampaignNetworkSettings(
    customerId: string,
    campaignIds: string[],
    settings: NetworkSettingsInput,
    label?: string,
    opts: { expected_old?: NetworkSettingsInput } = {}
  ) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");
    const resourceNames = campaignIds.map((id) => `customers/${cleanId}/campaigns/${sanitizeNumericId(id)}`);
    // Validate the payload before any read or write.
    const operations = buildNetworkSettingsCampaignUpdates(resourceNames, settings);

    const wanted = new Set(campaignIds.map((id) => sanitizeNumericId(id)));
    const rows = await withResilience(
      () =>
        customer.query(`
          SELECT campaign.id, campaign.name, campaign.advertising_channel_type,
                 campaign.network_settings.target_search_network,
                 campaign.network_settings.target_content_network
          FROM campaign
          WHERE campaign.id IN (${[...wanted].join(",")})
        `),
      "updateCampaignNetworkSettings.read"
    );
    const found = (rows as any[]).filter((r) => wanted.has(String(r.campaign?.id)));
    const missing = [...wanted].filter((id) => !found.some((r) => String(r.campaign?.id) === id));
    if (missing.length > 0) {
      throw new Error(`Campaign ID(s) not found in customer ${customerId}: ${missing.join(", ")}`);
    }
    const notSearch = found.filter((r) => {
      const t = r.campaign?.advertising_channel_type;
      return !(t === 2 || t === "SEARCH");
    });
    if (notSearch.length > 0) {
      throw new Error(
        `google_ads_update_campaign_network_settings only supports SEARCH campaigns. Not SEARCH: ` +
          notSearch.map((r) => `"${r.campaign?.name}" (id ${r.campaign?.id}, type ${r.campaign?.advertising_channel_type})`).join(", ")
      );
    }

    if (opts.expected_old !== undefined) {
      const fields: ExpectedOldField[] = [];
      for (const r of found) {
        const ns = r.campaign?.network_settings ?? {};
        const nm = `"${r.campaign?.name}" (id ${r.campaign?.id})`;
        const eo = opts.expected_old;
        if (eo.search_partners !== undefined) {
          fields.push({ field: `${nm}.search_partners`, expected: String(eo.search_partners), current: String(!!ns.target_search_network), kind: "exact" });
        }
        if (eo.display_network !== undefined) {
          fields.push({ field: `${nm}.display_network`, expected: String(eo.display_network), current: String(!!ns.target_content_network), kind: "exact" });
        }
      }
      assertExpectedOld("google_ads_update_campaign_network_settings", `${found.length} campaign(s)`, fields);
    }

    await withResilience(
      () => customer.campaigns.update(operations),
      "updateCampaignNetworkSettings.update"
    );

    await this.autoLabelCreated(customerId, resourceNames, "campaign");
    await this.applyCustomLabels(customerId, resourceNames, "campaign", label ? [label] : undefined);

    return {
      campaign_ids: campaignIds,
      applied: settings,
      label_applied: label ?? null,
    };
  }

  /** Name, status and audience targeting setting of each campaign, keyed by id; throws when one is missing. */
  private async readCampaignAudienceState(customerId: string, ids: string[], operation: string) {
    const customer = this.getCustomer(customerId);
    const rows = (await withResilience(
      () =>
        customer.query(`
          SELECT campaign.id, campaign.name, campaign.status,
                 campaign.targeting_setting.target_restrictions
          FROM campaign
          WHERE campaign.id IN (${ids.join(",")})
        `),
      operation
    )) as any[];
    const out = new Map<
      string,
      { name: string; status: string; mode: CurrentAudienceMode; others: ReturnType<typeof describeRestrictions> }
    >();
    for (const r of rows) {
      const c = r.campaign ?? {};
      const restrictions = c.targeting_setting?.target_restrictions;
      out.set(String(c.id), {
        name: String(c.name ?? ""),
        status: typeof c.status === "number" ? enums.CampaignStatus[c.status] ?? `UNKNOWN(${c.status})` : String(c.status ?? ""),
        mode: audienceModeOf(restrictions),
        others: describeRestrictions(restrictions).filter((x) => x.targeting_dimension !== "AUDIENCE"),
      });
    }
    const missing = ids.filter((id) => !out.has(id));
    if (missing.length > 0) throw new Error(`Campaign ID(s) not found in customer ${customerId}: ${missing.join(", ")}`);
    return out;
  }

  /** Deduped numeric campaign ids; refuses an empty or malformed list. */
  private campaignIdList(campaignIds: unknown): string[] {
    if (!Array.isArray(campaignIds) || campaignIds.length === 0) throw new Error("campaign_ids is required.");
    return [...new Set(campaignIds.map((id) => requireNumericId(id, "campaign_ids[]")))];
  }

  // Switch campaigns' audiences between OBSERVATION and TARGETING. Only the
  // AUDIENCE restriction is written (see campaignAudience.ts); campaigns already
  // in `mode` are neither written nor labeled.
  async updateCampaignAudienceMode(
    customerId: string,
    campaignIds: string[],
    mode: AudienceMode,
    opts: { expected_old?: CurrentAudienceMode; dry_run?: boolean } = {}
  ) {
    const cleanId = customerId.replace(/-/g, "");
    const ids = this.campaignIdList(campaignIds);
    const rn = (id: string) => `customers/${cleanId}/campaigns/${id}`;
    // Validates `mode` before any read.
    const operations = new Map(ids.map((id) => [id, buildAudienceModeUpdate(rn(id), mode)]));
    const before = await this.readCampaignAudienceState(customerId, ids, "updateCampaignAudienceMode.read");

    if (opts.expected_old !== undefined) {
      assertExpectedOld(
        "google_ads_update_campaign_audience_mode",
        `${ids.length} campaign(s)`,
        ids.map((id) => ({
          field: `"${before.get(id)!.name}" (id ${id}).mode`,
          expected: opts.expected_old,
          current: before.get(id)!.mode,
          kind: "exact" as const,
        }))
      );
    }

    const changing = ids.filter((id) => before.get(id)!.mode !== mode);
    const warning =
      mode === "TARGETING" && changing.length > 0
        ? { warning: "TARGETING restricts each campaign's delivery to the audiences attached to it." }
        : {};

    if (opts.dry_run) {
      return {
        dry_run: true as const,
        mode,
        label: this.todayClaudeLabel(),
        ...warning,
        campaigns: ids.map((id) => {
          const b = before.get(id)!;
          return {
            id,
            name: b.name,
            status: b.status,
            current_mode: b.mode,
            new_mode: mode,
            will_change: b.mode !== mode,
            other_restrictions_kept: b.others,
          };
        }),
      };
    }

    let audit_label: string | null = null;
    let after = before;
    if (changing.length > 0) {
      const customer = this.getCustomer(customerId);
      await withResilience(
        () => customer.campaigns.update(changing.map((id) => operations.get(id)!) as any),
        "updateCampaignAudienceMode.update"
      );
      audit_label = await this.labelParentsOnce(customerId, changing.map(rn), "campaign");
      after = await this.readCampaignAudienceState(customerId, ids, "updateCampaignAudienceMode.readBack");
    }

    // Google may return the list in another order; compare as sets.
    const key = (list: Array<{ targeting_dimension: string; bid_only: boolean }>) =>
      list.map((r) => `${r.targeting_dimension}=${r.bid_only}`).sort().join(",");
    const campaigns = ids.map((id) => ({
      id,
      name: before.get(id)!.name,
      status: before.get(id)!.status,
      before: before.get(id)!.mode,
      after: after.get(id)!.mode,
      other_restrictions_unchanged: key(before.get(id)!.others) === key(after.get(id)!.others),
    }));
    return {
      dry_run: false as const,
      mode,
      audit_label,
      ...(changing.length === 0 ? { audit_label_note: "Every campaign was already in this mode: nothing was written or labeled." } : {}),
      ...warning,
      all_match: campaigns.every((c) => c.after === mode && c.other_restrictions_unchanged),
      campaigns,
    };
  }

  // Attach a user list to campaigns, or exclude it (`negative`). A positive
  // attach restricts delivery to the list unless the campaign's AUDIENCE entry
  // is in Observation, so it is refused on any other campaign unless
  // accept_restricted_delivery is true.
  async attachCampaignUserList(
    customerId: string,
    campaignIds: string[],
    userListId: string,
    opts: WriteGuardOpts & { negative?: boolean; accept_restricted_delivery?: boolean; dry_run?: boolean } = {}
  ) {
    const tool = "google_ads_attach_campaign_user_list";
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");
    const ids = this.campaignIdList(campaignIds);
    const listId = requireNumericId(userListId, "user_list_id");
    const listRN = `customers/${cleanId}/userLists/${listId}`;
    const negative = opts.negative === true;
    const wanted = negative ? "EXCLUDED" : "ATTACHED";
    const rn = (id: string) => `customers/${cleanId}/campaigns/${id}`;

    const lists = await this.userListRefs(customerId, [listId]);
    if (lists.length === 0) throw new Error(`User list ${listId} not found in customer ${customerId}. No write was made.`);
    const userList = { id: listId, name: lists[0].name };

    const state = await this.readCampaignAudienceState(customerId, ids, "attachCampaignUserList.read");
    const readAttached = async (operation: string): Promise<Map<string, "ATTACHED" | "EXCLUDED">> => {
      const rows = (await withResilience(
        () =>
          customer.query(`
            SELECT campaign.id, campaign_criterion.user_list.user_list, campaign_criterion.negative
            FROM campaign_criterion
            WHERE campaign.id IN (${ids.join(",")})
              AND campaign_criterion.type = USER_LIST
              AND campaign_criterion.status != REMOVED
          `),
        operation
      )) as any[];
      return new Map(
        rows
          .filter((r) => String(r.campaign_criterion?.user_list?.user_list) === listRN)
          .map((r) => [String(r.campaign?.id), r.campaign_criterion?.negative ? "EXCLUDED" : "ATTACHED"])
      );
    };
    const before = await readAttached("attachCampaignUserList.criteria");
    const label = (id: string) => `"${state.get(id)!.name}" (id ${id})`;

    const changing = ids.filter((id) => before.get(id) !== wanted);
    const refusals: string[] = [];
    const opposite = changing.filter((id) => before.has(id));
    if (opposite.length > 0) {
      refusals.push(
        `the list is already ${before.get(opposite[0])} on ${opposite.map(label).join(", ")}; remove that criterion first`
      );
    }
    const restricting = negative ? [] : changing.filter((id) => state.get(id)!.mode !== "OBSERVATION");
    if (restricting.length > 0 && opts.accept_restricted_delivery !== true) {
      refusals.push(
        `a positive attach would restrict delivery to the list on ` +
          restricting.map((id) => `${label(id)}, audience mode ${state.get(id)!.mode}`).join("; ") +
          `. Set OBSERVATION first with google_ads_update_campaign_audience_mode, or pass accept_restricted_delivery: true`
      );
    }
    const refusal = refusals.length ? `${tool}: refused, ${refusals.join("; also ")}. No write was made.` : null;
    if (refusal && !opts.dry_run) throw new Error(refusal);

    // RTG token check, as in attachUserListAudience. An exclusion adds no targeted list.
    const guard = await this.runWriteGuard(
      customerId,
      tool,
      `user list "${userList.name}" (id ${listId}) on ${changing.length} campaign(s)`,
      (policy) =>
        negative
          ? { checked: [], findings: [] }
          : this.rtgCampaignFindings(customerId, policy, new Map(changing.map((id) => [id, state.get(id)!.name])), lists),
      opts,
      !opts.dry_run
    );

    const base = (id: string) => ({ id, name: state.get(id)!.name, status: state.get(id)!.status, audience_mode: state.get(id)!.mode });
    if (opts.dry_run) {
      return {
        dry_run: true as const,
        user_list: userList,
        negative,
        label: this.todayClaudeLabel(),
        ...(refusal ? { would_refuse: refusal } : {}),
        write_guards: guard.report,
        campaigns: ids.map((id) => ({
          ...base(id),
          current: before.get(id) ?? "NOT_ATTACHED",
          new: wanted,
          will_change: before.get(id) !== wanted,
        })),
      };
    }

    let audit_label: string | null = null;
    let overrideLog: { override_log?: unknown } = {};
    let after = before;
    if (changing.length > 0) {
      await withResilience(
        () => customer.campaignCriteria.create(changing.map((id) => buildCampaignUserListCriterion(rn(id), listRN, negative)) as any),
        "attachCampaignUserList.create"
      );
      overrideLog = await guard.logOverride();
      audit_label = await this.labelParentsOnce(customerId, changing.map(rn), "campaign");
      after = await readAttached("attachCampaignUserList.readBack");
    }
    const campaigns = ids.map((id) => ({
      ...base(id),
      before: before.get(id) ?? "NOT_ATTACHED",
      after: after.get(id) ?? "NOT_ATTACHED",
      changed: before.get(id) !== wanted,
    }));
    return {
      dry_run: false as const,
      user_list: userList,
      negative,
      audit_label,
      audit_label_note:
        changing.length === 0
          ? "Every campaign already had this list: nothing was written or labeled."
          : PARENT_LABEL_NOTE.campaignCriterion,
      write_guards: guard.report,
      ...overrideLog,
      all_match: campaigns.every((c) => c.after === wanted),
      campaigns,
    };
  }

  // ---------------------------------------------------------------------------
  // Video / YouTube targeting (builders in videoTargeting.ts). Every method
  // takes { dry_run, validate_only }: dry_run reads only and returns the plan;
  // validate_only sends the mutate with validate_only set (Google checks it,
  // nothing changes). Mutates are all-or-nothing (no partial_failure).
  // ---------------------------------------------------------------------------

  private async readCampaignNames(customerId: string, campaignIds: string[]) {
    const customer = this.getCustomer(customerId);
    const ids = [...new Set(campaignIds.map((id) => sanitizeNumericId(id)))];
    const rows = await withResilience(
      () => customer.query(`
        SELECT campaign.id, campaign.name, campaign.advertising_channel_type, campaign.status
        FROM campaign WHERE campaign.id IN (${ids.join(",")})`),
      "videoTargeting.readCampaigns"
    );
    const byId = new Map<string, any>((rows as any[]).map((r) => [String(r.campaign?.id), r.campaign]));
    const missing = ids.filter((id) => !byId.has(id));
    if (missing.length) throw new Error(`Campaign ID(s) not found in customer ${customerId}: ${missing.join(", ")}`);
    return { ids, byId };
  }

  async setCampaignLanguages(
    customerId: string,
    campaignIds: string[],
    languages: string[],
    opts: { expected_old?: string[]; dry_run?: boolean; validate_only?: boolean } = {}
  ) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");
    const wanted = resolveLanguageCodes(languages);
    const { ids, byId } = await this.readCampaignNames(customerId, campaignIds);
    const rows = await withResilience(
      () => customer.query(`
        SELECT campaign.id, campaign_criterion.resource_name, campaign_criterion.language.language_constant
        FROM campaign_criterion
        WHERE campaign_criterion.type = 'LANGUAGE' AND campaign.id IN (${ids.join(",")})`),
      "setCampaignLanguages.read"
    );
    const existingBy = new Map<string, ExistingLanguageCriterion[]>();
    for (const r of rows as any[]) {
      const id = String(r.campaign?.id);
      const list = existingBy.get(id) ?? [];
      list.push({ resource_name: r.campaign_criterion?.resource_name, language_constant: r.campaign_criterion?.language?.language_constant });
      existingBy.set(id, list);
    }
    if (opts.expected_old !== undefined) {
      const expected = [...resolveLanguageCodes(opts.expected_old)].sort().join(",");
      const fields: ExpectedOldField[] = ids.map((id) => ({
        field: `"${byId.get(id)?.name}" (id ${id}).languages`,
        expected,
        current: (existingBy.get(id) ?? []).map((e) => e.language_constant).sort().join(",") || "(all languages)",
        kind: "exact" as const,
      }));
      assertExpectedOld("google_ads_set_campaign_languages", `${ids.length} campaign(s)`, fields);
    }
    const plans = ids.map((id) => ({
      id,
      name: byId.get(id)?.name,
      current: (existingBy.get(id) ?? []).map((e) => e.language_constant),
      ...planLanguageChanges(`customers/${cleanId}/campaigns/${id}`, existingBy.get(id) ?? [], wanted),
    }));
    const summary = plans.map((p) => ({
      campaign: `${p.name} (id ${p.id})`,
      current: p.current.length ? p.current : ["(all languages)"],
      add: p.create.map((c) => c.language.language_constant),
      remove_criteria: p.remove,
    }));
    if (opts.dry_run) return { dry_run: true, target: wanted, plans: summary };

    const creates = plans.flatMap((p) => p.create);
    const removes = plans.flatMap((p) => p.remove);
    const mo = { validate_only: !!opts.validate_only, partial_failure: false };
    // Create before remove so a campaign never passes through "no languages" (= all).
    if (creates.length) await withResilience(() => (customer.campaignCriteria as any).create(creates, mo), "setCampaignLanguages.create");
    if (removes.length) await withResilience(() => (customer.campaignCriteria as any).remove(removes, mo), "setCampaignLanguages.remove");
    if (opts.validate_only) return { validate_only: true, passed: true, target: wanted, plans: summary };

    const changed = plans.filter((p) => p.create.length || p.remove.length).map((p) => `customers/${cleanId}/campaigns/${p.id}`);
    const label = await this.autoLabelCreated(customerId, changed, "campaign");
    const after = await withResilience(
      () => customer.query(`
        SELECT campaign.id, campaign_criterion.language.language_constant FROM campaign_criterion
        WHERE campaign_criterion.type = 'LANGUAGE' AND campaign.id IN (${ids.join(",")})`),
      "setCampaignLanguages.readBack"
    );
    const readBack: Record<string, string[]> = {};
    for (const r of after as any[]) {
      const k = `${byId.get(String(r.campaign?.id))?.name} (id ${r.campaign?.id})`;
      (readBack[k] ??= []).push(r.campaign_criterion?.language?.language_constant);
    }
    return { target: wanted, plans: summary, label_applied: label, read_back: readBack };
  }

  async addYouTubeChannelExclusions(
    customerId: string,
    level: "account" | "campaign",
    channelIds: string[],
    campaignIds: string[] = [],
    opts: { dry_run?: boolean; validate_only?: boolean } = {}
  ) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");
    channelIds.forEach((c) => normalizeChannelId(c)); // validate before any read
    const mo = { validate_only: !!opts.validate_only, partial_failure: false };

    if (level === "account") {
      const rows = await withResilience(
        () => customer.query(`
          SELECT customer_negative_criterion.youtube_channel.channel_id FROM customer_negative_criterion
          WHERE customer_negative_criterion.type = 'YOUTUBE_CHANNEL'`),
        "addYouTubeChannelExclusions.readAccount"
      );
      const existing = (rows as any[]).map((r) => r.customer_negative_criterion?.youtube_channel?.channel_id).filter(Boolean);
      const ops = buildYouTubeChannelExclusions({ level: "account" }, channelIds, existing);
      const plan = { level, add: ops.map((o) => o.youtube_channel.channel_id), already_excluded: channelIds.length - ops.length };
      if (opts.dry_run) return { dry_run: true, ...plan };
      if (ops.length) await withResilience(() => (customer as any).customerNegativeCriteria.create(ops, mo), "addYouTubeChannelExclusions.createAccount");
      return { ...(opts.validate_only ? { validate_only: true, passed: true } : {}), ...plan, label_applied: null };
    }

    if (!campaignIds.length) throw new Error("level \"campaign\" requires campaign_ids.");
    const { ids, byId } = await this.readCampaignNames(customerId, campaignIds);
    const rows = await withResilience(
      () => customer.query(`
        SELECT campaign.id, campaign_criterion.youtube_channel.channel_id FROM campaign_criterion
        WHERE campaign_criterion.type = 'YOUTUBE_CHANNEL' AND campaign_criterion.negative = TRUE
          AND campaign.id IN (${ids.join(",")})`),
      "addYouTubeChannelExclusions.readCampaign"
    );
    const existingBy = new Map<string, string[]>();
    for (const r of rows as any[]) {
      const id = String(r.campaign?.id);
      existingBy.set(id, [...(existingBy.get(id) ?? []), r.campaign_criterion?.youtube_channel?.channel_id]);
    }
    const perCampaign = ids.map((id) => ({
      id,
      ops: buildYouTubeChannelExclusions({ level: "campaign", campaign: `customers/${cleanId}/campaigns/${id}` }, channelIds, existingBy.get(id) ?? []),
    }));
    const plan = {
      level,
      campaigns: perCampaign.map((p) => ({ campaign: `${byId.get(p.id)?.name} (id ${p.id})`, add: p.ops.map((o) => o.youtube_channel.channel_id) })),
    };
    if (opts.dry_run) return { dry_run: true, ...plan };
    const ops = perCampaign.flatMap((p) => p.ops);
    if (ops.length) await withResilience(() => (customer.campaignCriteria as any).create(ops, mo), "addYouTubeChannelExclusions.createCampaign");
    if (opts.validate_only) return { validate_only: true, passed: true, ...plan };
    const changed = perCampaign.filter((p) => p.ops.length).map((p) => `customers/${cleanId}/campaigns/${p.id}`);
    const label = await this.autoLabelCreated(customerId, changed, "campaign");
    return { ...plan, label_applied: label };
  }

  async addAdGroupTargeting(
    customerId: string,
    adGroupIds: string[],
    input: AdGroupTargetingInput,
    opts: { dry_run?: boolean; validate_only?: boolean } = {}
  ) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");
    const ids = [...new Set(adGroupIds.map((id) => sanitizeNumericId(id)))];
    buildAdGroupTargetingCriteria(`customers/${cleanId}/adGroups/0`, cleanId, input); // validate before any read
    const agRows = await withResilience(
      () => customer.query(`
        SELECT ad_group.id, ad_group.name, campaign.name, campaign.advertising_channel_type
        FROM ad_group WHERE ad_group.id IN (${ids.join(",")})`),
      "addAdGroupTargeting.readAdGroups"
    );
    const agBy = new Map<string, any>((agRows as any[]).map((r) => [String(r.ad_group?.id), r]));
    const missing = ids.filter((id) => !agBy.has(id));
    if (missing.length) throw new Error(`Ad group ID(s) not found in customer ${customerId}: ${missing.join(", ")}`);
    const crit = await withResilience(
      () => customer.query(`
        SELECT ad_group.id, ad_group_criterion.topic.topic_constant, ad_group_criterion.custom_audience.custom_audience
        FROM ad_group_criterion
        WHERE ad_group.id IN (${ids.join(",")}) AND ad_group_criterion.type IN ('TOPIC', 'CUSTOM_AUDIENCE')
          AND ad_group_criterion.status != 'REMOVED' AND ad_group_criterion.negative = FALSE`),
      "addAdGroupTargeting.readCriteria"
    );
    const have = new Set<string>();
    for (const r of crit as any[]) {
      const id = String(r.ad_group?.id);
      if (r.ad_group_criterion?.topic?.topic_constant) have.add(`${id}|${r.ad_group_criterion.topic.topic_constant}`);
      if (r.ad_group_criterion?.custom_audience?.custom_audience) have.add(`${id}|${r.ad_group_criterion.custom_audience.custom_audience}`);
    }
    const perAg = ids.map((id) => {
      const all = buildAdGroupTargetingCriteria(`customers/${cleanId}/adGroups/${id}`, cleanId, input);
      const ops = all.filter((o) => !have.has(`${id}|${o.topic?.topic_constant ?? o.custom_audience?.custom_audience}`));
      return { id, ops, skipped: all.length - ops.length };
    });
    const plan = perAg.map((p) => ({
      ad_group: `${agBy.get(p.id)?.ad_group?.name} (id ${p.id}) in ${agBy.get(p.id)?.campaign?.name}`,
      add: p.ops.map((o) => o.topic?.topic_constant ?? o.custom_audience?.custom_audience),
      already_present: p.skipped,
    }));
    if (opts.dry_run) return { dry_run: true, plans: plan };
    const ops = perAg.flatMap((p) => p.ops);
    const mo = { validate_only: !!opts.validate_only, partial_failure: false };
    let created: string[] = [];
    if (ops.length) {
      const res = await withResilience(() => (customer.adGroupCriteria as any).create(ops, mo), "addAdGroupTargeting.create");
      created = ((res as any)?.results ?? []).map((r: any) => r.resource_name).filter(Boolean);
    }
    if (opts.validate_only) return { validate_only: true, passed: true, plans: plan };
    const label = await this.autoLabelCreated(customerId, created, "keyword");
    return { plans: plan, created_criteria: created, label_applied: label };
  }

  async createCustomAudience(
    customerId: string,
    input: CustomAudienceInput,
    opts: { dry_run?: boolean; validate_only?: boolean } = {}
  ) {
    const customer = this.getCustomer(customerId);
    const payload = buildCustomAudience(input);
    if (opts.dry_run) return { dry_run: true, payload };
    const res = await withResilience(
      () => (customer as any).customAudiences.create([payload], { validate_only: !!opts.validate_only, partial_failure: false }),
      "createCustomAudience.create"
    );
    if (opts.validate_only) return { validate_only: true, passed: true, payload };
    const rn = (res as any)?.results?.[0]?.resource_name ?? null;
    return { resource_name: rn, custom_audience_id: rn ? rn.split("/").pop() : null, name: payload.name, members: payload.members.length };
  }

  async createLookalikeUserList(
    customerId: string,
    input: LookalikeInput,
    opts: { dry_run?: boolean; validate_only?: boolean } = {}
  ) {
    const customer = this.getCustomer(customerId);
    const payload = buildLookalikeUserList(customerId, input);
    if (opts.dry_run) return { dry_run: true, payload };
    const res = await withResilience(
      () => (customer as any).userLists.create([payload], { validate_only: !!opts.validate_only, partial_failure: false }),
      "createLookalikeUserList.create"
    );
    if (opts.validate_only) return { validate_only: true, passed: true, payload };
    const rn = (res as any)?.results?.[0]?.resource_name ?? null;
    let readBack: any = null;
    if (rn) {
      const id = sanitizeNumericId(rn.split("/").pop());
      const rows = await withResilience(
        () => customer.query(`
          SELECT user_list.id, user_list.name, user_list.lookalike_user_list.expansion_level,
                 user_list.lookalike_user_list.country_codes, user_list.size_for_display
          FROM user_list WHERE user_list.id = ${id}`),
        "createLookalikeUserList.readBack"
      );
      readBack = (rows as any[])[0]?.user_list ?? null;
    }
    return {
      resource_name: rn,
      user_list_id: rn ? rn.split("/").pop() : null,
      requested_expansion_level: input.expansion_level,
      read_back: readBack,
      note: "Size populates over ~24–48h; compare it with the source list before swapping it in.",
    };
  }

  async updateVideoInventory(
    customerId: string,
    campaignIds: string[],
    input: VideoInventoryInput,
    opts: { dry_run?: boolean; validate_only?: boolean } = {}
  ) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");
    const { ids, byId } = await this.readCampaignNames(customerId, campaignIds);
    const notVideo = ids.filter((id) => {
      const t = byId.get(id)?.advertising_channel_type;
      return !(t === 6 || t === "VIDEO");
    });
    if (notVideo.length) {
      throw new Error(`google_ads_update_video_inventory only supports VIDEO campaigns. Not VIDEO: ${notVideo.map((id) => `"${byId.get(id)?.name}" (id ${id})`).join(", ")}`);
    }
    const resourceNames = ids.map((id) => `customers/${cleanId}/campaigns/${id}`);
    const operations = resourceNames.map((rn) => buildVideoInventoryUpdate(rn, input));
    const plan = { campaigns: ids.map((id) => `${byId.get(id)?.name} (id ${id})`), set: operations[0].video_campaign_settings.video_ad_inventory_control };
    if (opts.dry_run) return { dry_run: true, ...plan };
    await withResilience(
      () => (customer.campaigns as any).update(operations, { validate_only: !!opts.validate_only, partial_failure: false }),
      "updateVideoInventory.update"
    );
    if (opts.validate_only) return { validate_only: true, passed: true, ...plan };
    const label = await this.autoLabelCreated(customerId, resourceNames, "campaign");
    const after = await withResilience(
      () => customer.query(`
        SELECT campaign.id, campaign.name, campaign.video_campaign_settings.video_ad_inventory_control.allow_shorts,
               campaign.video_campaign_settings.video_ad_inventory_control.allow_in_feed,
               campaign.video_campaign_settings.video_ad_inventory_control.allow_in_stream
        FROM campaign WHERE campaign.id IN (${ids.join(",")})`),
      "updateVideoInventory.readBack"
    );
    return {
      ...plan,
      label_applied: label,
      read_back: (after as any[]).map((r) => ({ campaign: `${r.campaign?.name} (id ${r.campaign?.id})`, ...r.campaign?.video_campaign_settings?.video_ad_inventory_control })),
    };
  }

  // Turn Recommendations > Auto-apply on (ENABLED) or off (PAUSED) per recommendation
  // type. Account-level; subscriptions carry no label surface. Reads current state
  // first; creates a missing subscription only when enabling.
  async updateRecommendationSubscriptions(
    customerId: string,
    types: string[],
    status: SubscriptionStatus,
    opts: { expected_old?: SubscriptionStatus; dry_run?: boolean } = {}
  ) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");
    types.forEach((t) => recommendationTypeEnum(t)); // validate before any read

    const rows = await withResilience(
      () =>
        customer.query(`
          SELECT recommendation_subscription.type, recommendation_subscription.status
          FROM recommendation_subscription
        `),
      "updateRecommendationSubscriptions.read"
    );
    const typeNames = (enums as any).RecommendationType;
    const statusName = (v: any): string => (typeof v === "number" ? (v === 2 ? "ENABLED" : v === 3 ? "PAUSED" : `UNKNOWN(${v})`) : String(v));
    const existing = new Map<number, string>();
    for (const r of rows as any[]) {
      const rt = r.recommendation_subscription?.type;
      const num = typeof rt === "number" ? rt : typeNames?.[rt];
      if (typeof num === "number") existing.set(num, statusName(r.recommendation_subscription?.status));
    }

    if (opts.expected_old !== undefined) {
      const fields: ExpectedOldField[] = types
        .filter((t) => existing.has(recommendationTypeEnum(t)))
        .map((t) => ({ field: `${t}.status`, expected: opts.expected_old, current: existing.get(recommendationTypeEnum(t)), kind: "exact" as const }));
      assertExpectedOld("google_ads_update_recommendation_subscriptions", `${fields.length} subscription(s)`, fields);
    }

    const plan = planRecommendationSubscriptionChanges(cleanId, types, status, existing);
    if (opts.dry_run) return { dry_run: true, plan };

    if (plan.updates.length > 0) {
      await withResilience(() => customer.recommendationSubscriptions.update(plan.updates as any), "updateRecommendationSubscriptions.update");
    }
    if (plan.creates.length > 0) {
      await withResilience(() => customer.recommendationSubscriptions.create(plan.creates as any), "updateRecommendationSubscriptions.create");
    }
    return { plan };
  }

  async updateAssetUrls(customerId: string, updates: Array<{ asset_id: string; final_urls: string[]; expected_old?: string[] }>, guardOpts: WriteGuardOpts = {}) {
    // An empty final_urls would clear the asset's URLs on google-ads-api 26.
    // The tool's normalizer refuses it; refuse here too for direct callers.
    const emptied = updates.filter((u) => !Array.isArray(u.final_urls) || u.final_urls.length === 0).map((u) => u.asset_id);
    if (emptied.length > 0) {
      throw new Error(`final_urls must be a non-empty list (asset ${emptied.join(", ")}); an empty list would clear the asset's URLs.`);
    }
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");

    // Fetch current URLs + attachment counts so the response is auditable.
    const assetIds = updates.map(u => u.asset_id);
    const idList = assetIds.join(",");

    const currentRows = await withResilience(
      () =>
        customer.query(`
          SELECT asset.id, asset.name, asset.final_urls, asset.sitelink_asset.link_text
          FROM asset
          WHERE asset.id IN (${idList})
        `),
      "updateAssetUrls.query"
    );

    const byId = new Map<string, any>();
    for (const row of currentRows) {
      if (row.asset?.id) byId.set(String(row.asset.id), row.asset);
    }
    const missing = assetIds.filter(id => !byId.has(id));
    if (missing.length > 0) {
      throw new Error(`Asset ID(s) not found in customer ${customerId}: ${missing.join(", ")}`);
    }

    assertExpectedOld(
      "google_ads_update_asset_urls",
      `${updates.length} asset(s)`,
      updates.map((u) => ({
        field: `asset ${u.asset_id}${byId.get(u.asset_id)?.sitelink_asset?.link_text ? ` ("${byId.get(u.asset_id).sitelink_asset.link_text}")` : ""}.final_urls`,
        expected: u.expected_old,
        current: byId.get(u.asset_id)?.final_urls ?? [],
        kind: "set" as const,
      }))
    );

    const guard = await this.urlWriteGuard(
      customerId,
      "google_ads_update_asset_urls",
      `${updates.length} asset(s)`,
      updates.flatMap((u) =>
        (u.final_urls ?? []).map((value) => ({ field: `asset ${u.asset_id}.final_urls`, kind: "final_url" as const, value }))
      ),
      guardOpts
    );

    const operations = updates.map(u => ({
      resource_name: `customers/${cleanId}/assets/${u.asset_id}`,
      final_urls: u.final_urls,
    }));

    await withResilience(
      () => customer.assets.update(operations as any),
      "updateAssetUrls.update"
    );
    const change_log = await this.captureFinalUrlChanges(
      updates.map((u) => {
        const before = byId.get(u.asset_id);
        const linkText = before?.sitelink_asset?.link_text;
        return {
          customer_id: cleanId,
          tool: "google_ads_update_asset_urls",
          entity_type: "asset" as const,
          resource_name: `customers/${cleanId}/assets/${u.asset_id}`,
          entity: linkText ? `sitelink "${linkText}" (asset id ${u.asset_id})` : `asset "${before?.name ?? ""}" (id ${u.asset_id})`,
          before: [...(before?.final_urls ?? [])],
          after: [...u.final_urls],
        };
      })
    );

    return {
      customer_id: cleanId,
      change_log,
      updated: updates.map(u => {
        const before = byId.get(u.asset_id);
        return {
          asset_id: u.asset_id,
          link_text: before?.sitelink_asset?.link_text ?? null,
          previous_final_urls: before?.final_urls ?? [],
          new_final_urls: u.final_urls,
        };
      }),
      write_guards: guard.report,
      ...(await guard.logOverride()),
    };
  }

  async pauseAssetLinks(customerId: string, resourceNames: string[]) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");

    const byLevel: Record<"customer_asset" | "campaign_asset" | "ad_group_asset", string[]> = {
      customer_asset: [],
      campaign_asset: [],
      ad_group_asset: [],
    };
    for (const rn of resourceNames) {
      if (/\/customerAssets\//.test(rn)) byLevel.customer_asset.push(rn);
      else if (/\/campaignAssets\//.test(rn)) byLevel.campaign_asset.push(rn);
      else if (/\/adGroupAssets\//.test(rn)) byLevel.ad_group_asset.push(rn);
      else throw new Error(`Unrecognized asset-link resource name: ${rn}`);
    }

    // AssetLinkStatus enum: UNSPECIFIED=0, UNKNOWN=1, ENABLED=2, REMOVED=3, PAUSED=4.
    // (Was set to 2 previously, which silently no-op'd since links were already ENABLED=2.)
    const PAUSED = enums.AssetLinkStatus.PAUSED;
    const result = { customer_id: cleanId, paused: { customer_asset: 0, campaign_asset: 0, ad_group_asset: 0 } };

    // An asset link cannot carry a label: each level's campaigns or ad groups
    // are labeled once its pause lands. Names that do not parse exactly are
    // paused but not labeled.
    const parentsOf = (names: string[], kind: "campaign" | "ad_group"): string[] =>
      names
        .map((rn) => parseAssetLinkTarget(rn))
        .map((t) => ("error" in t ? null : labelParentOf(t)))
        .filter((p): p is { kind: "campaign" | "ad_group"; resource_name: string } => p?.kind === kind)
        .map((p) => p.resource_name);
    const labels: Array<string | null> = [];

    if (byLevel.customer_asset.length > 0) {
      const ops = byLevel.customer_asset.map(rn => ({ resource_name: rn, status: PAUSED }));
      await withResilience(
        () => customer.customerAssets.update(ops as any),
        "pauseAssetLinks.customerAssets"
      );
      result.paused.customer_asset = ops.length;
    }
    if (byLevel.campaign_asset.length > 0) {
      const ops = byLevel.campaign_asset.map(rn => ({ resource_name: rn, status: PAUSED }));
      await withResilience(
        () => customer.campaignAssets.update(ops as any),
        "pauseAssetLinks.campaignAssets"
      );
      result.paused.campaign_asset = ops.length;
      labels.push(await this.labelParentsOnce(customerId, parentsOf(byLevel.campaign_asset, "campaign"), "campaign"));
    }
    if (byLevel.ad_group_asset.length > 0) {
      const ops = byLevel.ad_group_asset.map(rn => ({ resource_name: rn, status: PAUSED }));
      await withResilience(
        () => customer.adGroupAssets.update(ops as any),
        "pauseAssetLinks.adGroupAssets"
      );
      result.paused.ad_group_asset = ops.length;
      labels.push(await this.labelParentsOnce(customerId, parentsOf(byLevel.ad_group_asset, "ad_group"), "ad_group"));
    }

    const hasParentLevel = labels.length > 0;
    return {
      ...result,
      audit_label: hasParentLevel && labels.every(Boolean) ? labels[0] : null,
      audit_label_note: hasParentLevel ? PAUSE_PARENT_LABEL_NOTE : ACCOUNT_LINK_LABEL_NOTE,
    };
  }

  /**
   * Current status of each asset link, with its campaign or ad group's status
   * and name. Read-only. The names come from parseAssetLinkTarget (digits,
   * tildes and an AssetFieldType name), so they are safe inside the GAQL string.
   */
  async getAssetLinkStates(customerId: string, links: AssetLinkTarget[]): Promise<AssetLinkState[]> {
    const customer = this.getCustomer(customerId);
    const enumName = (e: Record<number, string>, v: unknown): string =>
      typeof v === "number" ? (e[v] ?? `UNKNOWN(${v})`) : String(v ?? "");
    const inList = (level: AssetLinkTarget["level"]): string =>
      links.filter(l => l.level === level).map(l => `'${l.resource_name}'`).join(", ");
    const states: AssetLinkState[] = [];

    const campaignLinks = inList("campaign_asset");
    if (campaignLinks) {
      const rows = await withResilience(
        () => customer.query(`
          SELECT campaign_asset.resource_name, campaign_asset.status, campaign.name, campaign.status
          FROM campaign_asset
          WHERE campaign_asset.resource_name IN (${campaignLinks})
        `),
        "getAssetLinkStates.campaignAssets"
      );
      for (const r of rows as any[]) {
        states.push({
          resource_name: String(r.campaign_asset?.resource_name ?? ""),
          status: enumName(enums.AssetLinkStatus as any, r.campaign_asset?.status),
          parent_status: enumName(enums.CampaignStatus as any, r.campaign?.status),
          ...(r.campaign?.name ? { campaign_name: r.campaign.name } : {}),
        });
      }
    }

    const adGroupLinks = inList("ad_group_asset");
    if (adGroupLinks) {
      const rows = await withResilience(
        () => customer.query(`
          SELECT ad_group_asset.resource_name, ad_group_asset.status, ad_group.name, ad_group.status, campaign.name
          FROM ad_group_asset
          WHERE ad_group_asset.resource_name IN (${adGroupLinks})
        `),
        "getAssetLinkStates.adGroupAssets"
      );
      for (const r of rows as any[]) {
        states.push({
          resource_name: String(r.ad_group_asset?.resource_name ?? ""),
          status: enumName(enums.AssetLinkStatus as any, r.ad_group_asset?.status),
          parent_status: enumName(enums.AdGroupStatus as any, r.ad_group?.status),
          ...(r.ad_group?.name ? { ad_group_name: r.ad_group.name } : {}),
          ...(r.campaign?.name ? { campaign_name: r.campaign.name } : {}),
        });
      }
    }

    const customerLinks = inList("customer_asset");
    if (customerLinks) {
      const rows = await withResilience(
        () => customer.query(`
          SELECT customer_asset.resource_name, customer_asset.status
          FROM customer_asset
          WHERE customer_asset.resource_name IN (${customerLinks})
        `),
        "getAssetLinkStates.customerAssets"
      );
      for (const r of rows as any[]) {
        states.push({
          resource_name: String(r.customer_asset?.resource_name ?? ""),
          status: enumName(enums.AssetLinkStatus as any, r.customer_asset?.status),
        });
      }
    }
    return states;
  }

  /**
   * Enable the links the plan marked would_enable, one update per level, then
   * label the campaign or ad group of each link that went live. A failed
   * level marks its own links failed and the others still go through; a
   * failed label is logged and that link reports audit_label: null.
   */
  async enableAssetLinks(customerId: string, plan: EnableLinkRow[]) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");
    const ENABLED = enums.AssetLinkStatus.ENABLED;
    const rows: EnableLinkRow[] = plan.map(r => ({ ...r }));
    const update: Record<AssetLinkTarget["level"], (ops: any[]) => Promise<unknown>> = {
      campaign_asset: (ops) => customer.campaignAssets.update(ops as any),
      ad_group_asset: (ops) => customer.adGroupAssets.update(ops as any),
      customer_asset: (ops) => customer.customerAssets.update(ops as any),
    };

    for (const level of ["campaign_asset", "ad_group_asset", "customer_asset"] as const) {
      const batch = rows.filter(r => r.level === level && r.outcome === "would_enable");
      if (batch.length === 0) continue;
      const ops = batch.map(r => ({ resource_name: r.resource_name, status: ENABLED }));
      try {
        await withResilience(() => update[level](ops), `enableAssetLinks.${level}`);
        for (const r of batch) r.outcome = "enabled";
      } catch (e: any) {
        for (const r of batch) {
          r.outcome = "failed";
          r.error = e?.message ?? String(e);
        }
      }
    }

    const enabled = rows.filter(r => r.outcome === "enabled");
    const parents = (kind: "campaign" | "ad_group") => [
      ...new Set(enabled.map(labelParentOf).filter((p) => p?.kind === kind).map((p) => p!.resource_name)),
    ];
    const campaignParents = parents("campaign");
    const adGroupParents = parents("ad_group");
    const campaignLabel = campaignParents.length ? await this.labelParentsOnce(customerId, campaignParents, "campaign") : null;
    const adGroupLabel = adGroupParents.length ? await this.labelParentsOnce(customerId, adGroupParents, "ad_group") : null;
    for (const r of enabled) {
      r.audit_label = r.level === "campaign_asset" ? campaignLabel : r.level === "ad_group_asset" ? adGroupLabel : null;
    }
    const labelable = enabled.filter(r => r.level !== "customer_asset");
    const audit_label = labelable.length > 0 && labelable.every(r => r.audit_label) ? labelable[0].audit_label! : null;
    const failed = rows.filter(r => r.outcome === "failed").length;

    return {
      success: failed === 0,
      customer_id: cleanId,
      enabled: enabled.length,
      skipped: rows.length - enabled.length - failed,
      failed,
      audit_label,
      audit_label_note: ASSET_LINK_PARENT_LABEL_NOTE,
      links: withSkipReasons(rows),
    };
  }

  // ============================================
  // SITELINK CREATE + REPLACE
  // ============================================

  async createSitelink(customerId: string, args: {
    link_text: string;
    final_urls: string[];
    description1?: string;
    description2?: string;
  }, guardOpts: WriteGuardOpts = {}) {
    const guard = await this.urlWriteGuard(
      customerId,
      "google_ads_create_sitelink",
      `sitelink "${args.link_text}"`,
      (args.final_urls ?? []).map((value: string) => ({ field: "final_urls", kind: "final_url" as const, value })),
      guardOpts
    );
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");

    const sitelink: any = { link_text: args.link_text };
    if (args.description1) sitelink.description1 = args.description1;
    if (args.description2) sitelink.description2 = args.description2;

    const result = await withResilience(
      () =>
        customer.assets.create([
          {
            type: enums.AssetType.SITELINK,
            final_urls: args.final_urls,
            sitelink_asset: sitelink,
          } as any,
        ]),
      "createSitelink"
    );

    const results = (result as any).results || [];
    const resourceName: string | undefined = results[0]?.resource_name;
    const assetId = resourceName ? resourceName.split("/").pop() : undefined;

    return {
      customer_id: cleanId,
      asset_id: assetId,
      resource_name: resourceName,
      link_text: args.link_text,
      final_urls: args.final_urls,
      description1: args.description1,
      description2: args.description2,
      ...UNLABELABLE_AUDIT,
      write_guards: guard.report,
      ...(await guard.logOverride()),
    };
  }

  async replaceSitelinkUrl(customerId: string, args: {
    old_asset_id: string;
    new_final_urls: string[];
    new_link_text?: string;
    new_description1?: string;
    new_description2?: string;
    expected_old?: string[];
  }, guardOpts: WriteGuardOpts = {}) {
    const guard = await this.urlWriteGuard(
      customerId,
      "google_ads_replace_sitelink_url",
      `sitelink asset ${args.old_asset_id}`,
      (args.new_final_urls ?? []).map((value: string) => ({ field: "new_final_urls", kind: "final_url" as const, value })),
      guardOpts
    );
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");

    // 1. Load the old asset so we can preserve link_text / descriptions.
    const oldAssetRows = await withResilience(
      () =>
        customer.query(`
          SELECT
            asset.id,
            asset.type,
            asset.final_urls,
            asset.sitelink_asset.link_text,
            asset.sitelink_asset.description1,
            asset.sitelink_asset.description2
          FROM asset
          WHERE asset.id = ${args.old_asset_id}
        `),
      "replaceSitelinkUrl.queryAsset"
    );

    const oldAsset = (oldAssetRows as any[])[0]?.asset;
    if (!oldAsset) {
      throw new Error(`Asset ${args.old_asset_id} not found in customer ${cleanId}`);
    }
    // AssetType.SITELINK = 13
    if (oldAsset.type !== enums.AssetType.SITELINK && oldAsset.type !== 13) {
      throw new Error(
        `Asset ${args.old_asset_id} is type ${oldAsset.type} (not SITELINK). ` +
        `This tool only replaces sitelink assets; use google_ads_update_asset_urls for other asset types.`
      );
    }

    assertExpectedOld("google_ads_replace_sitelink_url", `sitelink asset ${args.old_asset_id} ("${oldAsset.sitelink_asset?.link_text ?? ""}")`, [
      { field: "final_urls", expected: args.expected_old, current: oldAsset.final_urls ?? [], kind: "set" },
    ]);

    const link_text = args.new_link_text ?? oldAsset.sitelink_asset?.link_text;
    if (!link_text) {
      throw new Error(
        `Old asset has no link_text and none was provided. ` +
        `Pass new_link_text to override.`
      );
    }
    const description1 = args.new_description1 ?? oldAsset.sitelink_asset?.description1 ?? undefined;
    const description2 = args.new_description2 ?? oldAsset.sitelink_asset?.description2 ?? undefined;

    // 2. Find every ENABLED attachment of the old asset. Also pull the parent
    // campaign/ad_group status: Google Ads rejects mutate ops on a
    // campaign_asset/ad_group_asset whose PARENT is REMOVED even when the
    // link's own status is still ENABLED, so those have to be filtered out
    // before we build the migrate batch (see partitionAssetLinksByParentStatus).
    const campaignLinksRows = await withResilience(
      () =>
        customer.query(`
          SELECT
            campaign_asset.resource_name,
            campaign_asset.campaign,
            campaign_asset.field_type,
            campaign_asset.status,
            campaign.status
          FROM campaign_asset
          WHERE campaign_asset.asset = 'customers/${cleanId}/assets/${args.old_asset_id}'
            AND campaign_asset.field_type = 'SITELINK'
            AND campaign_asset.status = 'ENABLED'
        `),
      "replaceSitelinkUrl.queryCampaignAssets"
    );

    const adGroupLinksRows = await withResilience(
      () =>
        customer.query(`
          SELECT
            ad_group_asset.resource_name,
            ad_group_asset.ad_group,
            ad_group_asset.field_type,
            ad_group_asset.status,
            ad_group.status
          FROM ad_group_asset
          WHERE ad_group_asset.asset = 'customers/${cleanId}/assets/${args.old_asset_id}'
            AND ad_group_asset.field_type = 'SITELINK'
            AND ad_group_asset.status = 'ENABLED'
        `),
      "replaceSitelinkUrl.queryAdGroupAssets"
    );

    const customerLinksRows = await withResilience(
      () =>
        customer.query(`
          SELECT
            customer_asset.resource_name,
            customer_asset.field_type,
            customer_asset.status
          FROM customer_asset
          WHERE customer_asset.asset = 'customers/${cleanId}/assets/${args.old_asset_id}'
            AND customer_asset.field_type = 'SITELINK'
            AND customer_asset.status = 'ENABLED'
        `),
      "replaceSitelinkUrl.queryCustomerAssets"
    );

    const campaignLinkCandidates = (campaignLinksRows as any[]).map(r => ({
      resource_name: r.campaign_asset.resource_name as string,
      attach_to: r.campaign_asset.campaign as string,
      // Query results return status as a raw numeric enum (confirmed live: 2=ENABLED,
      // 3=PAUSED, 4=REMOVED), NOT a string -- resolve via the enum's reverse lookup.
      parent_status: enums.CampaignStatus[r.campaign?.status as number] ?? String(r.campaign?.status ?? ""),
    }));
    const adGroupLinkCandidates = (adGroupLinksRows as any[]).map(r => ({
      resource_name: r.ad_group_asset.resource_name as string,
      attach_to: r.ad_group_asset.ad_group as string,
      parent_status: enums.AdGroupStatus[r.ad_group?.status as number] ?? String(r.ad_group?.status ?? ""),
    }));
    // Account-level (customer_asset) links have no removable parent -- always active.
    const customerLinks = (customerLinksRows as any[]).map(r => ({
      resource_name: r.customer_asset.resource_name,
    }));

    const { active: campaignLinksActive, skippedRemoved: campaignLinksSkipped } =
      partitionAssetLinksByParentStatus(campaignLinkCandidates);
    const { active: adGroupLinksActive, skippedRemoved: adGroupLinksSkipped } =
      partitionAssetLinksByParentStatus(adGroupLinkCandidates);

    const campaignLinks = campaignLinksActive.map(l => ({ resource_name: l.resource_name, campaign: l.attach_to }));
    const adGroupLinks = adGroupLinksActive.map(l => ({ resource_name: l.resource_name, ad_group: l.attach_to }));

    // 3. Create the new sitelink asset.
    const newSitelink: any = { link_text };
    if (description1) newSitelink.description1 = description1;
    if (description2) newSitelink.description2 = description2;

    const createResult = await withResilience(
      () =>
        customer.assets.create([
          {
            type: enums.AssetType.SITELINK,
            final_urls: args.new_final_urls,
            sitelink_asset: newSitelink,
          } as any,
        ]),
      "replaceSitelinkUrl.createAsset"
    );
    const newAssetResource: string | undefined = (createResult as any).results?.[0]?.resource_name;
    if (!newAssetResource) {
      throw new Error("Failed to create replacement sitelink asset (no resource_name in response)");
    }
    const newAssetId = newAssetResource.split("/").pop() || "";

    // The new asset cannot carry a label (UNLABELABLE_AUDIT); its links can't either.

    // 4. Create new links pointing at the new asset (one batch per level).
    const SITELINK_FIELD_TYPE = enums.AssetFieldType.SITELINK;

    if (campaignLinks.length > 0) {
      await withResilience(
        () =>
          customer.campaignAssets.create(
            campaignLinks.map(l => ({
              campaign: l.campaign,
              asset: newAssetResource,
              field_type: SITELINK_FIELD_TYPE,
            })) as any,
          ),
        "replaceSitelinkUrl.createCampaignAssets"
      );
    }

    if (adGroupLinks.length > 0) {
      await withResilience(
        () =>
          customer.adGroupAssets.create(
            adGroupLinks.map(l => ({
              ad_group: l.ad_group,
              asset: newAssetResource,
              field_type: SITELINK_FIELD_TYPE,
            })) as any,
          ),
        "replaceSitelinkUrl.createAdGroupAssets"
      );
    }

    if (customerLinks.length > 0) {
      await withResilience(
        () =>
          customer.customerAssets.create(
            customerLinks.map(() => ({
              asset: newAssetResource,
              field_type: SITELINK_FIELD_TYPE,
            })) as any,
          ),
        "replaceSitelinkUrl.createCustomerAssets"
      );
    }

    // 5. Remove the old links. New ones are already in place so no serving gap.
    if (campaignLinks.length > 0) {
      await withResilience(
        () => customer.campaignAssets.remove(campaignLinks.map(l => l.resource_name)),
        "replaceSitelinkUrl.removeCampaignAssets"
      );
    }
    if (adGroupLinks.length > 0) {
      await withResilience(
        () => customer.adGroupAssets.remove(adGroupLinks.map(l => l.resource_name)),
        "replaceSitelinkUrl.removeAdGroupAssets"
      );
    }
    if (customerLinks.length > 0) {
      await withResilience(
        () => customer.customerAssets.remove(customerLinks.map(l => l.resource_name)),
        "replaceSitelinkUrl.removeCustomerAssets"
      );
    }

    return {
      customer_id: cleanId,
      old_asset_id: args.old_asset_id,
      new_asset_id: newAssetId,
      new_asset_resource_name: newAssetResource,
      link_text,
      final_urls: args.new_final_urls,
      description1,
      description2,
      write_guards: guard.report,
      ...(await guard.logOverride()),
      relinked: {
        campaign_assets: campaignLinks.length,
        ad_group_assets: adGroupLinks.length,
        customer_assets: customerLinks.length,
      },
      skipped_removed_parent: {
        campaign_assets: campaignLinksSkipped.map(l => l.resource_name),
        ad_group_assets: adGroupLinksSkipped.map(l => l.resource_name),
      },
      note: "The old Asset is not deleted; only its ENABLED links were migrated. Paused/removed links on the old asset were left alone. Links whose parent campaign/ad group is itself REMOVED are also left alone (Google Ads rejects mutating them) -- see skipped_removed_parent; they were already 100% inert and cannot serve.",
    };
  }

  // ============================================
  // AD GROUP RENAME
  // ============================================

  async renameAdGroup(customerId: string, adGroupId: string, newName: string, opts: { expected_old?: string } = {}) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");
    const resourceName = `customers/${cleanId}/adGroups/${adGroupId}`;

    if (opts.expected_old !== undefined) {
      const [row] = await withResilience(
        () => customer.query(`SELECT ad_group.id, ad_group.name FROM ad_group WHERE ad_group.id = ${sanitizeNumericId(adGroupId)}`),
        "renameAdGroup.expectedOld"
      );
      if (!row?.ad_group) throw new Error(`Ad group ${adGroupId} not found`);
      assertExpectedOld("google_ads_rename_ad_group", `ad group (id ${adGroupId})`, [
        { field: "name", expected: opts.expected_old, current: row.ad_group.name, kind: "exact" },
      ]);
    }

    await withResilience(
      () => customer.adGroups.update([{ resource_name: resourceName, name: newName } as any]),
      "renameAdGroup"
    );

    await this.autoLabelCreated(customerId, [resourceName], "ad_group");

    return {
      customer_id: cleanId,
      ad_group_id: adGroupId,
      resource_name: resourceName,
      new_name: newName,
    };
  }

  // ============================================
  // CAMPAIGN RENAME
  // ============================================

  async renameCampaign(customerId: string, campaignId: string, newName: string, opts: { expected_old?: string } & WriteGuardOpts = {}) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");
    const resourceName = `customers/${cleanId}/campaigns/${campaignId}`;

    if (opts.expected_old !== undefined) {
      const [row] = await withResilience(
        () => customer.query(`SELECT campaign.id, campaign.name FROM campaign WHERE campaign.id = ${sanitizeNumericId(campaignId)}`),
        "renameCampaign.expectedOld"
      );
      if (!row?.campaign) throw new Error(`Campaign ${campaignId} not found`);
      assertExpectedOld("google_ads_rename_campaign", `campaign (id ${campaignId})`, [
        { field: "name", expected: opts.expected_old, current: row.campaign.name, kind: "exact" },
      ]);
    }

    // Name checks against the campaign's live flight end, before the write.
    const guard = await this.runWriteGuard(
      customerId,
      "google_ads_rename_campaign",
      `campaign (id ${campaignId}) -> "${newName}"`,
      async (policy) => {
        if (!policy.name_tokens) return { checked: [], findings: [] };
        const [row] = (await withResilience(
          () =>
            customer.query(
              `SELECT campaign.id, campaign.end_date_time FROM campaign WHERE campaign.id = ${sanitizeNumericId(campaignId)}`
            ),
          "renameCampaign.writeGuard"
        )) as any[];
        if (!row?.campaign) throw new Error(`Campaign ${campaignId} not found. No write was made.`);
        return this.nameGuardFindings(policy, newName, flightEndFromGoogle(row.campaign.end_date_time));
      },
      opts
    );

    await withResilience(
      () => customer.campaigns.update([{ resource_name: resourceName, name: newName } as any]),
      "renameCampaign"
    );
    const overrideLog = await guard.logOverride();

    await this.autoLabelCreated(customerId, [resourceName], "campaign");

    return {
      customer_id: cleanId,
      campaign_id: campaignId,
      resource_name: resourceName,
      new_name: newName,
      write_guards: guard.report,
      ...overrideLog,
    };
  }

  // ============================================
  // LINK ASSET TO CAMPAIGN
  // ============================================

  /**
   * Current ENABLED and PAUSED campaign links of one field type, per
   * campaign, plus the campaign name. A PAUSED link still exists, so
   * creating it again fails as a duplicate; a REMOVED link does not count.
   * REMOVED campaigns are excluded (cannot take a new link); PAUSED
   * campaigns are included. Read-only.
   */
  async getCampaignAssetState(customerId: string, campaignIds: string[], fieldType: string): Promise<CampaignAssetState[]> {
    const customer = this.getCustomer(customerId);
    const ids = campaignIds.filter(id => /^\d+$/.test(id));
    if (ids.length === 0) return [];
    if (!/^[A-Z_]+$/.test(fieldType)) throw new Error(`invalid field_type: ${fieldType}`);

    const campaignRows = await withResilience(
      () =>
        customer.query(`
          SELECT campaign.id, campaign.name
          FROM campaign
          WHERE campaign.id IN (${ids.join(", ")})
            AND campaign.status != 'REMOVED'
        `),
      "getCampaignAssetState.campaigns"
    );
    const states = new Map<string, CampaignAssetState>();
    for (const r of campaignRows as any[]) {
      const id = String(r.campaign?.id ?? "");
      if (!id || !ids.includes(id)) continue;
      states.set(id, { campaign_id: id, campaign_name: r.campaign?.name ?? "", enabled_asset_ids: [], paused_asset_ids: [] });
    }
    if (states.size === 0) return [];

    const cleanId = customerId.replace(/-/g, "");
    const campaignResources = [...states.keys()].map(id => `'customers/${cleanId}/campaigns/${id}'`).join(", ");
    const linkRows = await withResilience(
      () =>
        customer.query(`
          SELECT campaign_asset.campaign, campaign_asset.asset, campaign_asset.status
          FROM campaign_asset
          WHERE campaign_asset.campaign IN (${campaignResources})
            AND campaign_asset.field_type = '${fieldType}'
            AND campaign_asset.status IN ('ENABLED', 'PAUSED')
        `),
      "getCampaignAssetState.campaignAssets"
    );
    for (const r of linkRows as any[]) {
      const campaignId = String(r.campaign_asset?.campaign ?? "").split("/").pop() ?? "";
      const assetId = String(r.campaign_asset?.asset ?? "").split("/").pop() ?? "";
      const raw = r.campaign_asset?.status;
      const status = typeof raw === "number" ? (enums.AssetLinkStatus as any)[raw] : String(raw ?? "");
      const st = states.get(campaignId);
      if (!st || !assetId) continue;
      const bucket = status === "ENABLED" ? st.enabled_asset_ids : status === "PAUSED" ? st.paused_asset_ids : null;
      if (bucket && !bucket.includes(assetId)) bucket.push(assetId);
    }
    return [...states.values()];
  }

  async linkAssetToCampaign(customerId: string, args: {
    asset_id: string;
    campaign_ids: string[];
    field_type: string;
  }) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");

    const fieldTypeMap: Record<string, any> = {
      SITELINK: enums.AssetFieldType.SITELINK,
      CALLOUT: enums.AssetFieldType.CALLOUT,
      STRUCTURED_SNIPPET: enums.AssetFieldType.STRUCTURED_SNIPPET,
      LEAD_FORM: enums.AssetFieldType.LEAD_FORM,
    };

    const fieldType = fieldTypeMap[args.field_type.toUpperCase()];
    if (fieldType === undefined) {
      throw new Error(
        `Unknown field_type: "${args.field_type}". Supported values: SITELINK, CALLOUT, STRUCTURED_SNIPPET, LEAD_FORM`
      );
    }

    const assetResource = `customers/${cleanId}/assets/${args.asset_id}`;
    // Staged PAUSED: nothing serves until google_ads_enable_asset_links.
    const operations = args.campaign_ids.map(id => ({
      campaign: `customers/${cleanId}/campaigns/${id}`,
      asset: assetResource,
      field_type: fieldType,
      status: enums.AssetLinkStatus.PAUSED,
    }));

    const result = await withResilience(
      () => customer.campaignAssets.create(operations as any),
      "linkAssetToCampaign"
    );

    const results = (result as any).results || [];
    const resourceNames: string[] = results.map((r: any) => r.resource_name).filter(Boolean);
    // The create is atomic, so every campaign in the call got its link.
    const audit_label = await this.labelParentsOnce(
      customerId,
      args.campaign_ids.map(id => `customers/${cleanId}/campaigns/${id}`),
      "campaign"
    );

    return {
      customer_id: cleanId,
      asset_id: args.asset_id,
      asset_resource_name: assetResource,
      field_type: args.field_type,
      campaigns_linked: args.campaign_ids.length,
      status: "PAUSED",
      resource_names: resourceNames,
      audit_label,
      audit_label_note: LINK_PARENT_LABEL_NOTE,
      enable_path: ENABLE_PATH,
    };
  }

  // ============================================
  // LINK ASSET TO AD GROUP
  // ============================================

  /**
   * Current ENABLED and PAUSED ad-group links of one field type, per ad
   * group, plus the ad group and campaign names. A PAUSED link still exists,
   * so creating it again fails as a duplicate; a REMOVED link does not count.
   * REMOVED ad groups are excluded (cannot take a new link); PAUSED ad groups
   * are included. Read-only.
   */
  async getAdGroupAssetState(customerId: string, adGroupIds: string[], fieldType: string): Promise<AdGroupAssetState[]> {
    const customer = this.getCustomer(customerId);
    const ids = adGroupIds.filter(id => /^\d+$/.test(id));
    if (ids.length === 0) return [];
    if (!/^[A-Z_]+$/.test(fieldType)) throw new Error(`invalid field_type: ${fieldType}`);

    const agRows = await withResilience(
      () =>
        customer.query(`
          SELECT ad_group.id, ad_group.name, ad_group.resource_name, campaign.name
          FROM ad_group
          WHERE ad_group.id IN (${ids.join(", ")})
            AND ad_group.status != 'REMOVED'
        `),
      "getAdGroupAssetState.adGroups"
    );
    const states = new Map<string, AdGroupAssetState>();
    for (const r of agRows as any[]) {
      const id = String(r.ad_group?.id ?? "");
      if (!id) continue;
      states.set(id, {
        ad_group_id: id,
        ad_group_name: r.ad_group?.name ?? "",
        campaign_name: r.campaign?.name ?? "",
        enabled_asset_ids: [],
        paused_asset_ids: [],
      });
    }
    if (states.size === 0) return [];

    const cleanId = customerId.replace(/-/g, "");
    const agResources = [...states.keys()].map(id => `'customers/${cleanId}/adGroups/${id}'`).join(", ");
    const linkRows = await withResilience(
      () =>
        customer.query(`
          SELECT ad_group_asset.ad_group, ad_group_asset.asset, ad_group_asset.status
          FROM ad_group_asset
          WHERE ad_group_asset.ad_group IN (${agResources})
            AND ad_group_asset.field_type = '${fieldType}'
            AND ad_group_asset.status IN ('ENABLED', 'PAUSED')
        `),
      "getAdGroupAssetState.adGroupAssets"
    );
    for (const r of linkRows as any[]) {
      const agId = String(r.ad_group_asset?.ad_group ?? "").split("/").pop() ?? "";
      const assetId = String(r.ad_group_asset?.asset ?? "").split("/").pop() ?? "";
      const raw = r.ad_group_asset?.status;
      const status = typeof raw === "number" ? (enums.AssetLinkStatus as any)[raw] : String(raw ?? "");
      const st = states.get(agId);
      if (!st || !assetId) continue;
      const bucket = status === "ENABLED" ? st.enabled_asset_ids : status === "PAUSED" ? st.paused_asset_ids : null;
      if (bucket && !bucket.includes(assetId)) bucket.push(assetId);
    }
    return [...states.values()];
  }

  async linkAssetToAdGroup(customerId: string, args: {
    asset_id: string;
    ad_group_ids: string[];
    field_type: string;
    /** Label for the ad groups linked; defaults to today's claude-MM-DD-YY. */
    audit_label?: string;
  }) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");

    const fieldTypeMap: Record<string, any> = {
      SITELINK: enums.AssetFieldType.SITELINK,
      CALLOUT: enums.AssetFieldType.CALLOUT,
      STRUCTURED_SNIPPET: enums.AssetFieldType.STRUCTURED_SNIPPET,
      LEAD_FORM: enums.AssetFieldType.LEAD_FORM,
    };
    const fieldType = fieldTypeMap[args.field_type.toUpperCase()];
    if (fieldType === undefined) {
      throw new Error(
        `Unknown field_type: "${args.field_type}". Supported values: SITELINK, CALLOUT, STRUCTURED_SNIPPET, LEAD_FORM`
      );
    }

    const assetResource = `customers/${cleanId}/assets/${args.asset_id}`;
    // Staged PAUSED: nothing serves until google_ads_enable_asset_links.
    const operations = args.ad_group_ids.map(id => ({
      ad_group: `customers/${cleanId}/adGroups/${id}`,
      asset: assetResource,
      field_type: fieldType,
      status: enums.AssetLinkStatus.PAUSED,
    }));

    const result = await withResilience(
      () => customer.adGroupAssets.create(operations as any),
      "linkAssetToAdGroup"
    );
    const results = (result as any).results || [];
    const resourceNames: string[] = results.map((r: any) => r.resource_name).filter(Boolean);
    // The create is atomic, so every ad group in the call got its link.
    const audit_label = await this.labelParentsOnce(
      customerId,
      args.ad_group_ids.map(id => `customers/${cleanId}/adGroups/${id}`),
      "ad_group",
      args.audit_label
    );
    return { customer_id: cleanId, asset_resource_name: assetResource, resource_names: resourceNames, audit_label };
  }

  // ============================================
  // CALLOUT / STRUCTURED SNIPPET CREATE + CUSTOMER-LEVEL LINK
  // ============================================

  async createCallout(customerId: string, args: { callout_text: string }) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");

    const result = await withResilience(
      () =>
        customer.assets.create([
          {
            type: enums.AssetType.CALLOUT,
            callout_asset: { callout_text: args.callout_text },
          } as any,
        ]),
      "createCallout"
    );

    const results = (result as any).results || [];
    const resourceName: string | undefined = results[0]?.resource_name;
    const assetId = resourceName ? resourceName.split("/").pop() : undefined;

    return {
      customer_id: cleanId,
      asset_id: assetId,
      resource_name: resourceName,
      callout_text: args.callout_text,
      ...UNLABELABLE_AUDIT,
    };
  }

  async createStructuredSnippet(customerId: string, args: { header: string; values: string[] }) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");

    const result = await withResilience(
      () =>
        customer.assets.create([
          {
            type: enums.AssetType.STRUCTURED_SNIPPET,
            structured_snippet_asset: { header: args.header, values: args.values },
          } as any,
        ]),
      "createStructuredSnippet"
    );

    const results = (result as any).results || [];
    const resourceName: string | undefined = results[0]?.resource_name;
    const assetId = resourceName ? resourceName.split("/").pop() : undefined;

    return {
      customer_id: cleanId,
      asset_id: assetId,
      resource_name: resourceName,
      header: args.header,
      values: args.values,
      ...UNLABELABLE_AUDIT,
    };
  }

  async linkAssetToCustomer(customerId: string, args: { asset_id: string; field_type: string }) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");

    const fieldTypeMap: Record<string, any> = {
      SITELINK: enums.AssetFieldType.SITELINK,
      CALLOUT: enums.AssetFieldType.CALLOUT,
      STRUCTURED_SNIPPET: enums.AssetFieldType.STRUCTURED_SNIPPET,
    };

    const fieldType = fieldTypeMap[args.field_type.toUpperCase()];
    if (fieldType === undefined) {
      throw new Error(
        `Unknown field_type: "${args.field_type}". Supported values: SITELINK, CALLOUT, STRUCTURED_SNIPPET`
      );
    }

    const assetResource = `customers/${cleanId}/assets/${args.asset_id}`;
    const result = await withResilience(
      () =>
        // Staged PAUSED: nothing serves until google_ads_enable_asset_links.
        customer.customerAssets.create([
          { asset: assetResource, field_type: fieldType, status: enums.AssetLinkStatus.PAUSED } as any,
        ]),
      "linkAssetToCustomer"
    );

    const results = (result as any).results || [];
    const resourceName: string | undefined = results[0]?.resource_name;

    return {
      customer_id: cleanId,
      asset_id: args.asset_id,
      asset_resource_name: assetResource,
      field_type: args.field_type,
      status: "PAUSED",
      resource_name: resourceName,
      resource_names: resourceName ? [resourceName] : [],
      audit_label: null,
      audit_label_note: ACCOUNT_LINK_LABEL_NOTE,
      enable_path: ENABLE_PATH,
    };
  }

  // ============================================
  // EXPERIMENT METHODS
  // ============================================

  async createExperiment(customerId: string, input: ExperimentCreateInput) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");
    const trafficSplit = input.traffic_split_percent ?? 50;

    // 1. Create the experiment resource (SETUP status)
    const experimentPayload = buildExperimentPayload(input);
    const expResult = await withResilience(
      () => customer.experiments.create([experimentPayload as any]),
      "createExperiment.create"
    );
    const expResourceName: string = (expResult as any).results?.[0]?.resource_name;
    if (!expResourceName) {
      throw new Error("Experiment creation returned no resource_name");
    }
    const experimentId = experimentIdFromResourceName(expResourceName);

    // 2+3. Create both arms in a SINGLE call — the API validates that arm splits
    //      sum to 100 at mutation time, so sequential creates would fail (50 ≠ 100).
    const baseCampaignRN = `customers/${cleanId}/campaigns/${input.base_campaign_id}`;
    const controlArm = buildControlArmPayload(expResourceName, baseCampaignRN, trafficSplit);
    const treatmentArm = buildTreatmentArmPayload(expResourceName, trafficSplit);
    const armsResult = await withResilience(
      () => customer.experimentArms.create([controlArm as any, treatmentArm as any]),
      "createExperiment.arms"
    );
    // Treatment arm is the second result (index 1)
    const treatmentArmRN: string = (armsResult as any).results?.[1]?.resource_name;

    // 4. Query the treatment arm to get the auto-created treatment campaign id
    let treatmentCampaignId: string | null = null;
    if (treatmentArmRN) {
      const armRows = await withResilience(
        () => customer.query(`
          SELECT experiment_arm.resource_name, experiment_arm.in_design_campaigns
          FROM experiment_arm
          WHERE experiment_arm.resource_name = '${treatmentArmRN}'
        `),
        "createExperiment.queryTreatmentArm"
      );
      const inDesign: string[] = (armRows as any[])[0]?.experiment_arm?.in_design_campaigns ?? [];
      if (inDesign.length > 0) {
        treatmentCampaignId = campaignIdFromResourceName(inDesign[0]);
      }
    }

    // Experiments cannot carry a label; the treatment campaign it created can.
    const auditLabel = treatmentCampaignId
      ? await this.autoLabelCreated(customerId, [`customers/${cleanId}/campaigns/${treatmentCampaignId}`], "campaign")
      : null;

    return {
      customer_id: cleanId,
      experiment_id: experimentId,
      experiment_resource_name: expResourceName,
      treatment_campaign_id: treatmentCampaignId,
      name: input.name,
      traffic_split_percent: trafficSplit,
      status: "SETUP",
      audit_label: auditLabel,
      note: treatmentCampaignId
        ? `Treatment campaign ${treatmentCampaignId} created. Use google_ads_update_campaign_ad_urls to change landing pages, then google_ads_schedule_experiment to go live.`
        : "Treatment campaign not yet available — query google_ads_get_experiment in a few seconds.",
    };
  }

  async listExperiments(customerId: string, options: {
    campaignId?: string;
    statusFilter?: string;
    includeRemoved?: boolean;
  } = {}) {
    const statusFilter = options.statusFilter && options.statusFilter !== "ALL"
      ? requireOneOf(options.statusFilter, "status_filter", EXPERIMENT_STATUS_FILTERS)
      : undefined;
    const customer = this.getCustomer(customerId);
    // Every experiment type is listed (issue #172: a hidden SEARCH_CUSTOM filter
    // hid AD_VARIATION and other types). ALL excludes REMOVED unless asked.
    const whereClause = statusFilter
      ? `WHERE experiment.status = '${statusFilter}'`
      : options.includeRemoved === true
        ? ""
        : `WHERE experiment.status != 'REMOVED'`;

    const rows = await withResilience(
      () => customer.query(`
        SELECT
          experiment.resource_name,
          experiment.experiment_id,
          experiment.name,
          experiment.description,
          experiment.status,
          experiment.type,
          experiment.start_date,
          experiment.end_date,
          experiment.suffix
        FROM experiment
        ${whereClause}
        ORDER BY experiment.name
      `),
      "listExperiments"
    );

    let experiments = (rows as any[]).map(r => ({
      experiment_id: String(r.experiment?.experiment_id ?? ""),
      resource_name: r.experiment?.resource_name ?? "",
      name: r.experiment?.name ?? "",
      description: r.experiment?.description ?? "",
      type: enumLabel(enums.ExperimentType as any, r.experiment?.type),
      status: enumLabel(enums.ExperimentStatus as any, r.experiment?.status),
      start_date: r.experiment?.start_date ?? "",
      end_date: r.experiment?.end_date ?? "",
      suffix: r.experiment?.suffix ?? "",
    }));

    // If campaignId filter requested, get arms to cross-reference
    if (options.campaignId) {
      const armRows = await withResilience(
        () => customer.query(`
          SELECT experiment_arm.experiment, experiment_arm.campaigns, experiment_arm.control
          FROM experiment_arm
          WHERE experiment_arm.control = TRUE
        `),
        "listExperiments.arms"
      );
      const cleanCid = customerId.replace(/-/g, "");
      const targetRN = `customers/${cleanCid}/campaigns/${options.campaignId}`;
      const expRNsForCampaign = new Set(
        (armRows as any[])
          .filter(r => (r.experiment_arm?.campaigns ?? []).includes(targetRN))
          .map(r => r.experiment_arm?.experiment)
      );
      experiments = experiments.filter(e => expRNsForCampaign.has(e.resource_name));
    }

    return { customer_id: customerId.replace(/-/g, ""), experiments };
  }

  async getExperiment(customerId: string, experimentId: string) {
    experimentId = requireNumericId(experimentId, "experiment_id");
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");
    const expRN = `customers/${cleanId}/experiments/${experimentId}`;

    const [expRows, armRows] = await Promise.all([
      withResilience(
        () => customer.query(`
          SELECT
            experiment.resource_name,
            experiment.experiment_id,
            experiment.name,
            experiment.description,
            experiment.status,
            experiment.type,
            experiment.start_date,
            experiment.end_date,
            experiment.suffix
          FROM experiment
          WHERE experiment.resource_name = '${expRN}'
        `),
        "getExperiment.exp"
      ),
      withResilience(
        () => customer.query(`
          SELECT
            experiment_arm.resource_name,
            experiment_arm.name,
            experiment_arm.control,
            experiment_arm.traffic_split,
            experiment_arm.campaigns,
            experiment_arm.in_design_campaigns
          FROM experiment_arm
          WHERE experiment_arm.experiment = '${expRN}'
        `),
        "getExperiment.arms"
      ),
    ]);

    if ((expRows as any[]).length === 0) {
      throw new Error(`Experiment ${experimentId} not found`);
    }

    const exp = (expRows as any[])[0].experiment;
    const arms = (armRows as any[]).map(r => {
      const arm = r.experiment_arm;
      const isControl: boolean = arm?.control ?? false;
      const campaigns: string[] = arm?.campaigns ?? [];
      const inDesignCampaigns: string[] = arm?.in_design_campaigns ?? [];
      return {
        name: arm?.name ?? "",
        control: isControl,
        traffic_split: arm?.traffic_split ?? 0,
        campaign_ids: campaigns.map(campaignIdFromResourceName),
        treatment_campaign_ids: inDesignCampaigns.map(campaignIdFromResourceName),
      };
    });

    const treatmentArm = arms.find(a => !a.control);
    const treatmentCampaignId = treatmentArm?.treatment_campaign_ids?.[0] ?? null;

    return {
      experiment_id: String(exp?.experiment_id ?? experimentId),
      resource_name: exp?.resource_name ?? expRN,
      name: exp?.name ?? "",
      description: exp?.description ?? "",
      status: exp?.status ?? "",
      start_date: exp?.start_date ?? "",
      end_date: exp?.end_date ?? "",
      suffix: exp?.suffix ?? "",
      arms,
      treatment_campaign_id: treatmentCampaignId,
    };
  }

  async scheduleExperiment(customerId: string, experimentId: string) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");
    const expRN = `customers/${cleanId}/experiments/${experimentId}`;
    await withResilience(
      () => (customer.experiments as any).scheduleExperiment({ resource_name: expRN }),
      "scheduleExperiment"
    );
    return { customer_id: cleanId, experiment_id: experimentId, status: "SCHEDULED" };
  }

  async endExperiment(customerId: string, experimentId: string) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");
    const expRN = `customers/${cleanId}/experiments/${experimentId}`;
    await withResilience(
      // EndExperimentRequest names the field `experiment`, unlike Schedule and
      // Promote (`resource_name`); the wrong key leaves it empty -> BAD_RESOURCE_ID.
      () => customer.experiments.endExperiment({ experiment: expRN } as any),
      "endExperiment"
    );
    return { customer_id: cleanId, experiment_id: experimentId, status: "HALTED" };
  }

  async promoteExperiment(customerId: string, experimentId: string, validateOnly = false) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");
    const expRN = `customers/${cleanId}/experiments/${experimentId}`;
    await withResilience(
      () => (customer.experiments as any).promoteExperiment({ resource_name: expRN, validate_only: validateOnly }),
      "promoteExperiment"
    );
    return {
      customer_id: cleanId,
      experiment_id: experimentId,
      status: validateOnly ? "VALIDATED (not promoted)" : "PROMOTED",
    };
  }

  async removeExperiment(customerId: string, experimentId: string) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");
    const expRN = `customers/${cleanId}/experiments/${experimentId}`;
    await withResilience(
      () => customer.experiments.remove([expRN]),
      "removeExperiment"
    );
    return {
      customer_id: cleanId,
      experiment_id: experimentId,
      status: "REMOVED",
    };
  }

  async updateCampaignAdUrls(customerId: string, campaignId: string, newFinalUrl: string, execute = false, opts: { expected_old?: string } & WriteGuardOpts = {}) {
    const guard = await this.urlWriteGuard(
      customerId,
      "google_ads_update_campaign_ad_urls",
      `campaign ${campaignId}`,
      [{ field: "new_final_url", kind: "final_url", value: newFinalUrl }],
      opts,
      execute
    );
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");

    // 1. Fetch all non-removed ads in the campaign
    const rows = await withResilience(
      () => customer.query(`
        SELECT
          ad_group_ad.resource_name,
          ad_group_ad.ad.id,
          ad_group_ad.ad.type,
          ad_group_ad.ad.final_urls,
          ad_group_ad.status,
          ad_group.name,
          campaign.name
        FROM ad_group_ad
        WHERE campaign.id = ${sanitizeNumericId(campaignId)}
          AND ad_group_ad.status != 'REMOVED'
        ORDER BY ad_group.name
      `),
      "updateCampaignAdUrls.query"
    );

    const ads = (rows as any[]).map(r => ({
      resource_name: r.ad_group_ad?.resource_name,
      ad_id: String(r.ad_group_ad?.ad?.id ?? ""),
      ad_type: r.ad_group_ad?.ad?.type ?? 0,
      current_final_urls: r.ad_group_ad?.ad?.final_urls ?? [],
      ad_group_name: r.ad_group?.name ?? "",
      status: r.ad_group_ad?.status ?? "",
    }));

    // Edited in place through AdService (customer.ads.update on
    // customers/X/ads/Y), as updateAdFinalUrls does: a nested `ad` update
    // through AdGroupAdService is answered with IMMUTABLE_FIELD. AdService
    // edits the Ad itself, so one operation per Ad even when it is linked into
    // several ad groups, and links in other campaigns change too (other_links).
    const EDITABLE_TYPES = new Set<number | string>([15, "RESPONSIVE_SEARCH_AD", 40, "DEMAND_GEN_MULTI_ASSET_AD"]);
    const nonEditable = [...new Set(ads.filter(a => !EDITABLE_TYPES.has(a.ad_type)).map(a => a.ad_id))];
    const adIds = [...new Set(ads.map(a => a.ad_id).filter(Boolean))];
    const mechanism = "in-place update via AdService (customer.ads.update): same ad ID, history kept";

    let otherLinks: { ad_id: string; ad_group: string; campaign: string; status: unknown }[] = [];
    if (adIds.length > 0) {
      const linkRows = await withResilience(
        () => customer.query(`
          SELECT
            ad_group_ad.ad.id,
            ad_group_ad.status,
            ad_group.name,
            campaign.id,
            campaign.name
          FROM ad_group_ad
          WHERE ad_group_ad.ad.id IN (${adIds.map(sanitizeNumericId).join(",")})
            AND ad_group_ad.status != 'REMOVED'
        `),
        "updateCampaignAdUrls.otherLinks"
      );
      otherLinks = (linkRows as any[])
        .filter(r => String(r.campaign?.id ?? "") !== String(sanitizeNumericId(campaignId)))
        .map(r => ({
          ad_id: String(r.ad_group_ad?.ad?.id ?? ""),
          ad_group: r.ad_group?.name ?? "",
          campaign: r.campaign?.name ?? "",
          status: r.ad_group_ad?.status ?? "",
        }));
    }

    const preview = ads.map(a => ({
      ad_id: a.ad_id,
      ad_group: a.ad_group_name,
      ad_type: a.ad_type,
      from: a.current_final_urls,
      to: [newFinalUrl],
    }));

    if (!execute) {
      return {
        customer_id: cleanId,
        campaign_id: campaignId,
        dry_run: true,
        mechanism,
        ads_to_update: adIds.length,
        non_editable_ad_ids: nonEditable,
        other_links: otherLinks,
        preview,
        write_guards: guard.report,
        note: "Set execute=true to apply these changes. Ads keep their IDs and status; Google re-reviews each edited ad. other_links share the same Ad and change too.",
      };
    }

    if (nonEditable.length > 0) {
      throw new Error(
        `Refusing to apply: ${nonEditable.length} ad(s) in campaign ${campaignId} are not RESPONSIVE_SEARCH_AD or DEMAND_GEN_MULTI_ASSET_AD; their final_urls cannot be edited via the API. Ad IDs: ${nonEditable.join(", ")}`
      );
    }

    if (opts.expected_old !== undefined) {
      const campaignName = (rows as any[])[0]?.campaign?.name ?? "";
      assertExpectedOld(
        "google_ads_update_campaign_ad_urls",
        `campaign "${campaignName}" (id ${campaignId})`,
        ads.map(a => ({ field: `ad ${a.ad_id}.final_urls`, expected: [opts.expected_old], current: a.current_final_urls, kind: "set" as const }))
      );
    }

    if (adIds.length > 0) {
      await withResilience(
        () => customer.ads.update(
          adIds.map(id => ({ resource_name: buildAdResourceName(cleanId, id), final_urls: [newFinalUrl] })) as any
        ),
        "updateCampaignAdUrls.update"
      );
    }

    await this.autoLabelCreated(customerId, ads.map(a => a.resource_name).filter(Boolean), "ad");
    const change_log = await this.captureFinalUrlChanges(
      (rows as any[])
        .filter((r) => r.ad_group_ad?.resource_name)
        .map((r) => ({
          customer_id: cleanId,
          tool: "google_ads_update_campaign_ad_urls",
          entity_type: "ad" as const,
          resource_name: r.ad_group_ad.resource_name as string,
          entity: `ad (id ${r.ad_group_ad?.ad?.id}) in ad group "${r.ad_group?.name ?? ""}" (id ${String(r.ad_group_ad.resource_name).match(/adGroupAds\/(\d+)~/)?.[1] ?? ""})`,
          campaign_id: String(campaignId),
          ...(r.campaign?.name ? { campaign_name: r.campaign.name as string } : {}),
          before: [...(r.ad_group_ad?.ad?.final_urls ?? [])],
          after: [newFinalUrl],
        }))
    );

    return {
      customer_id: cleanId,
      campaign_id: campaignId,
      dry_run: false,
      mechanism,
      change_log,
      ads_updated: adIds.length,
      updated_ad_ids: adIds,
      other_links: otherLinks,
      new_final_url: newFinalUrl,
      preview,
      write_guards: guard.report,
      ...(await guard.logOverride()),
    };
  }

  async updateAdFinalUrls(
    customerId: string,
    adGroupId: string,
    adIds: string[],
    newFinalUrl: string,
    confirm = false,
    opts: { expected_old?: string } & WriteGuardOpts = {},
  ) {
    // In-place edit via AdService: `ads.update([{resource_name: ads/{id},
    // final_urls}])`. Same ad ID, ad-level history kept; Google re-reviews the
    // ad. This used to be clone-and-swap on the premise that RSA final_urls is
    // "API-immutable" -- false (verified live 2026-10-07). IMMUTABLE_FIELD is
    // what AdGroupAdService returns for a nested `ad` update, a different
    // service. Never clone to change a URL: it resets every ad's history.
    // Note an Ad resource can be linked into several ad groups; AdService
    // edits the shared Ad, so every link changes (surfaced as other_links).
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");

    if (!/^https?:\/\//i.test(newFinalUrl)) {
      throw new Error(`new_final_url must start with http:// or https://, got: ${newFinalUrl}`);
    }
    if (!adIds || adIds.length === 0) {
      throw new Error("ad_ids must contain at least one ad ID.");
    }
    const guard = await this.urlWriteGuard(
      customerId,
      "google_ads_update_ad_final_urls",
      `${adIds.length} ad(s) in ad group ${adGroupId}`,
      [{ field: "new_final_url", kind: "final_url", value: newFinalUrl }],
      opts,
      confirm
    );

    const cleanAgId = sanitizeNumericId(adGroupId);
    const cleanAdIds = adIds.map(sanitizeNumericId);

    const rows = await withResilience(
      () => customer.query(`
        SELECT
          ad_group_ad.resource_name,
          ad_group_ad.ad.id,
          ad_group_ad.ad.type,
          ad_group_ad.ad.final_urls,
          ad_group_ad.status,
          ad_group.id,
          ad_group.name,
          campaign.name
        FROM ad_group_ad
        WHERE ad_group_ad.ad.id IN (${cleanAdIds.join(",")})
          AND ad_group_ad.status != 'REMOVED'
      `),
      "updateAdFinalUrls.query"
    );

    const all = (rows as any[]).map(r => ({
      resource_name: r.ad_group_ad?.resource_name as string,
      ad_id: String(r.ad_group_ad?.ad?.id ?? ""),
      ad_type: r.ad_group_ad?.ad?.type ?? 0,
      current_final_urls: r.ad_group_ad?.ad?.final_urls ?? [],
      ad_group_id: String(r.ad_group?.id ?? ""),
      ad_group_name: r.ad_group?.name ?? "",
      campaign_name: r.campaign?.name ?? "",
      status: r.ad_group_ad?.status ?? 0,
    }));
    const found = all.filter(a => a.ad_group_id === cleanAgId);
    // Links to the same Ad in OTHER ad groups -- an AdService edit changes them too.
    const otherLinks = all
      .filter(a => a.ad_group_id !== cleanAgId)
      .map(a => ({ ad_id: a.ad_id, ad_group: a.ad_group_name, campaign: a.campaign_name, status: a.status }));

    // Editable in place: RSA (15) and Demand Gen multi-asset (40) -- both
    // are Ad-level fields edited through AdService (DG copy edits go the same
    // way, see updateDemandGenMultiAssetAd). Video (30) really does reject final_urls
    // updates -- refuse rather than half-apply.
    const EDITABLE_TYPES = new Set<number | string>([15, "RESPONSIVE_SEARCH_AD", 40, "DEMAND_GEN_MULTI_ASSET_AD"]);
    const nonRsa = found.filter(a => !EDITABLE_TYPES.has(a.ad_type));
    const foundIds = new Set(found.map(a => a.ad_id));
    const missing = cleanAdIds.filter(id => !foundIds.has(id));

    const preview = found.map(a => ({
      ad_id: a.ad_id,
      ad_group: a.ad_group_name,
      status: a.status,
      ad_type: a.ad_type,
      from: a.current_final_urls,
      to: [newFinalUrl],
    }));
    const mechanism = "in-place update via AdService (ads.update) -- same ad ID, history kept";

    if (!confirm) {
      return {
        customer_id: cleanId,
        ad_group_id: adGroupId,
        dry_run: true,
        mechanism,
        ads_to_update: found.length,
        missing_ad_ids: missing,
        non_rsa_ad_ids: nonRsa.map(a => a.ad_id),
        other_links: otherLinks,
        preview,
        write_guards: guard.report,
        note: "Set confirm=true to apply. Ads keep their IDs and status; Google re-reviews each edited ad. other_links share the same Ad and change too.",
      };
    }

    if (missing.length > 0) {
      throw new Error(
        `Refusing to apply: ${missing.length} ad ID(s) not found in ad group ${adGroupId}: ${missing.join(", ")}`
      );
    }
    if (nonRsa.length > 0) {
      throw new Error(
        `Refusing to apply: ${nonRsa.length} ad(s) are not RESPONSIVE_SEARCH_AD or DEMAND_GEN_MULTI_ASSET_AD; their final_urls cannot be edited via the API. Ad IDs: ${nonRsa.map(a => a.ad_id).join(", ")}`
      );
    }

    if (opts.expected_old !== undefined) {
      assertExpectedOld(
        "google_ads_update_ad_final_urls",
        `ad group "${found[0]?.ad_group_name ?? ""}" (id ${adGroupId})`,
        found.map(a => ({ field: `ad ${a.ad_id}.final_urls`, expected: [opts.expected_old], current: a.current_final_urls, kind: "set" as const }))
      );
    }

    const updatedIds = found.map(a => a.ad_id);
    await withResilience(
      () => customer.ads.update(
        updatedIds.map(id => ({ resource_name: buildAdResourceName(cleanId, id), final_urls: [newFinalUrl] })) as any
      ),
      "updateAdFinalUrls.mutate"
    );
    await this.autoLabelCreated(customerId, found.map(a => a.resource_name).filter(Boolean), "ad");
    const change_log = await this.captureFinalUrlChanges(
      found
        .filter((a) => a.resource_name)
        .map((a) => ({
          customer_id: cleanId,
          tool: "google_ads_update_ad_final_urls",
          entity_type: "ad" as const,
          resource_name: a.resource_name,
          entity: `ad (id ${a.ad_id}) in ad group "${a.ad_group_name}" (id ${a.ad_group_id})`,
          before: [...a.current_final_urls],
          after: [newFinalUrl],
        }))
    );

    return {
      customer_id: cleanId,
      ad_group_id: adGroupId,
      dry_run: false,
      change_log,
      mechanism,
      ads_updated: updatedIds.length,
      updated_ad_ids: updatedIds,
      other_links: otherLinks,
      new_final_url: newFinalUrl,
      write_guards: guard.report,
      ...(await guard.logOverride()),
    };
  }

  /**
   * Update RSA headline/description text IN PLACE via AdService
   * (customer.ads.update), same ad ID, no clone/pause -- the same mechanism
   * updateAdFinalUrls uses for final_urls (Google's own
   * update_responsive_search_ad.py sample updates text the same way). Payload shape:
   * `customer.ads.update([{resource_name: "customers/X/ads/Y", responsive_search_ad: {...}}])`
   * -- responsive_search_ad is a TOP-LEVEL field on the Ad resource, not
   * nested under an "ad" sub-field (that nesting is the AdGroupAd shape,
   * a different resource).
   *
   * IMPORTANT: an Ad resource can be linked into more than one ad_group_ad
   * (confirmed live: some client ads are shared between a base campaign
   * and an experiment-page campaign). AdService.update mutates the shared
   * Ad resource, so ONE call here changes every ad_group_ad that links it.
   * Both dry-run and confirm paths surface every affected link so a caller
   * scoped to reviewing just one of them isn't surprised.
   */
  async updateResponsiveSearchAdText(
    customerId: string,
    adId: string,
    updates: {
      headlines?: Array<string | { text: string; pinned_position?: number }>;
      descriptions?: Array<string | { text: string; pinned_position?: number }>;
    },
    confirm = false,
    opts: { expected_old?: { headlines?: string[]; descriptions?: string[] } } = {},
  ) {
    const customer = this.getCustomer(customerId);
    const cleanId = customerId.replace(/-/g, "");
    const cleanAdId = sanitizeNumericId(adId);

    if (!updates.headlines && !updates.descriptions) {
      throw new Error("Must provide headlines and/or descriptions to update.");
    }

    const rows = await withResilience(
      () => customer.query(`
        SELECT
          ad_group_ad.resource_name,
          ad_group_ad.ad.id,
          ad_group_ad.ad.type,
          ad_group_ad.ad.responsive_search_ad.headlines,
          ad_group_ad.ad.responsive_search_ad.descriptions,
          ad_group_ad.ad.responsive_search_ad.path1,
          ad_group_ad.ad.responsive_search_ad.path2,
          ad_group_ad.ad.final_urls,
          ad_group_ad.status,
          ad_group.id,
          ad_group.name,
          campaign.id,
          campaign.name
        FROM ad_group_ad
        WHERE ad_group_ad.ad.id = ${cleanAdId}
          AND ad_group_ad.status != 'REMOVED'
      `),
      "updateResponsiveSearchAdText.query"
    );

    if (!rows || rows.length === 0) {
      throw new Error(`Ad ${adId} not found (or removed).`);
    }

    const first: any = rows[0];
    const adType = first.ad_group_ad?.ad?.type;
    if (adType !== 15 && adType !== "RESPONSIVE_SEARCH_AD") {
      throw new Error(
        `Ad ${adId} is type ${adType}, not RESPONSIVE_SEARCH_AD. This tool only edits RSA text.`
      );
    }

    const rsa = first.ad_group_ad?.ad?.responsive_search_ad ?? {};

    // Reverse-map ServedAssetFieldType enum -> pinned_position (mirrors createResponsiveSearchAd).
    const HEADLINE_PIN_REV: Record<number, number> = { 2: 1, 3: 2, 4: 3 };
    const DESCRIPTION_PIN_REV: Record<number, number> = { 5: 1, 6: 2 };
    // And the forward map, for building the payload from pinned_position.
    const HEADLINE_PIN_MAP: Record<number, number> = { 1: 2, 2: 3, 3: 4 };
    const DESCRIPTION_PIN_MAP: Record<number, number> = { 1: 5, 2: 6 };

    const currentHeadlines: Array<{ text: string; pinned_position?: number }> = (rsa.headlines ?? []).map(
      (h: any) => ({
        text: h.text,
        ...(h.pinned_field && HEADLINE_PIN_REV[h.pinned_field] ? { pinned_position: HEADLINE_PIN_REV[h.pinned_field] } : {}),
      })
    );
    const currentDescriptions: Array<{ text: string; pinned_position?: number }> = (rsa.descriptions ?? []).map(
      (d: any) => ({
        text: d.text,
        ...(d.pinned_field && DESCRIPTION_PIN_REV[d.pinned_field] ? { pinned_position: DESCRIPTION_PIN_REV[d.pinned_field] } : {}),
      })
    );

    const newHeadlines = updates.headlines?.map(h => (typeof h === "string" ? { text: h } : h));
    const newDescriptions = updates.descriptions?.map(d => (typeof d === "string" ? { text: d } : d));

    // Validate the resulting FULL ad (changed field(s) plus whatever's
    // untouched), same lint rules create_responsive_search_ad enforces.
    // requirePathSegments: false -- this edits an existing live ad, it's not
    // authoring a new one; a path1/path2 this ad never had isn't a defect.
    // enforceAssetFloor: false -- same reasoning; the 15/4 house floor is for
    // ads being authored, not for editing text on an ad that predates it.
    const validation = validateRsa({
      headlines: (newHeadlines ?? currentHeadlines).map(h => h.text),
      descriptions: (newDescriptions ?? currentDescriptions).map(d => d.text),
      final_urls: first.ad_group_ad?.ad?.final_urls ?? [],
      path1: rsa.path1 ?? "",
      path2: rsa.path2 ?? "",
      labels: ["__auto_claude_label__"],
      requirePathSegments: false,
      enforceAssetFloor: false,
    });
    if (!validation.valid) {
      throw new Error("RSA validation failed:\n" + validation.errors.join("\n"));
    }

    const diff = (before: Array<{ text: string }>, after?: Array<{ text: string }>) => {
      if (!after) return [];
      const changes: Array<{ index: number; from: string; to: string }> = [];
      after.forEach((a, i) => {
        const b = before[i]?.text;
        if (b !== a.text) changes.push({ index: i, from: b ?? "(none)", to: a.text });
      });
      return changes;
    };

    const affectedLinks = (rows as any[]).map(r => ({
      resource_name: r.ad_group_ad?.resource_name,
      ad_group_id: String(r.ad_group?.id ?? ""),
      ad_group_name: r.ad_group?.name ?? "",
      campaign: r.campaign?.name ?? "",
      status: r.ad_group_ad?.status,
    }));

    const headlineChanges = diff(currentHeadlines, newHeadlines);
    const descriptionChanges = diff(currentDescriptions, newDescriptions);

    if (!confirm) {
      return {
        customer_id: cleanId,
        ad_id: cleanAdId,
        dry_run: true,
        mechanism: "in-place update via AdService (customer.ads.update)",
        affected_ad_group_ad_links: affectedLinks,
        shared_across_multiple_ad_groups: affectedLinks.length > 1,
        headline_changes: headlineChanges,
        description_changes: descriptionChanges,
        note: "Set confirm=true to apply. Edits the shared Ad resource directly -- if shared_across_multiple_ad_groups is true, EVERY link above gets this change in one mutation, not just the one you queried for.",
      };
    }

    // NOTE: responsive_search_ad is a TOP-LEVEL field on the Ad resource
    // (IAd), not nested under an "ad" sub-field -- that nesting is the
    // AdGroupAd shape (ad_group_ad.ad.responsive_search_ad), which is a
    // DIFFERENT resource from what customer.ads.update() takes. Confirmed
    // against node_modules/google-ads-node's IAd interface directly.
    if (opts.expected_old) {
      assertExpectedOld("google_ads_update_responsive_search_ad_text", `ad ${cleanAdId} in ad group "${first.ad_group?.name ?? ""}"`, [
        { field: "headlines", expected: opts.expected_old.headlines, current: currentHeadlines.map(h => h.text), kind: "set" },
        { field: "descriptions", expected: opts.expected_old.descriptions, current: currentDescriptions.map(d => d.text), kind: "set" },
      ]);
    }

    const adUpdate: any = { resource_name: buildAdResourceName(cleanId, cleanAdId) };
    if (newHeadlines) {
      adUpdate.responsive_search_ad = {
        ...(adUpdate.responsive_search_ad ?? {}),
        headlines: newHeadlines.map(h => ({
          text: h.text,
          ...(h.pinned_position && HEADLINE_PIN_MAP[h.pinned_position] ? { pinned_field: HEADLINE_PIN_MAP[h.pinned_position] } : {}),
        })),
      };
    }
    if (newDescriptions) {
      adUpdate.responsive_search_ad = {
        ...(adUpdate.responsive_search_ad ?? {}),
        descriptions: newDescriptions.map(d => ({
          text: d.text,
          ...(d.pinned_position && DESCRIPTION_PIN_MAP[d.pinned_position] ? { pinned_field: DESCRIPTION_PIN_MAP[d.pinned_position] } : {}),
        })),
      };
    }

    await withResilience(() => customer.ads.update([adUpdate]), "updateResponsiveSearchAdText.mutate");

    // Label every linked ad_group_ad -- the mutate above touched the shared
    // Ad resource, so every link that shares it just got this change too.
    await this.autoLabelCreated(customerId, affectedLinks.map(l => l.resource_name).filter(Boolean), "ad");

    return {
      customer_id: cleanId,
      ad_id: cleanAdId,
      dry_run: false,
      mechanism: "in-place update via AdService (customer.ads.update)",
      affected_ad_group_ad_links: affectedLinks,
      shared_across_multiple_ad_groups: affectedLinks.length > 1,
      headline_changes: headlineChanges,
      description_changes: descriptionChanges,
    };
  }

  // ============================================
  // REPORTING METHODS
  // ============================================

  // Get keyword performance report
  async getKeywordPerformance(customerId: string, options: {
    startDate: string; // YYYY-MM-DD
    endDate: string;   // YYYY-MM-DD
    keywordTextContains?: string;
    campaignIds?: string[];
    adGroupIds?: string[];
  }) {
    requireGaqlDate(options.startDate, "start_date");
    requireGaqlDate(options.endDate, "end_date");
    const customer = this.getCustomer(customerId);

    let query = `
      SELECT
        campaign.id,
        campaign.name,
        ad_group.id,
        ad_group.name,
        ad_group_criterion.criterion_id,
        ad_group_criterion.keyword.text,
        ad_group_criterion.keyword.match_type,
        ad_group_criterion.status,
        ad_group_criterion.quality_info.quality_score,
        ad_group_criterion.quality_info.creative_quality_score,
        ad_group_criterion.quality_info.post_click_quality_score,
        ad_group_criterion.quality_info.search_predicted_ctr,
        metrics.impressions,
        metrics.clicks,
        metrics.ctr,
        metrics.cost_micros,
        metrics.average_cpc,
        metrics.conversions,
        metrics.conversions_value,
        metrics.all_conversions,
        metrics.all_conversions_value,
        metrics.cost_per_conversion,
        metrics.conversions_from_interactions_rate,
        metrics.search_impression_share,
        metrics.search_top_impression_share,
        metrics.search_absolute_top_impression_share,
        metrics.search_rank_lost_impression_share
      FROM keyword_view
      WHERE segments.date BETWEEN '${options.startDate}' AND '${options.endDate}'
    `;

    if (options.keywordTextContains) {
      query += ` AND ad_group_criterion.keyword.text LIKE '%${escapeGaqlString(options.keywordTextContains)}%'`;
    }
    if (options.campaignIds && options.campaignIds.length > 0) {
      query += ` AND campaign.id IN (${options.campaignIds.map(sanitizeNumericId).join(",")})`;
    }
    if (options.adGroupIds && options.adGroupIds.length > 0) {
      query += ` AND ad_group.id IN (${options.adGroupIds.map(sanitizeNumericId).join(",")})`;
    }

    query += ` ORDER BY metrics.cost_micros DESC`;

    const result = await withResilience(() => customer.query(query), "getKeywordPerformance");
    return safeResponse(result, "getKeywordPerformance");
  }

  // Get keyword performance with conversion breakdowns
  async getKeywordPerformanceWithConversions(customerId: string, options: {
    startDate: string;
    endDate: string;
    keywordTextContains?: string;
    campaignIds?: string[];
    adGroupIds?: string[];
  }) {
    requireGaqlDate(options.startDate, "start_date");
    requireGaqlDate(options.endDate, "end_date");
    const customer = this.getCustomer(customerId);

    let query = `
      SELECT
        campaign.id,
        campaign.name,
        ad_group.id,
        ad_group.name,
        ad_group_criterion.criterion_id,
        ad_group_criterion.keyword.text,
        ad_group_criterion.keyword.match_type,
        ad_group_criterion.status,
        ad_group_criterion.quality_info.quality_score,
        ad_group_criterion.quality_info.creative_quality_score,
        ad_group_criterion.quality_info.post_click_quality_score,
        ad_group_criterion.quality_info.search_predicted_ctr,
        metrics.conversions,
        metrics.conversions_value,
        metrics.all_conversions,
        metrics.all_conversions_value,
        segments.conversion_action_name,
        segments.conversion_action
      FROM keyword_view
      WHERE segments.date BETWEEN '${options.startDate}' AND '${options.endDate}'
    `;

    if (options.keywordTextContains) {
      query += ` AND ad_group_criterion.keyword.text LIKE '%${escapeGaqlString(options.keywordTextContains)}%'`;
    }
    if (options.campaignIds && options.campaignIds.length > 0) {
      query += ` AND campaign.id IN (${options.campaignIds.map(sanitizeNumericId).join(",")})`;
    }
    if (options.adGroupIds && options.adGroupIds.length > 0) {
      query += ` AND ad_group.id IN (${options.adGroupIds.map(sanitizeNumericId).join(",")})`;
    }

    query += ` ORDER BY ad_group_criterion.keyword.text, segments.conversion_action_name`;

    const result = await withResilience(() => customer.query(query), "getKeywordPerformanceWithConversions");
    return safeResponse(result, "getKeywordPerformanceWithConversions");
  }

  // Get search term report
  async getSearchTermReport(customerId: string, options: {
    startDate: string;
    endDate: string;
    keywordTextContains?: string;
    searchTermContains?: string;
    campaignIds?: string[];
    adGroupIds?: string[];
  }) {
    requireGaqlDate(options.startDate, "start_date");
    requireGaqlDate(options.endDate, "end_date");
    const customer = this.getCustomer(customerId);

    let query = `
      SELECT
        campaign.id,
        campaign.name,
        ad_group.id,
        ad_group.name,
        search_term_view.search_term,
        search_term_view.status,
        metrics.impressions,
        metrics.clicks,
        metrics.ctr,
        metrics.cost_micros,
        metrics.average_cpc,
        metrics.conversions,
        metrics.conversions_value,
        metrics.all_conversions,
        metrics.all_conversions_value,
        metrics.cost_per_conversion,
        metrics.conversions_from_interactions_rate
      FROM search_term_view
      WHERE segments.date BETWEEN '${options.startDate}' AND '${options.endDate}'
    `;
    if (options.searchTermContains) {
      query += ` AND search_term_view.search_term LIKE '%${escapeGaqlString(options.searchTermContains)}%'`;
    }
    if (options.campaignIds && options.campaignIds.length > 0) {
      query += ` AND campaign.id IN (${options.campaignIds.map(sanitizeNumericId).join(",")})`;
    }
    if (options.adGroupIds && options.adGroupIds.length > 0) {
      query += ` AND ad_group.id IN (${options.adGroupIds.map(sanitizeNumericId).join(",")})`;
    }

    query += ` ORDER BY metrics.impressions DESC`;

    const result = await withResilience(() => customer.query(query), "getSearchTermReport");
    return safeResponse(result, "getSearchTermReport");
  }

  // Get search term report with conversion breakdowns
  async getSearchTermReportWithConversions(customerId: string, options: {
    startDate: string;
    endDate: string;
    keywordTextContains?: string;
    searchTermContains?: string;
    campaignIds?: string[];
    adGroupIds?: string[];
  }) {
    requireGaqlDate(options.startDate, "start_date");
    requireGaqlDate(options.endDate, "end_date");
    const customer = this.getCustomer(customerId);

    let query = `
      SELECT
        campaign.id,
        campaign.name,
        ad_group.id,
        ad_group.name,
        search_term_view.search_term,
        search_term_view.status,
        metrics.impressions,
        metrics.clicks,
        metrics.ctr,
        metrics.cost_micros,
        metrics.average_cpc,
        metrics.conversions,
        metrics.all_conversions,
        segments.conversion_action_name,
        segments.conversion_action
      FROM search_term_view
      WHERE segments.date BETWEEN '${options.startDate}' AND '${options.endDate}'
    `;

    if (options.searchTermContains) {
      query += ` AND search_term_view.search_term LIKE '%${escapeGaqlString(options.searchTermContains)}%'`;
    }
    if (options.campaignIds && options.campaignIds.length > 0) {
      query += ` AND campaign.id IN (${options.campaignIds.map(sanitizeNumericId).join(",")})`;
    }
    if (options.adGroupIds && options.adGroupIds.length > 0) {
      query += ` AND ad_group.id IN (${options.adGroupIds.map(sanitizeNumericId).join(",")})`;
    }

    query += ` ORDER BY search_term_view.search_term, segments.conversion_action_name`;

    const result = await withResilience(() => customer.query(query), "getSearchTermReportWithConversions");
    return safeResponse(result, "getSearchTermReportWithConversions");
  }

  // Get ad performance report
  async getAdPerformance(customerId: string, options: {
    startDate: string;
    endDate: string;
    campaignIds?: string[];
    adGroupIds?: string[];
  }) {
    requireGaqlDate(options.startDate, "start_date");
    requireGaqlDate(options.endDate, "end_date");
    const customer = this.getCustomer(customerId);

    let query = `
      SELECT
        campaign.id,
        campaign.name,
        ad_group.id,
        ad_group.name,
        ad_group_ad.ad.id,
        ad_group_ad.ad.type,
        ad_group_ad.ad.final_urls,
        ad_group_ad.ad.responsive_search_ad.headlines,
        ad_group_ad.ad.responsive_search_ad.descriptions,
        ad_group_ad.ad.responsive_search_ad.path1,
        ad_group_ad.ad.responsive_search_ad.path2,
        ad_group_ad.ad_strength,
        ad_group_ad.status,
        ad_group_ad.policy_summary.approval_status,
        ad_group_ad.policy_summary.review_status,
        metrics.impressions,
        metrics.clicks,
        metrics.ctr,
        metrics.cost_micros,
        metrics.average_cpc,
        metrics.conversions,
        metrics.conversions_value,
        metrics.all_conversions,
        metrics.all_conversions_value,
        metrics.cost_per_conversion,
        metrics.conversions_from_interactions_rate
      FROM ad_group_ad
      WHERE segments.date BETWEEN '${options.startDate}' AND '${options.endDate}'
    `;

    if (options.campaignIds && options.campaignIds.length > 0) {
      query += ` AND campaign.id IN (${options.campaignIds.map(sanitizeNumericId).join(",")})`;
    }
    if (options.adGroupIds && options.adGroupIds.length > 0) {
      query += ` AND ad_group.id IN (${options.adGroupIds.map(sanitizeNumericId).join(",")})`;
    }

    query += ` ORDER BY metrics.impressions DESC`;

    const result = await withResilience(() => customer.query(query), "getAdPerformance");
    return safeResponse(result, "getAdPerformance");
  }

  // Get ad performance with conversion breakdowns
  async getAdPerformanceWithConversions(customerId: string, options: {
    startDate: string;
    endDate: string;
    campaignIds?: string[];
    adGroupIds?: string[];
  }) {
    requireGaqlDate(options.startDate, "start_date");
    requireGaqlDate(options.endDate, "end_date");
    const customer = this.getCustomer(customerId);

    let query = `
      SELECT
        campaign.id,
        campaign.name,
        ad_group.id,
        ad_group.name,
        ad_group_ad.ad.id,
        ad_group_ad.ad.type,
        ad_group_ad.ad.final_urls,
        ad_group_ad.ad.responsive_search_ad.headlines,
        ad_group_ad.ad.responsive_search_ad.descriptions,
        ad_group_ad.ad.responsive_search_ad.path1,
        ad_group_ad.ad.responsive_search_ad.path2,
        ad_group_ad.ad_strength,
        ad_group_ad.status,
        ad_group_ad.policy_summary.approval_status,
        ad_group_ad.policy_summary.review_status,
        metrics.impressions,
        metrics.clicks,
        metrics.ctr,
        metrics.cost_micros,
        metrics.average_cpc,
        metrics.conversions,
        metrics.all_conversions,
        segments.conversion_action_name,
        segments.conversion_action
      FROM ad_group_ad
      WHERE segments.date BETWEEN '${options.startDate}' AND '${options.endDate}'
    `;

    if (options.campaignIds && options.campaignIds.length > 0) {
      query += ` AND campaign.id IN (${options.campaignIds.map(sanitizeNumericId).join(",")})`;
    }
    if (options.adGroupIds && options.adGroupIds.length > 0) {
      query += ` AND ad_group.id IN (${options.adGroupIds.map(sanitizeNumericId).join(",")})`;
    }

    query += ` ORDER BY ad_group_ad.ad.id, segments.conversion_action_name`;

    const result = await withResilience(() => customer.query(query), "getAdPerformanceWithConversions");
    return safeResponse(result, "getAdPerformanceWithConversions");
  }

  // Campaign diagnostics: current status/serving/budget fields plus
  // last-7-days metrics. No status filter: a paused or removed campaign is
  // the commonest answer to "why isn't this spending", and its recent spend
  // must not vanish from the window (incident 2026-10-06). campaign.status is
  // selected so callers can see which rows are not ENABLED.
  async getCampaignDiagnostics(customerId: string, campaignIds?: string[]) {
    const customer = this.getCustomer(customerId);
    let diagQuery = `
      SELECT
        campaign.id,
        campaign.name,
        campaign.status,
        campaign.serving_status,
        campaign.primary_status,
        campaign.primary_status_reasons,
        campaign.bidding_strategy_type,
        campaign_budget.amount_micros,
        campaign_budget.status,
        campaign_budget.delivery_method,
        metrics.cost_micros,
        metrics.impressions,
        metrics.clicks,
        metrics.conversions
      FROM campaign
      WHERE segments.date DURING LAST_7_DAYS
    `;
    if (campaignIds && campaignIds.length > 0) {
      diagQuery += ` AND campaign.id IN (${campaignIds.map(sanitizeNumericId).join(",")})`;
    }
    diagQuery += ` ORDER BY metrics.cost_micros ASC`;

    const diagResult = await withResilience(() => customer.query(diagQuery), "getCampaignDiagnostics");
    return safeResponse(diagResult, "getCampaignDiagnostics");
  }

  // List available conversion actions
  async listConversionActions(customerId: string) {
    const customer = this.getCustomer(customerId);

    const query = `
      SELECT
        conversion_action.id,
        conversion_action.name,
        conversion_action.category,
        conversion_action.type,
        conversion_action.status
      FROM conversion_action
      WHERE conversion_action.status = 'ENABLED'
      ORDER BY conversion_action.name
    `;

    const result = await withResilience(() => customer.query(query), "listConversionActions");
    return safeResponse(result, "listConversionActions");
  }

  // Validate an ad without creating it
  async validateAd(_customerId: string, ad: {
    headlines: string[];
    descriptions: string[];
    final_urls: string[];
    path1?: string;
    path2?: string;
    labels?: string[];
    enforceAssetFloor?: boolean;
    acronyms?: string[];
  }) {
    // Delegates to the pure validateRsa() function so the logic can be
    // unit-tested without instantiating the full manager. Enforces path1,
    // path2, and at least 1 label in addition to the headline/description/
    // final_url rules that were already in place.
    // Editorial-policy findings (editorialWarnings.ts) pass creation and fail
    // in Google's review, so they come back as warnings and never set
    // valid: false.
    return { ...validateRsa(ad), warnings: checkEditorialPolicy(ad) };
  }

  // Get search term category insights for a campaign (with trend comparison)
  async getSearchTermInsights(customerId: string, options: {
    campaignId: string;
    startDate: string;
    endDate: string;
    compareStartDate?: string;
    compareEndDate?: string;
  }) {
    const customer = this.getCustomer(customerId);
    const safeCampaignId = sanitizeNumericId(options.campaignId);
    const safeStartDate = escapeGaqlString(options.startDate);
    const safeEndDate = escapeGaqlString(options.endDate);

    // Current period - get categories with metrics. resource_name carries the
    // exact category id: the parsed int64 `id` loses its low digits past 2^53.
    const currentQuery =
      `SELECT campaign_search_term_insight.campaign_id, campaign_search_term_insight.category_label, campaign_search_term_insight.id, campaign_search_term_insight.resource_name, metrics.clicks, metrics.impressions, metrics.conversions, metrics.conversions_value FROM campaign_search_term_insight WHERE campaign_search_term_insight.campaign_id = '` + safeCampaignId + `' AND segments.date BETWEEN '` + safeStartDate + `' AND '` + safeEndDate + `'`;

    const currentResults = await withResilience(() => customer.query(currentQuery), "getSearchTermInsights.current");

    // If comparison dates provided, get previous period too
    let previousResults: any[] = [];
    if (options.compareStartDate && options.compareEndDate) {
      const safeCompStart = escapeGaqlString(options.compareStartDate);
      const safeCompEnd = escapeGaqlString(options.compareEndDate);
      const prevQuery =
        `SELECT campaign_search_term_insight.campaign_id, campaign_search_term_insight.category_label, campaign_search_term_insight.id, metrics.clicks, metrics.impressions, metrics.conversions, metrics.conversions_value FROM campaign_search_term_insight WHERE campaign_search_term_insight.campaign_id = '` + safeCampaignId + `' AND segments.date BETWEEN '` + safeCompStart + `' AND '` + safeCompEnd + `'`;
      previousResults = await withResilience(() => customer.query(prevQuery), "getSearchTermInsights.previous");
    }

    // Build previous period lookup by category label
    const prevByCategory: Record<string, any> = {};
    for (const row of previousResults) {
      const label = row.campaign_search_term_insight?.category_label || "unknown";
      if (!prevByCategory[label]) {
        prevByCategory[label] = { clicks: 0, impressions: 0, conversions: 0, conversions_value: 0 };
      }
      prevByCategory[label].clicks += row.metrics?.clicks || 0;
      prevByCategory[label].impressions += row.metrics?.impressions || 0;
      prevByCategory[label].conversions += row.metrics?.conversions || 0;
      prevByCategory[label].conversions_value += row.metrics?.conversions_value || 0;
    }

    // Aggregate current period and compute trends
    const currentByCategory: Record<string, any> = {};
    for (const row of currentResults) {
      const label = row.campaign_search_term_insight?.category_label || "unknown";
      const id = exactInsightId(row.campaign_search_term_insight);
      if (!currentByCategory[label]) {
        currentByCategory[label] = { id, clicks: 0, impressions: 0, conversions: 0, conversions_value: 0 };
      }
      currentByCategory[label].clicks += row.metrics?.clicks || 0;
      currentByCategory[label].impressions += row.metrics?.impressions || 0;
      currentByCategory[label].conversions += row.metrics?.conversions || 0;
      currentByCategory[label].conversions_value += row.metrics?.conversions_value || 0;
    }

    // Build output with trends
    const categories = Object.entries(currentByCategory).map(([label, curr]: [string, any]) => {
      const prev = prevByCategory[label];
      const result: any = {
        category: label,
        insight_id: curr.id,
        current_period: {
          clicks: curr.clicks,
          impressions: curr.impressions,
          conversions: curr.conversions,
          conversions_value: curr.conversions_value,
        },
      };

      if (prev) {
        result.previous_period = {
          clicks: prev.clicks,
          impressions: prev.impressions,
          conversions: prev.conversions,
          conversions_value: prev.conversions_value,
        };
        result.trends = {
          clicks_change: prev.clicks > 0 ? `${(((curr.clicks - prev.clicks) / prev.clicks) * 100).toFixed(0)}%` : (curr.clicks > 0 ? "+∞" : "0%"),
          impressions_change: prev.impressions > 0 ? `${(((curr.impressions - prev.impressions) / prev.impressions) * 100).toFixed(0)}%` : (curr.impressions > 0 ? "+∞" : "0%"),
          conversions_change: prev.conversions > 0 ? `${(((curr.conversions - prev.conversions) / prev.conversions) * 100).toFixed(0)}%` : (curr.conversions > 0 ? "+∞" : "0%"),
        };
      }

      return result;
    });

    // Sort by clicks descending
    categories.sort((a, b) => b.current_period.clicks - a.current_period.clicks);

    return safeResponse({
      campaign_id: options.campaignId,
      current_period: { start: options.startDate, end: options.endDate },
      compare_period: options.compareStartDate ? { start: options.compareStartDate, end: options.compareEndDate } : null,
      total_categories: categories.length,
      categories,
    }, "getSearchTermInsights");
  }

  // Get individual search terms within a specific insight category
  async getSearchTermInsightTerms(customerId: string, options: {
    campaignId: string;
    insightId: string;
    startDate: string;
    endDate: string;
  }) {
    const customer = this.getCustomer(customerId);
    const safeCampId = sanitizeNumericId(options.campaignId);
    const rawInsightId: unknown = options.insightId;
    if (typeof rawInsightId === "number" && !Number.isSafeInteger(rawInsightId)) {
      throw new Error(
        `insight_id must be passed as a string: ${rawInsightId} is past 2^53 and has already lost its low digits. ` +
          `Use the insight_id string google_ads_search_term_insights returned.`,
      );
    }
    const safeInsId = sanitizeNumericId(String(rawInsightId ?? ""));
    const safeStart = escapeGaqlString(options.startDate);
    const safeEnd = escapeGaqlString(options.endDate);

    // Google refuses segments.search_term unless segments.search_subcategory is
    // selected beside it (search_term_insight_error 4).
    const query =
      `SELECT campaign_search_term_insight.campaign_id, campaign_search_term_insight.category_label, campaign_search_term_insight.id, campaign_search_term_insight.resource_name, segments.search_subcategory, segments.search_term, metrics.clicks, metrics.impressions, metrics.conversions, metrics.conversions_value FROM campaign_search_term_insight WHERE campaign_search_term_insight.campaign_id = '` + safeCampId + `' AND campaign_search_term_insight.id = '` + safeInsId + `' AND segments.date BETWEEN '` + safeStart + `' AND '` + safeEnd + `'`;

    const result = await withResilience(() => customer.query(query), "getSearchTermInsightTerms");
    // Every row matched id = safeInsId; echo the exact digits, never the parsed
    // (rounded) int64.
    for (const row of result as any[]) {
      const insight = row?.campaign_search_term_insight;
      if (insight) insight.id = exactInsightId(insight) ?? safeInsId;
    }
    return safeResponse(result, "getSearchTermInsightTerms");
  }

  // Execute a raw GAQL query
  async executeGaql(customerId: string, query: string) {
    const customer = this.getCustomer(customerId);
    const result = await withResilience(() => customer.query(query), "executeGaql");
    // Google's REST API omits fields at their proto3 default value (e.g.
    // `false`) from the JSON body entirely -- backfill selected BOOL leaves
    // so an absent key never reads as "unknown" when it's really `false`.
    const backfilled = backfillOmittedBooleans(query, result as any[]);
    return safeResponse(backfilled, "executeGaql");
  }

  async keywordVolume(
    customerId: string,
    keywords: string[],
    geoTargetConstants: string[] = ["geoTargetConstants/2840"],
    language: string = "languageConstants/1000"
  ) {
    const customer = this.getCustomer(customerId);
    const response = await withResilience(
      () => customer.keywordPlanIdeas.generateKeywordHistoricalMetrics({
        customer_id: customerId.replace(/-/g, ""),
        keywords,
        geo_target_constants: geoTargetConstants,
        language,
        keyword_plan_network: enums.KeywordPlanNetwork.GOOGLE_SEARCH,
        include_adult_keywords: false,
      } as any),
      "keywordVolume"
    );

    const results = (response as any).results ?? [];
    return results.map((r: any) => ({
      keyword: r.text,
      avg_monthly_searches: r.keyword_metrics?.avg_monthly_searches ?? null,
      competition: r.keyword_metrics?.competition ?? null,
      competition_index: r.keyword_metrics?.competition_index ?? null,
      low_top_of_page_bid_micros: r.keyword_metrics?.low_top_of_page_bid_micros ?? null,
      high_top_of_page_bid_micros: r.keyword_metrics?.high_top_of_page_bid_micros ?? null,
    }));
  }
}

// ============================================
// MCP SERVER
// ============================================

// Lazily construct the manager so importing this module (e.g. from unit tests)
// has no side effects and doesn't require live credentials. The constructor
// resolves credentials and would throw at import time otherwise. Registering
// request handlers below is side-effect-free; the manager is only needed when
// a request actually fires (via getAdsManager()).
let _config: Config | null = null;
function getConfig(): Config {
  if (!_config) {
    _config = loadConfig();
  }
  return _config;
}

/** confirm_override / reason from a guarded tool's arguments (see runWriteGuard). */
function guardArgs(args: Record<string, unknown> | undefined): WriteGuardOpts {
  return {
    confirm_override: args?.confirm_override === true,
    reason: typeof args?.reason === "string" ? (args.reason as string) : undefined,
  };
}

let _adsManager: GoogleAdsManager | null = null;
function getAdsManager(): GoogleAdsManager {
  if (!_adsManager) {
    _adsManager = new GoogleAdsManager(getConfig());
  }
  return _adsManager;
}

// One Server with the tools/list and tools/call handlers. serveStdio() calls it
// once per connection (main()); tests call it through the exported `server`.
export function buildServer(): Server {
  const server = new Server(
    {
      name: __cliPkg.name,
      version: __cliPkg.version,
    },
    {
      capabilities: {
        tools: {},
      },
    }
  );
  server.setRequestHandler("tools/list", async () => ({ tools: buildToolList() }));
  server.setRequestHandler("tools/call", callTool);
  return server;
}

/**
 * Env var naming the tools that should be offered directly rather than
 * deferred behind tool search. Comma-separated tool names, e.g.
 * `GOOGLE_ADS_MCP_ALWAYS_LOAD=google_ads_get_client_context,google_ads_gaql_query`.
 * Unset or empty leaves the tool list exactly as it was.
 */
export const ALWAYS_LOAD_ENV_VAR = "GOOGLE_ADS_MCP_ALWAYS_LOAD";

/** `_meta` key a client reads to load a tool's schema up front. */
export const ALWAYS_LOAD_META_KEY = "anthropic/alwaysLoad";

/**
 * Stamp `_meta: {"anthropic/alwaysLoad": true}` onto every tool named in
 * ALWAYS_LOAD_ENV_VAR, merging onto any `_meta` the tool already carries.
 * Names that match no tool in the list are ignored — this is a hint, not a
 * contract, and a stale name in a launcher config must not break tools/list.
 */
export function applyAlwaysLoad(
  visibleTools: readonly Tool[],
  env: NodeJS.ProcessEnv = process.env,
): Tool[] {
  const names = new Set(
    (env[ALWAYS_LOAD_ENV_VAR] ?? "")
      .split(",")
      .map((name) => name.trim())
      .filter((name) => name.length > 0),
  );
  if (names.size === 0) return [...visibleTools];

  return visibleTools.map((tool) =>
    names.has(tool.name)
      ? {
          ...tool,
          _meta: { ...(tool._meta ?? {}), [ALWAYS_LOAD_META_KEY]: true },
        }
      : tool
  );
}

/**
 * The tools/list payload: write-gate filtering first, always-load stamping
 * second. Order matters — stamping must never resurrect a tool that
 * filterTools hid (a named write tool stays hidden in read-only mode).
 */
export function buildToolList(env: NodeJS.ProcessEnv = process.env): Tool[] {
  return applyAlwaysLoad(filterTools(tools, env), env);
}

// Settles when the startup auth check has finished, pass or fail. It never
// rejects. Tool calls wait for it, so none runs ahead of the check;
// initialize and tools/list do not.
let startupCheckSettled: Promise<void> = Promise.resolve();

// Handle tool calls
async function callTool(request: { params: { name: string; arguments?: Record<string, unknown> } }) {
  const { name, arguments: args } = request.params;
  await startupCheckSettled;

  try {
    assertWriteAllowed(name);
    switch (name) {
      case "google_ads_get_client_context": {
        const cwd = args?.working_directory as string;
        const resolution = getClientFromWorkingDir(getConfig(), cwd);

        if (resolution.match === "none") {
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({
                error: "No client found for working directory",
                working_directory: cwd,
                available_clients: Object.entries(getConfig().clients).map(([k, v]) => ({
                  key: k,
                  name: v.name,
                  folder: v.folder,
                })),
              }, null, 2),
            }],
          };
        }

        if (resolution.match === "several") {
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({
                ambiguous: true,
                error: "Multiple clients match this working directory — specify which account explicitly",
                working_directory: cwd,
                candidates: resolution.candidates.map((c) => ({
                  client_name: c.name,
                  customer_id: c.customer_id,
                  folder: c.folder,
                  mcc_id: c.mcc_customer_id || getConfig().google_ads.mcc_customer_id,
                })),
              }, null, 2),
            }],
          };
        }

        const client = resolution.client!;
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({
              client_name: client.name,
              customer_id: client.customer_id,
              folder: client.folder,
              mcc_id: client.mcc_customer_id || getConfig().google_ads.mcc_customer_id,
            }, null, 2),
          }],
        };
      }

      case "google_ads_list_campaigns": {
        const customerId = args?.customer_id as string || "";
        const campaigns = await getAdsManager().listCampaigns(customerId);
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify(campaigns, null, 2),
          }],
        };
      }

      case "google_ads_list_ad_groups": {
        const customerId = args?.customer_id as string || "";
        const campaignId = args?.campaign_id as string;
        const adGroups = await getAdsManager().listAdGroups(customerId, campaignId);
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify(adGroups, null, 2),
          }],
        };
      }

      case "google_ads_get_campaign_tracking": {
        const customerId = args?.customer_id as string || "";
        const campaignId = args?.campaign_id as string;
        const tracking = await getAdsManager().getCampaignTracking(customerId, campaignId);
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify(tracking, null, 2),
          }],
        };
      }

      case "google_ads_list_pending_changes": {
        const customerId = args?.customer_id as string || "";
        const pendingArgs = parsePendingChangesArgs(args);
        const pending = await getAdsManager().listPendingChanges(customerId, pendingArgs);
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify(pending, null, 2),
          }],
        };
      }

      case "google_ads_validate_ad": {
        const allowPartialAssets = args?.allow_partial_assets as boolean | undefined;
        const validation = await getAdsManager().validateAd("", {
          headlines: args?.headlines as string[],
          descriptions: args?.descriptions as string[],
          final_urls: args?.final_urls as string[],
          path1: args?.path1 as string | undefined,
          path2: args?.path2 as string | undefined,
          labels: args?.labels as string[] | undefined,
          enforceAssetFloor: !allowPartialAssets,
          acronyms: args?.acronyms as string[] | undefined,
        });
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify(validation, null, 2),
          }],
        };
      }

      case "google_ads_create_campaign": {
        const customerId = args?.customer_id as string || "";
        const daily_budget = args?.daily_budget as number;

        // Budget validation: reject $0 and negative budgets
        if (daily_budget !== undefined && daily_budget <= 0) {
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({ error: "daily_budget must be positive (in dollars, e.g., 10 = $10/day)" }, null, 2),
            }],
          };
        }

        // Campaign name sanitization: strip HTML tags
        const rawName = args?.name as string;
        const sanitizedName = rawName.replace(/<[^>]*>/g, "");
        if (sanitizedName !== rawName) {
          console.error(`[warning] Stripped HTML from campaign name: "${rawName}" -> "${sanitizedName}"`);
        }

        const result = await getAdsManager().createCampaign(customerId, {
          name: sanitizedName,
          budget_amount_micros: Math.round(daily_budget * 1000000),
          channel_type: args?.channel_type as "SEARCH" | "DEMAND_GEN" | undefined,
          bidding_strategy: args?.bidding_strategy as any,
          target_cpa: args?.target_cpa as number | undefined,
          target_cpc_cap: args?.target_cpc_cap as number | undefined,
          geo_target_ids: args?.geo_target_ids as string[] | undefined,
          language_id: args?.language_id as string | undefined,
          start_date: args?.start_date as string | undefined,
          end_date: args?.end_date as string | undefined,
          validate_only: args?.validate_only === true,
        }, guardArgs(args));
        if ((result as any)?.validate_only) {
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({
                success: true,
                message: "validate_only: Google accepted the create. Nothing was created.",
                result,
              }, null, 2),
            }],
          };
        }
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({
              success: true,
              message: "Campaign created (PAUSED). Review in Google Ads before enabling.",
              result,
            }, null, 2),
          }],
        };
      }

      case "google_ads_create_ad_group": {
        const customerId = args?.customer_id as string || "";
        const result = await getAdsManager().createAdGroup(customerId, {
          name: args?.name as string,
          campaign_id: args?.campaign_id as string,
          cpc_bid_micros: args?.cpc_bid ? Math.round((args.cpc_bid as number) * 1000000) : undefined,
          type: args?.type as AdGroupTypeName | undefined,
          demand_gen_channels: args?.demand_gen_channels as string[] | undefined,
        });
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({
              success: true,
              message: "Ad group created (PAUSED). Review in Google Ads before enabling.",
              result,
            }, null, 2),
          }],
        };
      }

      case "google_ads_create_responsive_search_ad": {
        const customerId = args?.customer_id as string || "";

        // Normalize headlines/descriptions for validation (extract text strings)
        const rawHeadlines = args?.headlines as Array<string | { text: string; pinned_position?: number }>;
        const rawDescriptions = args?.descriptions as Array<string | { text: string; pinned_position?: number }>;
        const headlineTexts = rawHeadlines.map(h => typeof h === "string" ? h : h.text);
        const descriptionTexts = rawDescriptions.map(d => typeof d === "string" ? d : d.text);
        const extraLabels = (args?.labels as string[] | undefined) ?? [];
        const allowPartialAssets = args?.allow_partial_assets as boolean | undefined;

        // Validate first (the create path also runs validateRsa, but we
        // validate here too so the tool returns a clean error rather than
        // throwing). The auto-applied claude-YYYY-MM-DD label satisfies the
        // ≥1 label requirement; any extraLabels are bonus.
        const validation = await getAdsManager().validateAd(customerId, {
          headlines: headlineTexts,
          descriptions: descriptionTexts,
          final_urls: args?.final_urls as string[],
          path1: args?.path1 as string | undefined,
          path2: args?.path2 as string | undefined,
          labels: ["__auto_claude_label__", ...extraLabels],
          enforceAssetFloor: !allowPartialAssets,
        });

        if (!validation.valid) {
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({
                success: false,
                message: "Validation failed",
                errors: validation.errors,
              }, null, 2),
            }],
          };
        }

        const result = await getAdsManager().createResponsiveSearchAd(customerId, {
          ad_group_id: args?.ad_group_id as string,
          final_urls: args?.final_urls as string[],
          headlines: rawHeadlines,
          descriptions: rawDescriptions,
          path1: args?.path1 as string,
          path2: args?.path2 as string,
          labels: extraLabels,
          label_descriptor: args?.label_descriptor as string | undefined,
          allow_partial_assets: allowPartialAssets,
        }, guardArgs(args));

        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({
              success: true,
              message: "RSA created (PAUSED). Review in Google Ads before enabling.",
              result,
            }, null, 2),
          }],
        };
      }

      case "google_ads_create_keywords": {
        const customerId = args?.customer_id as string || "";
        const { keyword_guard, ...result } = await getAdsManager().createKeywords(customerId, {
          ad_group_id: args?.ad_group_id as string,
          keywords: args?.keywords as Array<{ text: string; match_type: "BROAD" | "PHRASE" | "EXACT" }>,
          label: args?.label as string | undefined,
        });
        const blocked = (keyword_guard as PositiveKeywordGuardVerdict).blocked_keywords;
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({
              success: true,
              message:
                "Keywords created (PAUSED) and labeled. Review in Google Ads before enabling." +
                (blocked > 0
                  ? ` ${blocked} keyword(s) would be blocked by negatives already in place: see keyword_guard.`
                  : ""),
              keyword_guard,
              result,
            }, null, 2),
          }],
        };
      }

      case "google_ads_enable_items": {
        const customerId = args?.customer_id as string || "";

        // Validate at least one ID array is provided and non-empty
        const hasCampaignIds = args?.campaign_ids && (args.campaign_ids as string[]).length > 0;
        const hasAdGroupIds = args?.ad_group_ids && (args.ad_group_ids as string[]).length > 0;
        const hasAdIds = args?.ad_ids && (args.ad_ids as string[]).length > 0;
        if (!hasCampaignIds && !hasAdGroupIds && !hasAdIds) {
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({ error: "No item IDs provided. Specify at least one campaign, ad group, or ad ID." }, null, 2),
            }],
          };
        }

        const labels = args?.labels as string[] | undefined;
        const results: any = {};

        if (hasCampaignIds) {
          results.campaigns = await getAdsManager().enableCampaigns(customerId, args!.campaign_ids as string[], labels);
        }
        if (hasAdGroupIds) {
          results.adGroups = await getAdsManager().enableAdGroups(customerId, args!.ad_group_ids as string[], labels);
        }
        if (hasAdIds) {
          results.ads = await getAdsManager().enableAds(customerId, args!.ad_ids as string[], labels);
        }

        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({
              success: true,
              message: "Items enabled and now LIVE",
              results,
            }, null, 2),
          }],
        };
      }

      case "google_ads_pause_items": {
        const customerId = args?.customer_id as string || "";

        // Validate at least one ID array is provided and non-empty -- nothing to pause otherwise
        const hasCampaignIds = args?.campaign_ids && (args.campaign_ids as string[]).length > 0;
        const hasAdGroupIds = args?.ad_group_ids && (args.ad_group_ids as string[]).length > 0;
        const hasAdIds = args?.ad_ids && (args.ad_ids as string[]).length > 0;
        if (!hasCampaignIds && !hasAdGroupIds && !hasAdIds) {
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({ error: "No item IDs provided. Specify at least one campaign, ad group, or keyword ID." }, null, 2),
            }],
          };
        }

        const labels = args?.labels as string[] | undefined;
        const results: any = {};

        if (hasCampaignIds) {
          results.campaigns = await getAdsManager().pauseCampaigns(customerId, args!.campaign_ids as string[], labels);
        }
        if (hasAdGroupIds) {
          results.adGroups = await getAdsManager().pauseAdGroups(customerId, args!.ad_group_ids as string[], labels);
        }
        if (hasAdIds) {
          results.ads = await getAdsManager().pauseAds(customerId, args!.ad_ids as string[], labels);
        }

        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({
              success: true,
              message: "Items paused and no longer serving",
              results,
            }, null, 2),
          }],
        };
      }

      case "google_ads_remove_items": {
        const removeArgs: RemoveArgs = normalizeRemoveArgs(args as Record<string, unknown> | undefined);
        const customerId = removeArgs.customer_id ?? "";

        const validation = validateRemoveInput(removeArgs);
        if (!validation.ok) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: validation.error }, null, 2) }] };
        }

        if (removeArgs.confirm !== true) {
          return {
            content: [{ type: "text" as const, text: JSON.stringify(buildRemovePreview(removeArgs), null, 2) }],
          };
        }

        // Label FIRST (label-first-then-remove) so the audit trail survives the remove.
        // If any label attach fails, abort before removing anything.
        // Called directly (it used to be read through `as any` with a fallback
        // to undefined, so a rename silently dropped the audit label).
        const autoLabel = getAdsManager().todayClaudeLabel();
        const allLabels = [autoLabel, ...(removeArgs.labels ?? [])].filter(
          (l): l is string => typeof l === "string" && !!l
        );
        const labelResults: any[] = [];
        for (const labelName of allLabels) {
          try {
            const r = await getAdsManager().applyLabel(customerId, labelName, {
              campaignIds: removeArgs.campaign_ids,
              adGroupIds: removeArgs.ad_group_ids,
              adIds: removeArgs.ad_ids,
            });
            labelResults.push(r);
          } catch (e: any) {
            return {
              content: [{
                type: "text" as const,
                text: JSON.stringify({
                  error: `Label attach failed before removal: ${e.message}. Nothing removed.`,
                  partial_labels_applied: labelResults,
                }, null, 2),
              }],
            };
          }
        }

        // Remove in child-up order.
        const steps = orderRemovalsChildUp(removeArgs);
        const removed: any = {};
        for (const step of steps) {
          if (step.type === "ads") {
            removed.ads = await getAdsManager().removeAds(customerId, step.ids);
          } else if (step.type === "ad_groups") {
            removed.ad_groups = await getAdsManager().removeAdGroups(customerId, step.ids);
          } else {
            removed.campaigns = await getAdsManager().removeCampaigns(customerId, step.ids);
          }
        }

        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({
              success: true,
              message: "Items removed. Reports on removed resources remain queryable.",
              labels_applied: allLabels,
              removed,
            }, null, 2),
          }],
        };
      }

      case "google_ads_apply_label": {
        const customerId = (args?.customer_id as string) ?? "";
        const label = args?.label as string;
        if (!label) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: "label is required" }, null, 2) }] };
        }
        const result = await getAdsManager().applyLabel(customerId, label, {
          campaignIds: coerceStringArray(args?.campaign_ids),
          adGroupIds: coerceStringArray(args?.ad_group_ids),
          adIds: coerceStringArray(args?.ad_ids),
          criterionResourceNames: coerceStringArray(args?.criterion_resource_names),
        });
        return {
          content: [{ type: "text" as const, text: JSON.stringify({ success: true, ...result }, null, 2) }],
        };
      }

      case "google_ads_update_campaign_tracking": {
        const customerId = args?.customer_id as string || "";
        const campaignId = args?.campaign_id as string;

        // Get current values for the response diff
        const currentTracking = await getAdsManager().getCampaignTracking(customerId, campaignId);

        const updates: any = {};
        if (args?.final_url_suffix !== undefined) updates.final_url_suffix = args.final_url_suffix as string;
        if (args?.tracking_url_template !== undefined) updates.tracking_url_template = args.tracking_url_template as string;
        if (args?.url_custom_parameters !== undefined) updates.url_custom_parameters = args.url_custom_parameters as Array<{ key: string; value: string }>;

        const result = await getAdsManager().updateCampaignTracking(customerId, campaignId, updates, {
          expected_old: args?.expected_old as any,
          clear_lists: args?.clear_lists === true,
          ...guardArgs(args),
        });

        // Get updated values
        const updatedTracking = await getAdsManager().getCampaignTracking(customerId, campaignId);

        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({
              success: true,
              campaign_id: campaignId,
              campaign_name: currentTracking.campaign_name,
              audit_label: result.audit_label,
              write_guards: result.write_guards,
              ...(result.override_log ? { override_log: result.override_log } : {}),
              before: {
                final_url_suffix: currentTracking.final_url_suffix,
                tracking_url_template: currentTracking.tracking_url_template,
                url_custom_parameters: currentTracking.url_custom_parameters,
              },
              after: {
                final_url_suffix: updatedTracking.final_url_suffix,
                tracking_url_template: updatedTracking.tracking_url_template,
                url_custom_parameters: updatedTracking.url_custom_parameters,
              },
            }, null, 2),
          }],
        };
      }

      case "google_ads_create_shared_set": {
        const customerId = args?.customer_id as string || "";
        const result = await getAdsManager().createSharedSet(
          customerId,
          args?.name as string,
        );
        // Extract the shared set ID from the resource name
        const resourceName = result?.results?.[0]?.resource_name || "";
        const newSetId = resourceName.split("/").pop() || "";
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({
              success: true,
              message: `Shared negative keyword list created: ${args?.name}`,
              shared_set_id: newSetId,
              resource_name: resourceName,
              ...UNLABELABLE_AUDIT,
              results: result,
            }, null, 2),
          }],
        };
      }

      case "google_ads_link_shared_set": {
        const customerId = args?.customer_id as string || "";
        const result = await getAdsManager().linkSharedSetToCampaigns(
          customerId,
          args?.shared_set_id as string,
          args?.campaign_ids as string[],
        );
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({
              success: true,
              message: `Shared set linked to ${(args?.campaign_ids as string[]).length} campaigns`,
              results: result,
            }, null, 2),
          }],
        };
      }

      case "google_ads_unlink_shared_set": {
        const customerId = args?.customer_id as string || "";
        const result = await getAdsManager().unlinkSharedSetFromCampaigns(
          customerId,
          args?.shared_set_id as string,
          args?.campaign_ids as string[],
        );
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({
              success: true,
              message: `Shared set unlinked from ${(args?.campaign_ids as string[]).length} campaigns`,
              results: result,
            }, null, 2),
          }],
        };
      }

      case "google_ads_add_shared_negatives": {
        const customerId = args?.customer_id as string || "";
        try {
          const result = await getAdsManager().addSharedNegativeKeywords(
            customerId,
            args?.shared_set_id as string,
            args?.keywords as Array<{ text: string; match_type: "BROAD" | "PHRASE" | "EXACT" }>,
            guardArgs(args),
          );
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({
                success: true,
                message: "Negative keywords added to shared list",
                ...auditedResults(result),
                ...UNLABELABLE_AUDIT,
              }, null, 2),
            }],
          };
        } catch (e: any) {
          if (!(e instanceof WriteGuardRefused)) throw e;
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({ success: false, error: e.message, ...guardErrorDetail(e) }, null, 2),
            }],
          };
        }
      }

      case "google_ads_remove_shared_negatives": {
        const customerId = args?.customer_id as string || "";
        const resourceNames = args?.resource_names as string[];
        const result = await getAdsManager().removeSharedNegativeKeywords(
          customerId,
          resourceNames,
        );
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({
              success: true,
              message: `Removed ${resourceNames.length} negative keywords from shared list`,
              ...UNLABELABLE_AUDIT,
              results: result,
            }, null, 2),
          }],
        };
      }

      case "google_ads_set_ad_group_location_targeting": {
        const customerId = args?.customer_id as string || "";
        const result = await getAdsManager().setAdGroupLocationTargeting(
          customerId,
          args?.ad_group_id as string,
          args?.geo_target_ids as string[],
        );
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({
              success: true,
              message: `Location targeting set: ${(args?.geo_target_ids as string[]).length} geo targets added to ad group ${args?.ad_group_id}`,
              ...auditedResults(result),
            }, null, 2),
          }],
        };
      }

      case "google_ads_set_campaign_location_targeting": {
        const customerId = args?.customer_id as string || "";
        const result = await getAdsManager().setCampaignLocationTargeting(
          customerId,
          args?.campaign_id as string,
          args?.geo_target_ids as string[],
        );
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({
              success: true,
              message: `Location targeting set: ${(args?.geo_target_ids as string[]).length} geo targets added to campaign ${args?.campaign_id}`,
              ...auditedResults(result),
            }, null, 2),
          }],
        };
      }

      case "google_ads_remove_campaign_locations": {
        const customerId = args?.customer_id as string || "";
        const out = await getAdsManager().removeCampaignLocations(
          customerId,
          args?.campaign_id as string,
          (args?.geo_target_ids as string[]) || [],
          args?.confirm === true,
        );
        if (!out.ok) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ success: false, error: out.error }, null, 2) }] };
        }
        if (out.dry_run) {
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({
                dry_run: true,
                message: `Would remove ${out.would_remove!.length} location(s) from ${out.campaign}. Pass confirm=true to apply.`,
                would_remove: out.would_remove,
                remaining_location_ids: out.remaining_location_ids,
              }, null, 2),
            }],
          };
        }
        const { result, audit_label, audit_label_note } = out as any;
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({
              success: true,
              message: `Removed ${out.removed!.length} location(s) from ${out.campaign}`,
              removed: out.removed,
              remaining_location_ids: out.remaining_location_ids,
              ...auditedResults({ ...result, audit_label, audit_label_note }),
            }, null, 2),
          }],
        };
      }

      case "google_ads_add_campaign_negatives": {
        const customerId = args?.customer_id as string || "";
        try {
          const result = await getAdsManager().addCampaignNegativeKeywords(
            customerId,
            args?.campaign_id as string,
            args?.keywords as Array<{ text: string; match_type: "BROAD" | "PHRASE" | "EXACT" }>,
            guardArgs(args),
          );
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({
                success: true,
                message: "Campaign-level negative keywords added",
                ...auditedResults(result),
              }, null, 2),
            }],
          };
        } catch (e: any) {
          if (!(e instanceof WriteGuardRefused)) throw e;
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({ success: false, error: e.message, ...guardErrorDetail(e) }, null, 2),
            }],
          };
        }
      }

      case "google_ads_remove_campaign_negatives": {
        const customerId = args?.customer_id as string || "";
        const resourceNames = args?.resource_names as string[];
        const result = await getAdsManager().removeCampaignNegativeKeywords(
          customerId,
          resourceNames,
        );
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({
              success: true,
              message: `Removed ${resourceNames.length} campaign-level negative keywords`,
              ...auditedResults(result),
            }, null, 2),
          }],
        };
      }

      case "google_ads_attach_user_list_audience": {
        const customerId = args?.customer_id as string || "";
        const adGroupIds = args?.ad_group_ids as string[];
        const userListId = args?.user_list_id as string;
        const mode = (args?.mode as "OBSERVATION" | "TARGETING") || "OBSERVATION";
        const confirm = args?.confirm === true;

        if (!confirm) {
          const preview = await getAdsManager().attachUserListAudience(customerId, adGroupIds, userListId, mode, { dry_run: true });
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({
                dry_run: true,
                message: `Would attach user_list ${userListId} to ${adGroupIds.length} ad group(s) in ${mode} mode. Pass confirm=true to apply.`,
                ad_group_ids: adGroupIds,
                user_list_id: userListId,
                mode,
                ...("would_refuse" in preview ? { would_refuse: preview.would_refuse } : {}),
                write_guards: preview.write_guards,
                ad_groups: preview.ad_groups,
              }, null, 2),
            }],
          };
        }

        const result = await getAdsManager().attachUserListAudience(
          customerId,
          adGroupIds,
          userListId,
          mode,
          guardArgs(args),
        );
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({
              success: true,
              message: `Attached user_list ${userListId} to ${adGroupIds.length} ad group(s) in ${mode} mode`,
              ...auditedResults(result),
            }, null, 2),
          }],
        };
      }

      case "google_ads_create_and_attach_audience_bundle": {
        const customerId = args?.customer_id as string || "";
        const name = args?.name as string;
        const description = (args?.description as string) || "";
        const userListIds = (args?.user_list_ids as string[]) || [];
        const adGroupIds = args?.ad_group_ids as string[];
        const existingAudienceId = args?.existing_audience_id as string | undefined;
        const confirm = args?.confirm === true;

        if (!confirm) {
          const action = existingAudienceId
            ? `Would attach existing Audience ${existingAudienceId} to ${adGroupIds.length} ad group(s)`
            : `Would create Audience '${name}' bundling ${userListIds.length} user_list(s) and attach to ${adGroupIds.length} ad group(s)`;
          const preview = await getAdsManager().createAndAttachAudienceBundle(
            customerId, name, description, userListIds, adGroupIds, existingAudienceId, { dry_run: true },
          );
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({
                dry_run: true,
                message: `${action}. Pass confirm=true to apply.`,
                name,
                description,
                user_list_ids: userListIds,
                existing_audience_id: existingAudienceId,
                ad_group_ids: adGroupIds,
                write_guards: preview.write_guards,
              }, null, 2),
            }],
          };
        }

        const result = await getAdsManager().createAndAttachAudienceBundle(
          customerId,
          name,
          description,
          userListIds,
          adGroupIds,
          existingAudienceId,
          guardArgs(args),
        );
        const successMsg = existingAudienceId
          ? `Existing Audience ${existingAudienceId} attached to ${adGroupIds.length} ad group(s)`
          : `Audience '${name}' created and attached to ${adGroupIds.length} ad group(s)`;
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({
              success: true,
              message: successMsg,
              ...auditedResults(result),
            }, null, 2),
          }],
        };
      }

      case "google_ads_add_adgroup_negatives": {
        const customerId = args?.customer_id as string || "";
        try {
          const result = await getAdsManager().addAdGroupNegativeKeywords(
            customerId,
            args?.ad_group_id as string,
            args?.keywords as Array<{ text: string; match_type: "BROAD" | "PHRASE" | "EXACT" }>,
            guardArgs(args),
          );
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({
                success: true,
                message: "Ad-group-level negative keywords added",
                ...auditedResults(result),
              }, null, 2),
            }],
          };
        } catch (e: any) {
          if (!(e instanceof WriteGuardRefused)) throw e;
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({ success: false, error: e.message, ...guardErrorDetail(e) }, null, 2),
            }],
          };
        }
      }

      case "google_ads_remove_adgroup_negatives": {
        const customerId = args?.customer_id as string || "";
        const resourceNames = args?.resource_names as string[];
        const result = await getAdsManager().removeAdGroupNegativeKeywords(
          customerId,
          resourceNames,
        );
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({
              success: true,
              message: `Removed ${resourceNames.length} ad-group-level negative keywords`,
              ...auditedResults(result),
            }, null, 2),
          }],
        };
      }

      case "google_ads_pause_keywords": {
        const customerId = args?.customer_id as string || "";
        const result = await getAdsManager().pauseKeywords(
          customerId,
          args?.criterion_resource_names as string[],
          args?.labels as string[] | undefined,
        );
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({
              success: true,
              message: "Keywords paused",
              results: result,
            }, null, 2),
          }],
        };
      }

      case "google_ads_enable_keywords": {
        const customerId = args?.customer_id as string || "";
        const { keyword_guard, ...result } = await getAdsManager().enableKeywords(
          customerId,
          args?.criterion_resource_names as string[],
          args?.labels as string[] | undefined,
        );
        const blocked = (keyword_guard as PositiveKeywordGuardVerdict).blocked_keywords;
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({
              success: true,
              message:
                "Keywords enabled and now LIVE" +
                (blocked > 0
                  ? `. ${blocked} enabled keyword(s) are blocked by negatives already in place and will not serve: see keyword_guard.`
                  : ""),
              keyword_guard,
              results: result,
            }, null, 2),
          }],
        };
      }

      // ============================================
      // REPORTING HANDLERS
      // ============================================

      case "google_ads_keyword_performance": {
        // Future date validation
        const today_kp = new Date().toISOString().slice(0, 10);
        if (args?.start_date && (args.start_date as string) > today_kp) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: `start_date "${args.start_date}" is in the future. Reports only cover historical data.` }, null, 2) }] };
        }
        const customerId = args?.customer_id as string || "";
        const result = await getAdsManager().getKeywordPerformance(customerId, {
          startDate: args?.start_date as string,
          endDate: args?.end_date as string,
          keywordTextContains: args?.keyword_text_contains as string,
          campaignIds: args?.campaign_ids as string[],
          adGroupIds: args?.ad_group_ids as string[],
        });
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify(result, null, 2),
          }],
        };
      }

      case "google_ads_keyword_performance_by_conversion": {
        const today_kpbc = new Date().toISOString().slice(0, 10);
        if (args?.start_date && (args.start_date as string) > today_kpbc) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: `start_date "${args.start_date}" is in the future. Reports only cover historical data.` }, null, 2) }] };
        }
        const customerId = args?.customer_id as string || "";
        const result = await getAdsManager().getKeywordPerformanceWithConversions(customerId, {
          startDate: args?.start_date as string,
          endDate: args?.end_date as string,
          keywordTextContains: args?.keyword_text_contains as string,
          campaignIds: args?.campaign_ids as string[],
          adGroupIds: args?.ad_group_ids as string[],
        });
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify(result, null, 2),
          }],
        };
      }

      case "google_ads_search_term_report": {
        const today_str = new Date().toISOString().slice(0, 10);
        if (args?.start_date && (args.start_date as string) > today_str) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: `start_date "${args.start_date}" is in the future. Reports only cover historical data.` }, null, 2) }] };
        }
        const customerId = args?.customer_id as string || "";
        const result = await getAdsManager().getSearchTermReport(customerId, {
          startDate: args?.start_date as string,
          endDate: args?.end_date as string,
          keywordTextContains: args?.keyword_text_contains as string,
          searchTermContains: args?.search_term_contains as string,
          campaignIds: args?.campaign_ids as string[],
          adGroupIds: args?.ad_group_ids as string[],
        });
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify(result, null, 2),
          }],
        };
      }

      case "google_ads_search_term_report_by_conversion": {
        const today_strbc = new Date().toISOString().slice(0, 10);
        if (args?.start_date && (args.start_date as string) > today_strbc) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: `start_date "${args.start_date}" is in the future. Reports only cover historical data.` }, null, 2) }] };
        }
        const customerId = args?.customer_id as string || "";
        const result = await getAdsManager().getSearchTermReportWithConversions(customerId, {
          startDate: args?.start_date as string,
          endDate: args?.end_date as string,
          keywordTextContains: args?.keyword_text_contains as string,
          searchTermContains: args?.search_term_contains as string,
          campaignIds: args?.campaign_ids as string[],
          adGroupIds: args?.ad_group_ids as string[],
        });
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify(result, null, 2),
          }],
        };
      }

      case "google_ads_ad_performance": {
        const today_ap = new Date().toISOString().slice(0, 10);
        if (args?.start_date && (args.start_date as string) > today_ap) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: `start_date "${args.start_date}" is in the future. Reports only cover historical data.` }, null, 2) }] };
        }
        const customerId = args?.customer_id as string || "";
        const result = await getAdsManager().getAdPerformance(customerId, {
          startDate: args?.start_date as string,
          endDate: args?.end_date as string,
          campaignIds: args?.campaign_ids as string[],
          adGroupIds: args?.ad_group_ids as string[],
        });
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify(result, null, 2),
          }],
        };
      }

      case "google_ads_ad_performance_by_conversion": {
        const today_apbc = new Date().toISOString().slice(0, 10);
        if (args?.start_date && (args.start_date as string) > today_apbc) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: `start_date "${args.start_date}" is in the future. Reports only cover historical data.` }, null, 2) }] };
        }
        const customerId = args?.customer_id as string || "";
        const result = await getAdsManager().getAdPerformanceWithConversions(customerId, {
          startDate: args?.start_date as string,
          endDate: args?.end_date as string,
          campaignIds: args?.campaign_ids as string[],
          adGroupIds: args?.ad_group_ids as string[],
        });
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify(result, null, 2),
          }],
        };
      }

      case "google_ads_list_conversion_actions": {
        const customerId = args?.customer_id as string || "";
        const result = await getAdsManager().listConversionActions(customerId);
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify(result, null, 2),
          }],
        };
      }

      case "google_ads_search_term_insights": {
        const customerId = args?.customer_id as string || "";
        const result = await getAdsManager().getSearchTermInsights(customerId, {
          campaignId: args?.campaign_id as string,
          startDate: args?.start_date as string,
          endDate: args?.end_date as string,
          compareStartDate: args?.compare_start_date as string,
          compareEndDate: args?.compare_end_date as string,
        });
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify(result, null, 2),
          }],
        };
      }

      case "google_ads_search_term_insight_terms": {
        const customerId = args?.customer_id as string || "";
        const result = await getAdsManager().getSearchTermInsightTerms(customerId, {
          campaignId: args?.campaign_id as string,
          insightId: args?.insight_id as string,
          startDate: args?.start_date as string,
          endDate: args?.end_date as string,
        });
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify(result, null, 2),
          }],
        };
      }

      case "google_ads_update_campaign_budget": {
        const customerId = args?.customer_id as string || "";
        const campaignId = args?.campaign_id as string;
        const dailyBudget = args?.daily_budget as number;
        const createNew = (args?.create_new_budget as boolean) || false;

        // Budget validation: reject $0 and negative budgets
        if (dailyBudget <= 0) {
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({ error: "Budget must be positive (in dollars, e.g., 10 = $10/day)" }, null, 2),
            }],
          };
        }

        const result = await getAdsManager().updateCampaignBudget(customerId, campaignId, dailyBudget, createNew, {
          confirm_large_change: args?.confirm_large_change === true,
          reason: args?.reason as string | undefined,
          expected_old: args?.expected_old as number | undefined,
        });

        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({
              success: true,
              ...result,
            }, null, 2),
          }],
        };
      }

      case "google_ads_revert_change": {
        const customerId = args?.customer_id as string || "";
        const changeId = args?.change_id as string | undefined;
        if (!changeId) {
          const listed = await getAdsManager().listRecordedChanges(customerId, (args?.limit as number | undefined) ?? 20);
          return { content: [{ type: "text" as const, text: JSON.stringify({ success: true, ...listed }, null, 2) }] };
        }
        try {
          const r = await getAdsManager().revertChange(customerId, changeId, {
            validate_only: args?.validate_only === true,
            dry_run: args?.validate_only !== true && !args?.confirm,
            confirm_large_change: args?.confirm_large_change === true,
            reason: args?.reason as string | undefined,
          });
          return { content: [{ type: "text" as const, text: JSON.stringify({ success: true, ...r }, null, 2) }] };
        } catch (e: any) {
          if (e instanceof RevertRefused || e instanceof ExpectedOldMismatch || e instanceof MagnitudeCeilingBlocked) {
            return { content: [{ type: "text" as const, text: JSON.stringify({ success: false, error: e.message, write_made: false, ...guardErrorDetail(e) }, null, 2) }] };
          }
          throw e;
        }
      }

      case "google_ads_update_campaign_bidding": {
        const customerId = args?.customer_id as string || "";
        const campaignId = args?.campaign_id as string;
        const strategy = args?.strategy as "MAXIMIZE_CONVERSIONS" | "MAXIMIZE_CONVERSION_VALUE" | "TARGET_CPA" | "TARGET_ROAS" | "MANUAL_CPC" | "MAXIMIZE_CLICKS" | undefined;
        const targetCpaDollars = args?.target_cpa_dollars as number | undefined;
        const targetRoas = args?.target_roas as number | undefined;
        const confirmLargeChange = args?.confirm_large_change as boolean | undefined;

        if (strategy === undefined && targetCpaDollars === undefined && targetRoas === undefined) {
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({ error: "Must provide at least one of: strategy, target_cpa_dollars, target_roas" }, null, 2),
            }],
          };
        }
        if (targetCpaDollars !== undefined && targetCpaDollars <= 0) {
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({ error: "target_cpa_dollars must be positive" }, null, 2),
            }],
          };
        }
        if (targetRoas !== undefined && targetRoas <= 0) {
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({ error: "target_roas must be positive (decimal, e.g., 3.0 = 300%)" }, null, 2),
            }],
          };
        }

        const result = await getAdsManager().updateCampaignBidding(customerId, campaignId, {
          strategy,
          target_cpa_dollars: targetCpaDollars,
          target_roas: targetRoas,
          cpc_bid_ceiling_dollars: args?.cpc_bid_ceiling_dollars as number | undefined,
          confirm_large_change: confirmLargeChange,
          reason: args?.reason as string | undefined,
          expected_old: args?.expected_old as any,
        });

        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({ success: true, ...result }, null, 2),
          }],
        };
      }

      case "google_ads_update_campaign_selective_optimization": {
        const customerId = args?.customer_id as string || "";
        const campaignId = args?.campaign_id as string;
        const conversionActionIds = (args?.conversion_action_ids as string[]) || [];

        const result = await getAdsManager().updateCampaignSelectiveOptimization(
          customerId,
          campaignId,
          conversionActionIds,
          { expected_old: args?.expected_old as string[] | undefined }
        );

        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({ success: true, ...result }, null, 2),
          }],
        };
      }

      case "google_ads_detach_portfolio_bid_strategy": {
        const customerId = args?.customer_id as string || "";
        const campaignId = args?.campaign_id as string;

        if (args?.confirm !== true) {
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({
                error: "This is irreversible. Pass confirm: true to detach the portfolio bid strategy and drop this campaign to campaign-level Maximize Conversions with no target.",
              }, null, 2),
            }],
          };
        }

        const result = await getAdsManager().detachPortfolioBidStrategy(customerId, campaignId);

        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({ success: true, ...result }, null, 2),
          }],
        };
      }

      case "google_ads_update_ad_asset_automation": {
        const customerId = (args?.customer_id as string) || "";
        const adIds = (args?.ad_ids as string[]) || [];
        const automationTypes = (args?.automation_types as string[]) || [];
        const status = ((args?.status as string) || "OPTED_OUT") as "OPTED_IN" | "OPTED_OUT";
        const labels = args?.labels as string[] | undefined;

        if (adIds.length === 0 || automationTypes.length === 0) {
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({ error: "ad_ids and automation_types are both required and non-empty" }, null, 2),
            }],
          };
        }

        const result = await getAdsManager().updateAdAssetAutomation(customerId, adIds, automationTypes, status, labels);
        return { content: [{ type: "text" as const, text: JSON.stringify({ success: true, ...result }, null, 2) }] };
      }

      case "google_ads_update_asset_urls": {
        const normalized = normalizeUpdateAssetUrlsArgs(args as Record<string, unknown>);
        if ("error" in normalized) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: normalized.error }, null, 2) }] };
        }
        if (!normalized.confirm) {
          const write_guards = await getAdsManager().previewUrlGuard(
            normalized.customer_id || "",
            normalized.updates.flatMap((u) =>
              (u.final_urls ?? []).map((value) => ({ field: `asset ${u.asset_id}.final_urls`, kind: "final_url" as const, value }))
            )
          );
          return { content: [{ type: "text" as const, text: JSON.stringify({ ...buildUpdateUrlsDryRun(normalized), write_guards }, null, 2) }] };
        }
        const customerId = normalized.customer_id || "";
        const result = await getAdsManager().updateAssetUrls(customerId, normalized.updates, guardArgs(args));
        return { content: [{ type: "text" as const, text: JSON.stringify({ success: true, ...result }, null, 2) }] };
      }

      case "google_ads_create_sitelink": {
        const normalized = normalizeCreateSitelinkArgs(args as Record<string, unknown>);
        if ("error" in normalized) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: normalized.error }, null, 2) }] };
        }
        if (!normalized.confirm) {
          const write_guards = await getAdsManager().previewUrlGuard(
            normalized.customer_id || "",
            normalized.final_urls.map((value) => ({ field: "final_urls", kind: "final_url" as const, value }))
          );
          return { content: [{ type: "text" as const, text: JSON.stringify({ ...buildCreateSitelinkDryRun(normalized), write_guards }, null, 2) }] };
        }
        const customerId = normalized.customer_id || "";
        const result = await getAdsManager().createSitelink(customerId, {
          link_text: normalized.link_text,
          final_urls: normalized.final_urls,
          description1: normalized.description1,
          description2: normalized.description2,
        }, guardArgs(args));
        return { content: [{ type: "text" as const, text: JSON.stringify({ success: true, ...result }, null, 2) }] };
      }

      case "google_ads_replace_sitelink_url": {
        const normalized = normalizeReplaceSitelinkArgs(args as Record<string, unknown>);
        if ("error" in normalized) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: normalized.error }, null, 2) }] };
        }
        if (!normalized.confirm) {
          const write_guards = await getAdsManager().previewUrlGuard(
            normalized.customer_id || "",
            normalized.new_final_urls.map((value) => ({ field: "new_final_urls", kind: "final_url" as const, value }))
          );
          return { content: [{ type: "text" as const, text: JSON.stringify({ ...buildReplaceSitelinkDryRun(normalized), write_guards }, null, 2) }] };
        }
        const customerId = normalized.customer_id || "";
        const result = await getAdsManager().replaceSitelinkUrl(customerId, {
          old_asset_id: normalized.old_asset_id,
          new_final_urls: normalized.new_final_urls,
          new_link_text: normalized.new_link_text,
          new_description1: normalized.new_description1,
          new_description2: normalized.new_description2,
          expected_old: normalized.expected_old,
        }, guardArgs(args));
        return { content: [{ type: "text" as const, text: JSON.stringify({ success: true, ...result }, null, 2) }] };
      }

      case "google_ads_pause_asset_links": {
        const normalized = normalizePauseAssetLinksArgs(args as Record<string, unknown>);
        if ("error" in normalized) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: normalized.error }, null, 2) }] };
        }
        if (!normalized.confirm) {
          return { content: [{ type: "text" as const, text: JSON.stringify(buildPauseLinksDryRun(normalized), null, 2) }] };
        }
        const customerId = normalized.customer_id || "";
        const result = await getAdsManager().pauseAssetLinks(customerId, normalized.resource_names);
        return { content: [{ type: "text" as const, text: JSON.stringify({ success: true, ...result }, null, 2) }] };
      }

      case "google_ads_enable_asset_links": {
        // Strict parse, one-account check and lead-form gate, before any read.
        const normalized = normalizeEnableAssetLinksArgs(args as Record<string, unknown>);
        if ("error" in normalized) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: normalized.error }, null, 2) }], isError: true };
        }
        const manager = getAdsManager();
        const states = await manager.getAssetLinkStates(normalized.customer_id, normalized.links);
        const plan = planEnableAssetLinks(normalized.links, states);
        if (!normalized.confirm) {
          return { content: [{ type: "text" as const, text: JSON.stringify(buildEnableAssetLinksDryRun(normalized, plan), null, 2) }] };
        }
        const result = await manager.enableAssetLinks(normalized.customer_id, plan);
        return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }], ...(result.success ? {} : { isError: true }) };
      }

      case "google_ads_rename_ad_group": {
        const customerId = args?.customer_id as string || "";
        const adGroupId = args?.ad_group_id as string;
        const newName = args?.new_name as string;

        if (!adGroupId || !newName) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: "ad_group_id and new_name are required." }, null, 2) }] };
        }

        if (!args?.confirm) {
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({
                dry_run: true,
                action: "rename_ad_group",
                ad_group_id: adGroupId,
                new_name: newName,
                message: "Pass confirm: true to apply the rename.",
              }, null, 2),
            }],
          };
        }

        const renameResult = await getAdsManager().renameAdGroup(customerId, adGroupId, newName, {
          expected_old: args?.expected_old as string | undefined,
        });
        return { content: [{ type: "text" as const, text: JSON.stringify({ success: true, ...renameResult }, null, 2) }] };
      }

      case "google_ads_rename_campaign": {
        const customerId = args?.customer_id as string || "";
        const campaignId = args?.campaign_id as string;
        const newName = args?.new_name as string;

        if (!campaignId || !newName) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: "campaign_id and new_name are required." }, null, 2) }] };
        }

        if (!args?.confirm) {
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({
                dry_run: true,
                action: "rename_campaign",
                campaign_id: campaignId,
                new_name: newName,
                message: "Pass confirm: true to apply the rename. Remember to sync url_custom_parameters.utmcampaign separately if it references the old name.",
              }, null, 2),
            }],
          };
        }

        const renameResult = await getAdsManager().renameCampaign(customerId, campaignId, newName, {
          expected_old: args?.expected_old as string | undefined,
          ...guardArgs(args),
        });
        return { content: [{ type: "text" as const, text: JSON.stringify({ success: true, ...renameResult }, null, 2) }] };
      }

      case "google_ads_update_campaign_ad_rotation": {
        const customerId = args?.customer_id as string || "";
        const campaignId = args?.campaign_id as string;
        const mode = args?.mode as string;

        if (!campaignId || !mode) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: "campaign_id and mode are required." }, null, 2) }] };
        }
        if (!(mode in AD_SERVING_OPTIMIZATION_STATUS)) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: `mode must be one of ${Object.keys(AD_SERVING_OPTIMIZATION_STATUS).join(", ")}.` }, null, 2) }] };
        }

        if (!args?.confirm) {
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({
                dry_run: true,
                action: "update_campaign_ad_rotation",
                campaign_id: campaignId,
                mode,
                note: mode === "ROTATE_INDEFINITELY"
                  ? "ROTATE_INDEFINITELY does NOT auto-revert — set a manual reminder to change it back."
                  : mode === "ROTATE"
                    ? "ROTATE auto-reverts to OPTIMIZE after ~90 days (Google-managed)."
                    : undefined,
                message: "Pass confirm: true to apply. This affects EVERY ad group in the campaign.",
              }, null, 2),
            }],
          };
        }

        const rotationResult = await getAdsManager().updateCampaignAdRotation(customerId, campaignId, mode, {
          expected_old: args?.expected_old as string | undefined,
        });
        return { content: [{ type: "text" as const, text: JSON.stringify({ success: true, ...rotationResult }, null, 2) }] };
      }

      case "google_ads_update_campaign_geo_target_type": {
        const customerId = args?.customer_id as string || "";
        const campaignIds = args?.campaign_ids as string[];
        const mode = args?.mode as string;
        const label = args?.label as string | undefined;

        if (!campaignIds || campaignIds.length === 0 || !mode) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: "campaign_ids and mode are required." }, null, 2) }] };
        }
        if (!(mode in POSITIVE_GEO_TARGET_TYPE)) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: `mode must be one of ${Object.keys(POSITIVE_GEO_TARGET_TYPE).join(", ")}.` }, null, 2) }] };
        }

        if (!args?.confirm) {
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({
                dry_run: true,
                action: "update_campaign_geo_target_type",
                campaign_ids: campaignIds,
                mode,
                label: label ?? null,
                message: "Pass confirm: true to apply.",
              }, null, 2),
            }],
          };
        }

        const geoTargetTypeResult = await getAdsManager().updateCampaignGeoTargetType(customerId, campaignIds, mode, label, {
          expected_old: args?.expected_old as string | undefined,
        });
        return { content: [{ type: "text" as const, text: JSON.stringify({ success: true, ...geoTargetTypeResult }, null, 2) }] };
      }

      case "google_ads_update_campaign_end_date": {
        const customerId = args?.customer_id as string || "";
        const campaignIds = args?.campaign_ids as string[];
        const endDate = args?.end_date as string;
        const label = args?.label as string | undefined;

        if (!campaignIds || campaignIds.length === 0 || !endDate) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: "campaign_ids and end_date are required." }, null, 2) }] };
        }

        // The dry run reads live names and end dates (no write), so a wrong id
        // shows up before confirm.
        const endDateResult = await getAdsManager().updateCampaignEndDate(customerId, campaignIds, endDate, label, {
          expected_old: args?.expected_old as string | undefined,
          dry_run: !args?.confirm,
          ...guardArgs(args),
        });
        const payload = endDateResult.dry_run
          ? { ...endDateResult, message: "Pass confirm: true to apply." }
          : { success: endDateResult.all_match, ...endDateResult };
        return { content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }] };
      }

      case "google_ads_update_campaign_network_settings": {
        const customerId = args?.customer_id as string || "";
        const campaignIds = args?.campaign_ids as string[];
        const label = args?.label as string | undefined;
        const settings: NetworkSettingsInput = {
          search_partners: args?.search_partners as boolean | undefined,
          display_network: args?.display_network as boolean | undefined,
        };

        if (!campaignIds || campaignIds.length === 0) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: "campaign_ids is required." }, null, 2) }] };
        }
        if (settings.search_partners === undefined && settings.display_network === undefined) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: "At least one of search_partners or display_network is required." }, null, 2) }] };
        }

        if (!args?.confirm) {
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({
                dry_run: true,
                action: "update_campaign_network_settings",
                campaign_ids: campaignIds,
                search_partners: settings.search_partners ?? null,
                display_network: settings.display_network ?? null,
                label: label ?? null,
                message: "Pass confirm: true to apply. Refuses non-SEARCH campaigns; applies today's claude-MM-DD-YY label.",
              }, null, 2),
            }],
          };
        }

        const networkResult = await getAdsManager().updateCampaignNetworkSettings(customerId, campaignIds, settings, label, {
          expected_old: args?.expected_old as NetworkSettingsInput | undefined,
        });
        return { content: [{ type: "text" as const, text: JSON.stringify({ success: true, ...networkResult }, null, 2) }] };
      }

      case "google_ads_update_campaign_audience_mode": {
        const r = await getAdsManager().updateCampaignAudienceMode(
          (args?.customer_id as string) || "",
          args?.campaign_ids as string[],
          args?.mode as AudienceMode,
          { expected_old: args?.expected_old as CurrentAudienceMode | undefined, dry_run: args?.confirm !== true }
        );
        const body = r.dry_run ? { ...r, message: "Nothing was changed. Pass confirm: true to apply." } : { success: true, ...r };
        return { content: [{ type: "text" as const, text: JSON.stringify(body, null, 2) }] };
      }

      case "google_ads_attach_campaign_user_list": {
        const r = await getAdsManager().attachCampaignUserList(
          (args?.customer_id as string) || "",
          args?.campaign_ids as string[],
          args?.user_list_id as string,
          {
            ...guardArgs(args),
            negative: args?.negative === true,
            accept_restricted_delivery: args?.accept_restricted_delivery === true,
            dry_run: args?.confirm !== true,
          }
        );
        const body = r.dry_run ? { ...r, message: "Nothing was changed. Pass confirm: true to apply." } : { success: true, ...r };
        return { content: [{ type: "text" as const, text: JSON.stringify(body, null, 2) }] };
      }

      // Video targeting tools. Mode: validate_only → Google validates, nothing
      // changes; else no confirm → dry-run plan (reads only); confirm → apply.
      case "google_ads_set_campaign_languages": {
        const customerId = args?.customer_id as string || "";
        const campaignIds = args?.campaign_ids as string[];
        const languages = args?.languages as string[];
        if (!campaignIds?.length || !languages?.length) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: "campaign_ids and languages are required." }, null, 2) }] };
        }
        const r = await getAdsManager().setCampaignLanguages(customerId, campaignIds, languages, {
          expected_old: args?.expected_old as string[] | undefined,
          validate_only: args?.validate_only === true,
          dry_run: args?.validate_only !== true && !args?.confirm,
        });
        return { content: [{ type: "text" as const, text: JSON.stringify({ success: true, ...r, ...(r as any).dry_run ? { message: "Pass confirm: true to apply, or validate_only: true to have Google check it without changing anything." } : {} }, null, 2) }] };
      }

      case "google_ads_add_youtube_channel_exclusions": {
        const customerId = args?.customer_id as string || "";
        const level = (args?.level as "account" | "campaign") || "account";
        const channelIds = args?.channel_ids as string[];
        if (!channelIds?.length) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: "channel_ids is required." }, null, 2) }] };
        }
        if (level !== "account" && level !== "campaign") {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: "level must be \"account\" or \"campaign\"." }, null, 2) }] };
        }
        const r = await getAdsManager().addYouTubeChannelExclusions(customerId, level, channelIds, (args?.campaign_ids as string[]) ?? [], {
          validate_only: args?.validate_only === true,
          dry_run: args?.validate_only !== true && !args?.confirm,
        });
        return { content: [{ type: "text" as const, text: JSON.stringify({ success: true, ...r }, null, 2) }] };
      }

      case "google_ads_add_ad_group_targeting": {
        const customerId = args?.customer_id as string || "";
        const adGroupIds = args?.ad_group_ids as string[];
        if (!adGroupIds?.length) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: "ad_group_ids is required." }, null, 2) }] };
        }
        const r = await getAdsManager().addAdGroupTargeting(customerId, adGroupIds, {
          topic_ids: args?.topic_ids as string[] | undefined,
          custom_audience_ids: args?.custom_audience_ids as string[] | undefined,
        }, {
          validate_only: args?.validate_only === true,
          dry_run: args?.validate_only !== true && !args?.confirm,
        });
        return { content: [{ type: "text" as const, text: JSON.stringify({ success: true, ...r }, null, 2) }] };
      }

      case "google_ads_create_custom_audience": {
        const customerId = args?.customer_id as string || "";
        const r = await getAdsManager().createCustomAudience(customerId, {
          name: args?.name as string,
          type: args?.type as CustomAudienceInput["type"],
          keywords: args?.keywords as string[] | undefined,
          urls: args?.urls as string[] | undefined,
          description: args?.description as string | undefined,
        }, {
          validate_only: args?.validate_only === true,
          dry_run: args?.validate_only !== true && !args?.confirm,
        });
        return { content: [{ type: "text" as const, text: JSON.stringify({ success: true, ...r }, null, 2) }] };
      }

      case "google_ads_create_lookalike_user_list": {
        const customerId = args?.customer_id as string || "";
        const r = await getAdsManager().createLookalikeUserList(customerId, {
          name: args?.name as string,
          seed_user_list_ids: args?.seed_user_list_ids as string[],
          expansion_level: args?.expansion_level as LookalikeInput["expansion_level"],
          country_codes: args?.country_codes as string[],
        }, {
          validate_only: args?.validate_only === true,
          dry_run: args?.validate_only !== true && !args?.confirm,
        });
        return { content: [{ type: "text" as const, text: JSON.stringify({ success: true, ...r }, null, 2) }] };
      }

      case "google_ads_update_video_inventory": {
        const customerId = args?.customer_id as string || "";
        const campaignIds = args?.campaign_ids as string[];
        if (!campaignIds?.length) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: "campaign_ids is required." }, null, 2) }] };
        }
        const r = await getAdsManager().updateVideoInventory(customerId, campaignIds, {
          allow_shorts: args?.allow_shorts as boolean | undefined,
          allow_in_feed: args?.allow_in_feed as boolean | undefined,
          allow_in_stream: args?.allow_in_stream as boolean | undefined,
        }, {
          validate_only: args?.validate_only === true,
          dry_run: args?.validate_only !== true && !args?.confirm,
        });
        return { content: [{ type: "text" as const, text: JSON.stringify({ success: true, ...r }, null, 2) }] };
      }

      case "google_ads_update_recommendation_subscriptions": {
        const customerId = args?.customer_id as string || "";
        const types = args?.recommendation_types as string[];
        const status = args?.status as SubscriptionStatus;
        if (!types || types.length === 0 || !status) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: "recommendation_types and status are required." }, null, 2) }] };
        }
        const subResult = await getAdsManager().updateRecommendationSubscriptions(customerId, types, status, {
          expected_old: args?.expected_old as SubscriptionStatus | undefined,
          dry_run: !args?.confirm,
        });
        return { content: [{ type: "text" as const, text: JSON.stringify({ success: !args?.confirm ? undefined : true, ...subResult, message: args?.confirm ? undefined : "Pass confirm: true to apply." }, null, 2) }] };
      }

      case "google_ads_link_asset_to_campaign": {
        // Lead-form refusal lives in the normalizer, so it fires before the
        // read, the dry run and any write.
        const normalized = normalizeLinkAssetToCampaignArgs(args as Record<string, unknown>);
        if ("error" in normalized) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: normalized.error }, null, 2) }], isError: true };
        }
        const customerId = normalized.customer_id || "";
        const manager = getAdsManager();
        const result = await runLinkAssetToCampaign(normalized, {
          getState: (ids, ft) => manager.getCampaignAssetState(customerId, ids, ft),
          link: (a) => manager.linkAssetToCampaign(customerId, a),
        });
        return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }], ...("error" in result ? { isError: true } : {}) };
      }

      case "google_ads_link_asset_to_ad_group": {
        // Lead-form refusal lives in the normalizer, so it fires before the
        // dry-run read and before any write.
        const normalized = normalizeLinkAssetToAdGroupArgs(args as Record<string, unknown>);
        if ("error" in normalized) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: normalized.error }, null, 2) }], isError: true };
        }
        const customerId = normalized.customer_id || "";
        const manager = getAdsManager();
        const result = await runLinkAssetToAdGroup(normalized, {
          getState: (ids, ft) => manager.getAdGroupAssetState(customerId, ids, ft),
          link: (a) => manager.linkAssetToAdGroup(customerId, a),
        });
        return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }], ...("error" in result ? { isError: true } : {}) };
      }

      case "google_ads_create_callout": {
        const normalized = normalizeCreateCalloutArgs(args as Record<string, unknown>);
        if ("error" in normalized) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: normalized.error }, null, 2) }] };
        }
        if (!normalized.confirm) {
          return { content: [{ type: "text" as const, text: JSON.stringify(buildCreateCalloutDryRun(normalized), null, 2) }] };
        }
        const customerId = normalized.customer_id || "";
        const result = await getAdsManager().createCallout(customerId, { callout_text: normalized.callout_text });
        return { content: [{ type: "text" as const, text: JSON.stringify({ success: true, ...result }, null, 2) }] };
      }

      case "google_ads_create_structured_snippet": {
        const normalized = normalizeCreateStructuredSnippetArgs(args as Record<string, unknown>);
        if ("error" in normalized) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: normalized.error }, null, 2) }] };
        }
        if (!normalized.confirm) {
          return { content: [{ type: "text" as const, text: JSON.stringify(buildCreateStructuredSnippetDryRun(normalized), null, 2) }] };
        }
        const customerId = normalized.customer_id || "";
        const result = await getAdsManager().createStructuredSnippet(customerId, {
          header: normalized.header,
          values: normalized.values,
        });
        return { content: [{ type: "text" as const, text: JSON.stringify({ success: true, ...result }, null, 2) }] };
      }

      case "google_ads_link_asset_to_customer": {
        const normalized = normalizeLinkAssetToCustomerArgs(args as Record<string, unknown>);
        if ("error" in normalized) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: normalized.error }, null, 2) }] };
        }
        if (!normalized.confirm) {
          return { content: [{ type: "text" as const, text: JSON.stringify(buildLinkAssetToCustomerDryRun(normalized), null, 2) }] };
        }
        const customerId = normalized.customer_id || "";
        const result = await getAdsManager().linkAssetToCustomer(customerId, {
          asset_id: normalized.asset_id,
          field_type: normalized.field_type,
        });
        return { content: [{ type: "text" as const, text: JSON.stringify({ success: true, ...result }, null, 2) }] };
      }

      case "google_ads_get_campaign_diagnostics": {
        const customerId = args?.customer_id as string || "";
        const campaignIds = args?.campaign_ids as string[] | undefined;
        const diagResult = await getAdsManager().getCampaignDiagnostics(customerId, campaignIds);
        return { content: [{ type: "text" as const, text: JSON.stringify(diagResult, null, 2) }] };
      }

      case "google_ads_get_ad_strength": {
        const customerId = args?.customer_id as string || "";
        const campaignIds = args?.campaign_ids as string[] | undefined;
        const adGroupIds = args?.ad_group_ids as string[] | undefined;
        const customer = getAdsManager().getCustomer(customerId);

        let adStrengthQuery = `
          SELECT
            campaign.id,
            campaign.name,
            ad_group.id,
            ad_group.name,
            ad_group_ad.ad.id,
            ad_group_ad.ad.type,
            ad_group_ad.ad.final_urls,
            ad_group_ad.ad.responsive_search_ad.headlines,
            ad_group_ad.ad.responsive_search_ad.descriptions,
            ad_group_ad.ad_strength,
            ad_group_ad.status,
            ad_group_ad.policy_summary.approval_status,
            ad_group_ad.policy_summary.review_status
          FROM ad_group_ad
          WHERE ad_group_ad.status != 'REMOVED'
        `;
        if (campaignIds && campaignIds.length > 0) {
          adStrengthQuery += ` AND campaign.id IN (${campaignIds.map(sanitizeNumericId).join(",")})`;
        }
        if (adGroupIds && adGroupIds.length > 0) {
          adStrengthQuery += ` AND ad_group.id IN (${adGroupIds.map(sanitizeNumericId).join(",")})`;
        }
        adStrengthQuery += ` ORDER BY campaign.name, ad_group.name`;

        const adStrengthResult = await withResilience(() => customer.query(adStrengthQuery), "getAdStrength");
        return { content: [{ type: "text" as const, text: JSON.stringify(safeResponse(adStrengthResult, "getAdStrength"), null, 2) }] };
      }

      case "google_ads_gaql_query": {
        const customerId = args?.customer_id as string || "";
        const query = args?.query as string;

        // Block mutation statements -- GAQL query tool is read-only
        const upperQuery = query.toUpperCase().trim();
        if (upperQuery.startsWith("INSERT") || upperQuery.startsWith("UPDATE") || upperQuery.startsWith("DELETE") || upperQuery.startsWith("CREATE") || upperQuery.startsWith("DROP")) {
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({ error: "GAQL query tool is read-only. Mutation statements (INSERT, UPDATE, DELETE) are not allowed. Use the dedicated create/update tools instead." }, null, 2),
            }],
          };
        }

        const result = await getAdsManager().executeGaql(customerId, query);
        // Query-time guard: campaign_shared_set returns REMOVED links too, so an
        // unfiltered read shows unlinked lists as still-attached (2026-07-23 false
        // positive). Prepend a warning block; leave the JSON result unchanged.
        const sharedSetWarning = sharedSetLinkWarning(query);
        const gaqlContent: Array<{ type: "text"; text: string }> = [];
        if (sharedSetWarning) {
          gaqlContent.push({ type: "text" as const, text: sharedSetWarning });
        }
        gaqlContent.push({ type: "text" as const, text: JSON.stringify(result, null, 2) });
        return { content: gaqlContent };
      }

      case "google_ads_keyword_volume": {
        const customerId = args?.customer_id as string || "";
        const keywords = args?.keywords as string[];

        // Enforce max 20 keywords per request
        if (keywords.length > 20) {
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({ error: `Too many keywords (${keywords.length}). Maximum is 20 per request. Split into multiple calls.` }, null, 2),
            }],
          };
        }

        const geoTargetConstants = args?.geo_target_constants as string[] | undefined;
        const language = args?.language as string | undefined;
        const result = await getAdsManager().keywordVolume(customerId, keywords, geoTargetConstants, language);
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify(result, null, 2),
          }],
        };
      }

      case "google_ads_create_demand_gen_multi_asset_ad": {
        const customerId = args?.customer_id as string || "";
        try {
          const result = await getAdsManager().createDemandGenMultiAssetAd(customerId, {
            ad_group_id: args?.ad_group_id as string,
            name: args?.name as string | undefined,
            final_urls: args?.final_urls as string[],
            business_name: args?.business_name as string,
            call_to_action: args?.call_to_action as string,
            marketing_image_asset_ids: args?.marketing_image_asset_ids as string[],
            square_marketing_image_asset_ids: args?.square_marketing_image_asset_ids as
              | string[]
              | undefined,
            portrait_marketing_image_asset_ids: args?.portrait_marketing_image_asset_ids as
              | string[]
              | undefined,
            logo_image_asset_ids: args?.logo_image_asset_ids as string[] | undefined,
            video_asset_ids: args?.video_asset_ids as string[] | undefined,
            headlines: args?.headlines as Array<string | { text: string; pinned_position?: number }>,
            long_headlines: args?.long_headlines as string[] | undefined,
            descriptions: args?.descriptions as string[],
            labels: args?.labels as string[] | undefined,
            allow_person_photo_logos: args?.allow_person_photo_logos === true,
          }, guardArgs(args));
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({
                success: true,
                message: "Demand Gen multi-asset ad created (PAUSED). Review in Google Ads before enabling.",
                ...result,
              }, null, 2),
            }],
          };
        } catch (e: any) {
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({ success: false, error: e.message, ...readBackErrorDetail(e), ...guardErrorDetail(e) }, null, 2),
            }],
          };
        }
      }

      case "google_ads_create_demand_gen_video_responsive_ad": {
        const customerId = (args?.customer_id as string) || "";
        try {
          const result: any = await getAdsManager().createDemandGenVideoResponsiveAd(customerId, {
            ad_group_id: args?.ad_group_id as string,
            name: args?.name as string | undefined,
            final_urls: args?.final_urls as string[],
            business_name: args?.business_name as string,
            video_asset_ids: args?.video_asset_ids as string[],
            logo_image_asset_ids: args?.logo_image_asset_ids as string[],
            companion_banner_asset_ids: args?.companion_banner_asset_ids as string[] | undefined,
            call_to_action_asset_ids: args?.call_to_action_asset_ids as string[] | undefined,
            headlines: args?.headlines as string[] | undefined,
            long_headlines: args?.long_headlines as string[] | undefined,
            descriptions: args?.descriptions as string[] | undefined,
            breadcrumb1: args?.breadcrumb1 as string | undefined,
            breadcrumb2: args?.breadcrumb2 as string | undefined,
            labels: args?.labels as string[] | undefined,
            allow_person_photo_logos: args?.allow_person_photo_logos === true,
            validate_only: args?.validate_only === true,
          }, guardArgs(args));
          const message = result.validate_only
            ? "Validated by Google (validate_only): nothing was created."
            : "Demand Gen video ad created (PAUSED) and read back with every requested asset. Review in Google Ads before enabling.";
          return {
            content: [{ type: "text" as const, text: JSON.stringify({ success: true, message, ...result }, null, 2) }],
          };
        } catch (e: any) {
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({ success: false, error: e.message, ...readBackErrorDetail(e), ...guardErrorDetail(e) }, null, 2),
            }],
          };
        }
      }

      case "google_ads_update_demand_gen_multi_asset_ad": {
        try {
          const norm = normalizeUpdateDemandGenMultiAssetAdArgs(args as Record<string, unknown> | undefined);
          const result: any = await getAdsManager().updateDemandGenMultiAssetAd(norm.customerId, norm.input);
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({
                ...result,
                message: result.validate_only
                  ? `validate_only: Google accepted the edit to ${result.updated_fields.join(", ")}; nothing was changed.`
                  : result.success
                  ? `Demand Gen ad updated in place. Updated fields: ${result.updated_fields.join(", ")}`
                  : "Update failed",
              }, null, 2),
            }],
          };
        } catch (e: any) {
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({ success: false, error: e.message, ...guardErrorDetail(e) }, null, 2),
            }],
          };
        }
      }

      case "google_ads_update_video_ad_videos": {
        const customerId = args?.customer_id as string || "";
        try {
          const result = await getAdsManager().updateVideoAdVideos(customerId, {
            ad_id: args?.ad_id as string,
            videos: args?.videos as string[],
            mode: args?.mode as "append" | "replace" | undefined,
            skip_visibility_check: args?.skip_visibility_check as boolean | undefined,
            expected_old: args?.expected_old as string[] | undefined,
          });
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({
                ...result,
                message: (result as any).message
                  ?? `Video ad updated in place: ${result.videos_before} → ${result.videos_after} videos (${result.added_assets.length} added).`,
              }, null, 2),
            }],
          };
        } catch (e: any) {
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({ success: false, error: e.message, ...guardErrorDetail(e) }, null, 2),
            }],
          };
        }
      }

      case "google_ads_create_page_feed": {
        const customerId = args?.customer_id as string || "";
        try {
          const result = await getAdsManager().createPageFeed(customerId, {
            campaign_id: args?.campaign_id,
            name: args?.name as string,
            urls: args?.urls as string[],
            label: args?.label as string | undefined,
          }, guardArgs(args));
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({ success: true, ...result }, null, 2),
            }],
          };
        } catch (e: any) {
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({ success: false, error: e.message, ...guardErrorDetail(e) }, null, 2),
            }],
          };
        }
      }

      case "google_ads_create_image_asset": {
        const customerId = args?.customer_id as string || "";
        try {
          const result = await getAdsManager().createImageAsset(customerId, {
            name: args?.name as string,
            file_path: args?.file_path as string | undefined,
            base64_data: args?.base64_data as string | undefined,
          });
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({ success: true, ...result }, null, 2),
            }],
          };
        } catch (e: any) {
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({ success: false, error: e.message, ...guardErrorDetail(e) }, null, 2),
            }],
          };
        }
      }

      case "google_ads_create_lead_form_asset": {
        assertWriteAllowed(name);
        try {
          assertLeadFormExplicitlyRequested(args as any, name);
        } catch (e: any) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: e.message }, null, 2) }], isError: true };
        }
        const customerId = args?.customer_id as string || "";
        try {
          const result = await getAdsManager().createLeadFormAsset(customerId, {
            name: args?.name as string,
            business_name: args?.business_name as string,
            call_to_action: args?.call_to_action as any,
            call_to_action_description: args?.call_to_action_description as string,
            headline: args?.headline as string,
            description: args?.description as string,
            privacy_policy_url: args?.privacy_policy_url as string,
            privacy_policy_text: args?.privacy_policy_text as string | undefined,
            final_urls: args?.final_urls as string[],
            post_submit_headline: args?.post_submit_headline as string,
            post_submit_description: args?.post_submit_description as string,
            post_submit_call_to_action: args?.post_submit_call_to_action as any,
            desired_intent: args?.desired_intent as any,
            fields: args?.fields as any,
            background_image_asset_id: args?.background_image_asset_id as string | undefined,
            qualifying_questions: args?.qualifying_questions as any,
            custom_questions: args?.custom_questions as any,
            webhook: args?.webhook as any,
          }, { validate_only: args?.validate_only === true, ...guardArgs(args) });
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({ success: true, ...result }, null, 2),
            }],
          };
        } catch (e: any) {
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({ success: false, error: e.message, ...guardErrorDetail(e) }, null, 2),
            }],
          };
        }
      }

      // ============================================
      // EXPERIMENT DISPATCH
      // ============================================

      case "google_ads_create_experiment": {
        assertWriteAllowed(name);
        const customerId = args?.customer_id as string || "";
        try {
          const result = await getAdsManager().createExperiment(customerId, {
            base_campaign_id: args?.base_campaign_id as string,
            name: args?.name as string,
            description: args?.description as string | undefined,
            suffix: args?.suffix as string | undefined,
            traffic_split_percent: args?.traffic_split_percent as number | undefined,
            start_date: args?.start_date as string | undefined,
            end_date: args?.end_date as string | undefined,
          });
          return { content: [{ type: "text" as const, text: JSON.stringify({ success: true, ...result }, null, 2) }] };
        } catch (e: any) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ success: false, error: e.message, ...guardErrorDetail(e) }, null, 2) }] };
        }
      }

      case "google_ads_list_experiments": {
        const customerId = args?.customer_id as string || "";
        const result = await getAdsManager().listExperiments(customerId, {
          campaignId: args?.campaign_id as string | undefined,
          statusFilter: args?.status_filter as string | undefined,
          includeRemoved: args?.include_removed === true,
        });
        return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
      }

      case "google_ads_get_experiment": {
        const customerId = args?.customer_id as string || "";
        try {
          const result = await getAdsManager().getExperiment(customerId, args?.experiment_id as string);
          return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
        } catch (e: any) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ success: false, error: e.message, ...guardErrorDetail(e) }, null, 2) }] };
        }
      }

      case "google_ads_schedule_experiment": {
        assertWriteAllowed(name);
        const customerId = args?.customer_id as string || "";
        try {
          const result = await getAdsManager().scheduleExperiment(customerId, args?.experiment_id as string);
          return { content: [{ type: "text" as const, text: JSON.stringify({ success: true, ...result }, null, 2) }] };
        } catch (e: any) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ success: false, error: e.message, ...guardErrorDetail(e) }, null, 2) }] };
        }
      }

      case "google_ads_end_experiment": {
        assertWriteAllowed(name);
        const customerId = args?.customer_id as string || "";
        try {
          const result = await getAdsManager().endExperiment(customerId, args?.experiment_id as string);
          return { content: [{ type: "text" as const, text: JSON.stringify({ success: true, ...result }, null, 2) }] };
        } catch (e: any) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ success: false, error: e.message, ...guardErrorDetail(e) }, null, 2) }] };
        }
      }

      case "google_ads_promote_experiment": {
        assertWriteAllowed(name);
        const customerId = args?.customer_id as string || "";
        try {
          const validateOnly = args?.validate_only === true;
          const result = await getAdsManager().promoteExperiment(customerId, args?.experiment_id as string, validateOnly);
          return { content: [{ type: "text" as const, text: JSON.stringify({ success: true, ...result }, null, 2) }] };
        } catch (e: any) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ success: false, error: e.message, ...guardErrorDetail(e) }, null, 2) }] };
        }
      }

      case "google_ads_remove_experiment": {
        assertWriteAllowed(name);
        const customerId = args?.customer_id as string || "";
        try {
          const result = await getAdsManager().removeExperiment(customerId, args?.experiment_id as string);
          return { content: [{ type: "text" as const, text: JSON.stringify({ success: true, ...result }, null, 2) }] };
        } catch (e: any) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ success: false, error: e.message, ...guardErrorDetail(e) }, null, 2) }] };
        }
      }

      case "google_ads_update_campaign_ad_urls": {
        const customerId = args?.customer_id as string || "";
        const execute = args?.execute === true;
        if (execute) assertWriteAllowed(name);
        try {
          const result = await getAdsManager().updateCampaignAdUrls(
            customerId,
            args?.campaign_id as string,
            args?.new_final_url as string,
            execute,
            { expected_old: args?.expected_old as string | undefined, ...guardArgs(args) },
          );
          return { content: [{ type: "text" as const, text: JSON.stringify({ success: true, ...result }, null, 2) }] };
        } catch (e: any) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ success: false, error: e.message, ...guardErrorDetail(e) }, null, 2) }] };
        }
      }

      case "google_ads_update_ad_final_urls": {
        const customerId = args?.customer_id as string || "";
        const confirm = args?.confirm === true;
        if (confirm) assertWriteAllowed(name);
        try {
          const result = await getAdsManager().updateAdFinalUrls(
            customerId,
            args?.ad_group_id as string,
            (args?.ad_ids as string[]) ?? [],
            args?.new_final_url as string,
            confirm,
            { expected_old: args?.expected_old as string | undefined, ...guardArgs(args) },
          );
          return { content: [{ type: "text" as const, text: JSON.stringify({ success: true, ...result }, null, 2) }] };
        } catch (e: any) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ success: false, error: e.message, ...guardErrorDetail(e) }, null, 2) }] };
        }
      }

      case "google_ads_update_responsive_search_ad_text": {
        const customerId = args?.customer_id as string || "";
        const confirm = args?.confirm === true;
        if (confirm) assertWriteAllowed(name);
        try {
          const result = await getAdsManager().updateResponsiveSearchAdText(
            customerId,
            args?.ad_id as string,
            {
              headlines: args?.headlines as any,
              descriptions: args?.descriptions as any,
            },
            confirm,
            { expected_old: args?.expected_old as any },
          );
          return { content: [{ type: "text" as const, text: JSON.stringify({ success: true, ...result }, null, 2) }] };
        } catch (e: any) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ success: false, error: e.message, ...guardErrorDetail(e) }, null, 2) }] };
        }
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  } catch (rawError: any) {
    const error = classifyError(rawError);

    // Log classified error type for debugging
    logger.error({ errorType: error.name, tool: name }, error.message);

    const response: Record<string, unknown> = {
      error: true,
      error_type: error.name,
      message: error.message,
      server: __cliPkg.name,
    };

    if (rawError instanceof ExpectedOldMismatch) {
      response.current = rawError.current;
      response.expected = rawError.expected;
      response.write_made = false;
    } else if (rawError instanceof MagnitudeCeilingBlocked) {
      response.write_made = false;
    }

    if (error instanceof CredentialsSetupError) {
      response.action_required =
        "Credentials are not set up. Follow the steps in `message` (your own OAuth client, then `npx mcp-google-ads-auth`), then restart this server.";
    } else if (error instanceof GoogleAdsAuthError) {
      Object.assign(response, authErrorHint(process.env));
    } else if (error instanceof GoogleAdsRateLimitError) {
      response.retry_after_ms = error.retryAfterMs;
      response.action_required = `Rate limited. Retry after ${Math.ceil(error.retryAfterMs / 1000)} seconds.`;
    } else if (error instanceof GoogleAdsServiceError) {
      response.action_required = "Google Ads API server error. This is transient — retry in a few minutes.";
    } else {
      response.details = rawError.errors || rawError.stack;
    }

    // Size-limit error responses through safeResponse to prevent oversized payloads
    const safeErrorResponse = safeResponse(response, "error");
    return {
      isError: true,
      content: [{
        type: "text" as const,
        text: JSON.stringify(safeErrorResponse, null, 2),
      }],
    };
  }
}

// Exported so tests can connect an in-memory transport and drive the real
// handlers. main() serves stdio from buildServer() and never uses this instance.
export const server = buildServer();

// Start server
/**
 * Startup health check: one lightweight query proves the credentials work.
 * Skipped when a passing check is stamped in the last 30 minutes
 * (authCheckStamp.ts): every Claude session start launches this server twice,
 * and the check was ~2 SearchStream calls per session against the quota.
 * MCP_GOOGLE_ADS_SKIP_STARTUP_CHECK=1 turns it off, for tests that start the
 * server with fake credentials.
 */
export async function runStartupAuthCheck(
  config: Config,
  manager: () => Pick<GoogleAdsManager, "getCustomer">,
  opts: { stampDir?: string; now?: () => Date; env?: Record<string, string | undefined> } = {},
): Promise<"skipped" | "checked" | "no-client"> {
  if ((opts.env ?? process.env).MCP_GOOGLE_ADS_SKIP_STARTUP_CHECK === "1") {
    logger.info("Auth check skipped: MCP_GOOGLE_ADS_SKIP_STARTUP_CHECK=1");
    return "skipped";
  }
  const firstClient = Object.values(config.clients)[0];
  if (!firstClient) return "no-client";
  const login = firstClient.direct_access
    ? undefined
    : firstClient.mcc_customer_id || config.google_ads.mcc_customer_id;
  const outcome = await startupAuthCheck({
    stampPath: authCheckStampPath(firstClient.customer_id, login, opts.stampDir),
    now: opts.now,
    check: async () => {
      const customer = manager().getCustomer(firstClient.customer_id);
      await withResilience(() => customer.query(`SELECT customer.id FROM customer LIMIT 1`), "startup.authCheck");
    },
  });
  if (outcome === "skipped") {
    logger.info({ customerId: firstClient.customer_id }, "Auth check skipped: one passed in the last 30 minutes");
  } else {
    logger.info({ customerId: firstClient.customer_id, clientName: firstClient.name }, "Auth verified: successfully queried account");
  }
  return outcome;
}

/** Runs the startup check and logs a failure. A failure never stops the server. */
async function reportStartupAuthCheck(): Promise<void> {
  try {
    await runStartupAuthCheck(getConfig(), getAdsManager);
  } catch (err: any) {
    const classified = classifyError(err);
    if (classified instanceof GoogleAdsAuthError) {
      logger.error({ error: classified.message }, "Auth check FAILED — ALL API calls will fail until auth is fixed");
    } else {
      logger.warn({ error: err.message }, "Auth check returned non-auth error (may be OK)");
    }
  }
}

/**
 * serveStdio() with a transport that failed to start reported as a rejection.
 * serveStdio only passes a start failure to `onerror` and keeps the process
 * up, so main() would never reach exitOnStartupFailure. serveStdio calls
 * start() before it returns, so `started` is set by the time it is awaited.
 */
async function serveStdioOrThrow(factory: () => Server): Promise<void> {
  const transport = new StdioServerTransport();
  const start = transport.start.bind(transport);
  let started: Promise<void> = Promise.reject(new Error("serveStdio did not start the stdio transport"));
  started.catch(() => {});
  transport.start = () => (started = start());
  serveStdio(factory, { transport });
  await started;
}

async function main() {
  const writeMode = isWriteEnabled();
  logger.info(
    { writeEnabled: writeMode, envVar: "GOOGLE_ADS_MCP_WRITE" },
    writeMode
      ? "Write operations ENABLED (mutating tools exposed)"
      : "Read-only mode (write tools hidden -- set GOOGLE_ADS_MCP_WRITE=true to enable)",
  );

  // Not awaited, so a slow check cannot hold initialize. Assigned before
  // serving, so no tool call can arrive ahead of it.
  startupCheckSettled = reportStartupAuthCheck();
  // serveStdio answers both eras: a 2025 client's initialize and a 2026-07-28
  // client's server/discover. server.connect() alone serves 2025 clients only.
  await serveStdioOrThrow(buildServer);
  logger.info("MCP Google Ads server running");
}

process.on("SIGTERM", () => {
  console.error("[shutdown] SIGTERM received, exiting");
  process.exit(0);
});

process.on("SIGINT", () => {
  console.error("[shutdown] SIGINT received, exiting");
  process.exit(0);
});

// Client disconnection during shutdown (POSIX-only; see platform.ts)
onPosixSignal("SIGPIPE", () => {
  // No-op: expected when Claude Desktop closes the stdio pipe first
});

process.on("unhandledRejection", (reason) => {
  console.error("[error] Unhandled promise rejection:", reason);
});

// Only auto-start the server when this module is executed directly (as the
// CLI entrypoint), not when it's imported (e.g. by unit tests). Comparing the
// resolved module path to process.argv[1] is the ESM-equivalent of the
// CommonJS `require.main === module` guard.
function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return fileURLToPath(import.meta.url) === realpathSync(entry);
  } catch {
    return false;
  }
}

if (isMainModule()) {
  main().catch(exitOnStartupFailure);
}
