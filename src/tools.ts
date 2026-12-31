import type { Tool } from "@modelcontextprotocol/server";

export const tools: Tool[] = [
  {
    name: "google_ads_get_client_context",
    description: "Get the current client context and health status based on working directory. Call this first to confirm which Google Ads account you're working with.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        working_directory: {
          type: "string",
          description: "The current working directory",
        },
      },
      required: ["working_directory"],
    },
  },
  {
    name: "google_ads_list_campaigns",
    description: "List all campaigns for the current client account Returns an array of rows. If the result is too large for one response it is cut and returned as { rows, truncated: true, original_count, returned_count } instead: that result is PARTIAL, so counts or totals computed from it are understated. Narrow the date range or filters and re-run until truncated is absent.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: {
          type: "string",
          description: "The customer ID (will use context if not provided)",
        },
      },
    },
  },
  {
    name: "google_ads_list_ad_groups",
    description: "List ad groups, optionally filtered by campaign Returns an array of rows. If the result is too large for one response it is cut and returned as { rows, truncated: true, original_count, returned_count } instead: that result is PARTIAL, so counts or totals computed from it are understated. Narrow the date range or filters and re-run until truncated is absent.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        campaign_id: { type: "string" },
      },
    },
  },
  {
    name: "google_ads_get_campaign_tracking",
    description: "Get campaign tracking parameters including tracking URL template, final URL suffix, and custom URL parameters",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        campaign_id: { type: "string", description: "The numeric string campaign ID to get tracking info for" },
      },
      required: ["campaign_id"],
    },
  },
  {
    name: "google_ads_list_pending_changes",
    description: "List all pending changes awaiting review: PAUSED campaigns, ad groups, ads and keywords with a claude- label. `counts` gives each section total_rows (one row per item per claude- label), total_items (distinct items) and returned_rows. If everything does not fit in one response it has truncated: true, rows per label in `labels`, and counts.<section>.next_offset for each section with more rows: that response is PARTIAL. Get the rest by calling again with entity_type and offset=next_offset until next_offset is gone; add label to narrow to one label. If a total changes between pages, start again at offset 0.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        entity_type: {
          type: "string",
          enum: ["campaigns", "adGroups", "ads", "keywords"],
          description: "Return one section only. Required with offset.",
        },
        offset: {
          type: "integer",
          minimum: 0,
          description: "Rows of that section to skip: pass counts.<section>.next_offset from the previous response.",
        },
        label: { type: "string", description: "Only rows carrying this exact label name, e.g. claude-11-25-26." },
      },
    },
  },
  {
    name: "google_ads_validate_ad",
    description: "Validate an RSA without creating it. Use this to check for errors before creating. Enforces: 3-15 headlines (≤30 chars), 2-4 descriptions (≤90 chars), ≥1 final URL, both path1 AND path2 present (≤15 chars each), ≥1 label. Also enforces a house floor of ≥15 headlines and ≥4 descriptions by default (mirroring google_ads_create_responsive_search_ad's pre-check) -- pass allow_partial_assets: true to preview a below-floor ad without that rejection. Also returns `warnings`: Google editorial-policy risks that pass creation but can be disapproved in review (emoji and unsupported characters, repeated or misused punctuation and symbols, gimmicky capitals, spacing, phone numbers in ad text, repetition, display-path characters, display/final URL domain mismatch). Each is { rule, check, field, text, message, policy_url }. Warnings never set valid: false and never change the copy.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        headlines: {
          type: "array",
          items: { type: "string" },
          description: "3-15 headlines, max 30 chars each",
        },
        descriptions: {
          type: "array",
          items: { type: "string" },
          description: "2-4 descriptions, max 90 chars each",
        },
        final_urls: {
          type: "array",
          items: { type: "string" },
        },
        path1: {
          type: "string",
          description: "Display URL path segment 1 (required, max 15 chars). Shown in ad preview.",
        },
        path2: {
          type: "string",
          description: "Display URL path segment 2 (required, max 15 chars). Shown in ad preview.",
        },
        labels: {
          type: "array",
          items: { type: "string" },
          description: "At least 1 label required (e.g. 'claude-2026-04-12' for versioning). Enables later discovery and auditing.",
        },
        allow_partial_assets: {
          type: "boolean",
          description: "House-floor escape hatch. Defaults to false, meaning ≥15 headlines and ≥4 descriptions are required. Pass true to preview an ad with fewer (still subject to the API's own 3/2 minimums).",
        },
        acronyms: {
          type: "array",
          items: { type: "string" },
          description: "Acronyms or brand names with non-standard capitals to skip in the capitalization warning, added to the defaults (DLP, DSPM, CASB, ASAP and other common acronyms). Case-insensitive, e.g. [\"ZTNA\", \"LaTeX\"].",
        },
      },
      required: ["headlines", "descriptions", "final_urls", "path1", "path2", "labels"],
    },
  },
  {
    name: "google_ads_create_campaign",
    description: "Create a new campaign (will be PAUSED until approved). Defaults: channel_type=SEARCH, bidding_strategy=MANUAL_CPC (SEARCH) or MAXIMIZE_CONVERSIONS (DEMAND_GEN), language_id=1000 (English). For DEMAND_GEN provide geo_target_ids (Google Ads geo target constant IDs, e.g. '21134' for Alaska). TARGET_CPA requires target_cpa (dollars). MAXIMIZE_CLICKS may take target_cpc_cap (dollars). start_date/end_date are YYYY-MM-DD. Budget, campaign and geo/language targeting are created in one atomic request: if Google refuses any part, nothing is created (no orphan budget). Set validate_only=true to have Google check the create first.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        confirm_override: {
          type: "boolean",
          description: "Write-guard override. When the client's write_guards.json policy finds a problem (URL lint, campaign-name timeframe or RTG token), the write is refused with the findings; pass true with a non-empty reason to write anyway. The override is logged. No policy file: no guard runs (write_guards.source is \"default-off\").",
        },
        reason: {
          type: "string",
          description: "Why the write-guard findings are being overridden. Required with confirm_override.",
        },
        customer_id: { type: "string" },
        name: { type: "string" },
        daily_budget: { type: "number", description: "Daily budget in dollars" },
        channel_type: {
          type: "string",
          enum: ["SEARCH", "DEMAND_GEN"],
          description: "Advertising channel type. Defaults to SEARCH.",
        },
        bidding_strategy: {
          type: "string",
          enum: ["MANUAL_CPC", "MAXIMIZE_CLICKS", "MAXIMIZE_CONVERSIONS", "TARGET_CPA"],
          description: "Bidding strategy. Defaults to MANUAL_CPC for SEARCH, MAXIMIZE_CONVERSIONS for DEMAND_GEN.",
        },
        target_cpa: {
          type: "number",
          description: "Target CPA in dollars (required if bidding_strategy=TARGET_CPA).",
        },
        target_cpc_cap: {
          type: "number",
          description: "Optional CPC ceiling in dollars for MAXIMIZE_CLICKS strategy.",
        },
        geo_target_ids: {
          type: "array",
          items: { type: "string" },
          description: "Google Ads geo target constant IDs (e.g. '21134' = Alaska, '21141' = Maine).",
        },
        language_id: {
          type: "string",
          description: "Language constant ID. Defaults to '1000' (English).",
        },
        start_date: {
          type: "string",
          description: "YYYY-MM-DD start date (optional).",
        },
        end_date: {
          type: "string",
          description: "YYYY-MM-DD end date (optional).",
        },
        validate_only: {
          type: "boolean",
          description: "true sends the create with validate_only so Google checks the budget, campaign and targeting and nothing is created (no labels). Default false.",
        },
      },
      required: ["name", "daily_budget"],
    },
  },
  {
    name: "google_ads_create_ad_group",
    description: "Create a new ad group (will be PAUSED until approved). Returns ad group ID. type defaults to SEARCH_STANDARD for back-compat; use DEMAND_GEN_MULTI_ASSET_AD_GROUP for Demand Gen campaigns, with demand_gen_channels.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        campaign_id: { type: "string" },
        name: { type: "string" },
        cpc_bid: { type: "number", description: "CPC bid in dollars" },
        type: {
          type: "string",
          enum: ["SEARCH_STANDARD", "DEMAND_GEN_MULTI_ASSET_AD_GROUP"],
          description: "Ad group type. Defaults to SEARCH_STANDARD. Use DEMAND_GEN_MULTI_ASSET_AD_GROUP for Demand Gen campaigns.",
        },
        demand_gen_channels: {
          type: "array",
          items: {
            type: "string",
            enum: ["DISCOVER", "GMAIL", "DISPLAY", "YOUTUBE_IN_FEED", "YOUTUBE_IN_STREAM", "YOUTUBE_SHORTS"],
          },
          description: "Required for DEMAND_GEN_MULTI_ASSET_AD_GROUP, refused otherwise: the channels the ad group serves on. Every channel not named is set off. Copying an ad group? Read the source's ad_group.demand_gen_ad_group_settings.channel_controls and pass the same channels.",
        },
      },
      required: ["campaign_id", "name"],
    },
  },
  {
    name: "google_ads_create_responsive_search_ad",
    description: "Create a responsive search ad (will be PAUSED until approved). Validates before creating. Headlines/descriptions can be plain strings or objects with pinned_position (1-3 for headlines, 1-2 for descriptions). path1 and path2 are required (display URL paths). A `claude-YYYY-MM-DD` label is auto-applied; pass additional `labels` to attach more. By default requires ≥15 headlines and ≥4 descriptions (house floor, stricter than the API's own 3/2 minimums); pass allow_partial_assets: true to override.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        confirm_override: {
          type: "boolean",
          description: "Write-guard override. When the client's write_guards.json policy finds a problem (URL lint, campaign-name timeframe or RTG token), the write is refused with the findings; pass true with a non-empty reason to write anyway. The override is logged. No policy file: no guard runs (write_guards.source is \"default-off\").",
        },
        reason: {
          type: "string",
          description: "Why the write-guard findings are being overridden. Required with confirm_override.",
        },
        customer_id: { type: "string" },
        ad_group_id: { type: "string" },
        final_urls: { type: "array", items: { type: "string" } },
        headlines: {
          type: "array",
          items: {
            oneOf: [
              { type: "string" },
              {
                type: "object",
                properties: {
                  text: { type: "string" },
                  pinned_position: { type: "number", description: "Pin to position 1, 2, or 3" },
                },
                required: ["text"],
              },
            ],
          },
        },
        descriptions: {
          type: "array",
          items: {
            oneOf: [
              { type: "string" },
              {
                type: "object",
                properties: {
                  text: { type: "string" },
                  pinned_position: { type: "number", description: "Pin to position 1 or 2" },
                },
                required: ["text"],
              },
            ],
          },
        },
        path1: {
          type: "string",
          description: "Display URL path segment 1 (required, max 15 chars).",
        },
        path2: {
          type: "string",
          description: "Display URL path segment 2 (required, max 15 chars).",
        },
        labels: {
          type: "array",
          items: { type: "string" },
          description: "Optional additional labels to attach alongside the auto-applied claude-YYYY-MM-DD label. The auto-label alone satisfies the ≥1 label requirement, so this is for extra tagging only.",
        },
        label_descriptor: {
          type: "string",
          description: "Optional short description of WHAT this change is, appended to the auto label as a kebab slug: claude-MM-DD-YY-<label_descriptor> (e.g. \"brand cpa fix\" -> claude-07-23-26-brand-cpa-fix). Makes the audit label self-explanatory for rollback. Slugged automatically; bounded to the 80-char label limit on a word boundary.",
        },
        allow_partial_assets: {
          type: "boolean",
          description: "House-floor escape hatch. Defaults to false, meaning ≥15 headlines and ≥4 descriptions are required. Pass true to create an ad with fewer (still subject to the API's own 3/2 minimums).",
        },
      },
      required: ["ad_group_id", "final_urls", "headlines", "descriptions", "path1", "path2"],
    },
  },
  {
    name: "google_ads_create_keywords",
    description: "Create keywords for an ad group (will be PAUSED until approved). Keywords are auto-labeled for easy discovery via google_ads_list_pending_changes. Before writing, reads the negatives already in place for the ad group (account-level lists, lists attached to its campaign, campaign and ad-group negatives); any keyword one of them would block is listed in keyword_guard.conflicts. Warn-only: the keywords are always written.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        ad_group_id: { type: "string" },
        keywords: {
          type: "array",
          items: {
            type: "object",
            properties: {
              text: { type: "string" },
              match_type: { type: "string", enum: ["BROAD", "PHRASE", "EXACT"] },
            },
            required: ["text", "match_type"],
          },
        },
        label: {
          type: "string",
          description: "Label to apply to created keywords (default: 'claude-pending'). Use to group and find paused keywords later.",
        },
      },
      required: ["ad_group_id", "keywords"],
    },
  },
  {
    name: "google_ads_enable_items",
    description: "Enable paused campaigns, ad groups, or ads. REQUIRES USER APPROVAL. Use after reviewing in Google Ads UI. Auto-applies today's `Claude-MM-DD-YY` label; pass `labels` to attach additional custom labels so different enable operations stay distinguishable.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        campaign_ids: { type: "array", items: { type: "string" } },
        ad_group_ids: { type: "array", items: { type: "string" } },
        ad_ids: { type: "array", items: { type: "string" } },
        labels: {
          type: "array",
          items: { type: "string" },
          description: "Optional custom labels to apply to every enabled item (in addition to the auto-applied `Claude-MM-DD-YY` label). Labels are created if they don't exist.",
        },
      },
    },
  },
  {
    name: "google_ads_pause_items",
    description: "Pause enabled campaigns, ad groups, or ads. REQUIRES USER APPROVAL. This will stop items from serving. Auto-applies today's `Claude-MM-DD-YY` label; pass `labels` to attach additional custom labels so different pause operations stay distinguishable (e.g. `fix-landing-page-redirect`).",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        campaign_ids: { type: "array", items: { type: "string" } },
        ad_group_ids: { type: "array", items: { type: "string" } },
        ad_ids: { type: "array", items: { type: "string" } },
        labels: {
          type: "array",
          items: { type: "string" },
          description: "Optional custom labels to apply to every paused item (in addition to the auto-applied `Claude-MM-DD-YY` label). Labels are created if they don't exist.",
        },
      },
    },
  },
  {
    name: "google_ads_remove_items",
    description: "Remove campaigns, ad groups, or ads permanently. IRREVERSIBLE at the API level (reports on removed resources still work). DRY-RUN BY DEFAULT: omit `confirm` or pass `confirm: false` to get a preview; pass `confirm: true` to actually remove. Labels are applied BEFORE removal so the audit trail survives. Removals run in child-up order (ads → ad_groups → campaigns) so parent removes don't fail on enabled children. Auto-applies today's `Claude-MM-DD-YY` label.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        campaign_ids: { type: "array", items: { type: "string" } },
        ad_group_ids: { type: "array", items: { type: "string" } },
        ad_ids: { type: "array", items: { type: "string" } },
        confirm: {
          type: "boolean",
          description: "Must be true to actually remove. Omit or false for dry-run preview.",
        },
        labels: {
          type: "array",
          items: { type: "string" },
          description: "Optional custom labels to apply BEFORE removal (label-first ordering keeps the audit trail intact). Labels are created if they don't exist.",
        },
      },
    },
  },
  {
    name: "google_ads_apply_label",
    description: "Attach a label to existing campaigns, ad groups, ads or keywords without changing their status. Label is created if it doesn't exist. Useful for tagging items for audit trails or bulk ops. Keywords are passed as full criterion resource names and must belong to customer_id.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        label: {
          type: "string",
          description: "Label name. Created if it doesn't exist.",
        },
        campaign_ids: { type: "array", items: { type: "string" } },
        ad_group_ids: { type: "array", items: { type: "string" } },
        ad_ids: { type: "array", items: { type: "string" } },
        criterion_resource_names: {
          type: "array",
          items: { type: "string" },
          description: "Keyword resource names like customers/123/adGroupCriteria/456~789. Every one must belong to customer_id, or nothing is labelled.",
        },
      },
      required: ["label"],
    },
  },
  {
    name: "google_ads_create_shared_set",
    description: "Create a new shared negative keyword list at account level. Returns the new shared set ID.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        name: { type: "string", description: "Name for the new shared negative keyword list" },
      },
      required: ["name"],
    },
  },
  {
    name: "google_ads_link_shared_set",
    description: "Link a shared negative keyword list to one or more campaigns. Once linked, all negatives in the list will apply to those campaigns.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        shared_set_id: { type: "string", description: "The shared set ID to link" },
        campaign_ids: { type: "array", items: { type: "string" }, description: "Numeric string campaign IDs to link the shared set to" },
      },
      required: ["shared_set_id", "campaign_ids"],
    },
  },
  {
    name: "google_ads_unlink_shared_set",
    description: "Unlink a shared negative keyword list from one or more campaigns. The list's negatives will no longer apply to those campaigns.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        shared_set_id: { type: "string", description: "The shared set ID to unlink" },
        campaign_ids: { type: "array", items: { type: "string" }, description: "Numeric string campaign IDs to unlink the shared set from" },
      },
      required: ["shared_set_id", "campaign_ids"],
    },
  },
  {
    name: "google_ads_add_shared_negatives",
    description: "Add negative keywords to a shared negative keyword list. Keywords will immediately block matching queries across all campaigns the list is applied to; the result's blast_radius names those campaigns. Refused when a negative would block an ENABLED or PAUSED positive keyword in any attached campaign (override: confirm_override + reason); a one-word BROAD negative is returned as a warning.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        confirm_override: {
          type: "boolean",
          description: "Negative-keyword guard override. A negative that would block an ENABLED or PAUSED positive keyword in scope is refused with the conflicts listed; pass true with a non-empty reason to add it anyway. The override is logged.",
        },
        reason: {
          type: "string",
          description: "Why the negative is being added despite blocking a positive keyword. Required with confirm_override.",
        },
        customer_id: { type: "string" },
        shared_set_id: { type: "string", description: "The shared set ID to add keywords to" },
        keywords: {
          type: "array",
          items: {
            type: "object",
            properties: {
              text: { type: "string" },
              match_type: { type: "string", enum: ["BROAD", "PHRASE", "EXACT"] },
            },
            required: ["text", "match_type"],
          },
        },
      },
      required: ["shared_set_id", "keywords"],
    },
  },
  {
    name: "google_ads_remove_shared_negatives",
    description: "Remove negative keywords from a shared negative keyword list by their resource names. Get resource names from a GAQL query on shared_criterion.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        resource_names: {
          type: "array",
          items: { type: "string" },
          description: "Resource names of the shared criteria to remove (e.g. customers/1234/sharedCriteria/5678~9012)",
        },
      },
      required: ["resource_names"],
    },
  },
  {
    name: "google_ads_set_ad_group_location_targeting",
    description: "Add location (geo) targeting criteria at the ad group level. Required for Demand Gen campaigns — Demand Gen sets location at ad group level, not campaign level. Pass numeric geo target IDs (e.g. '2840' for USA). Existing criteria are NOT removed.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        ad_group_id: { type: "string" },
        geo_target_ids: {
          type: "array",
          items: { type: "string" },
          description: "Numeric geo target constant IDs, e.g. ['2840', '2124'] for USA + Canada.",
        },
      },
      required: ["ad_group_id", "geo_target_ids"],
    },
  },
  {
    name: "google_ads_set_campaign_location_targeting",
    description: "Add location (geo) targeting criteria to an existing campaign. Mirrors the geo_target_ids parameter available at campaign creation. Pass the numeric geo target IDs (e.g. '2840' for USA, '2124' for Canada). Existing location criteria are NOT removed — call GAQL to check first if needed.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        campaign_id: { type: "string" },
        geo_target_ids: {
          type: "array",
          items: { type: "string" },
          description: "Numeric geo target constant IDs, e.g. ['2840', '2124'] for USA + Canada.",
        },
      },
      required: ["campaign_id", "geo_target_ids"],
    },
  },
  {
    name: "google_ads_remove_campaign_locations",
    description: "Remove targeted locations (countries, regions) from a campaign. DRY-RUN BY DEFAULT: pass confirm: true to apply. Reads the campaign's live locations first and refuses, writing nothing, when an id is not a targeted location (absent or an excluded location), when the removal would leave no targeted location (the campaign would serve worldwide; add replacements first), or when the campaign is VIDEO (the API refuses its targeting changes; use the UI). Labels the campaign with today's claude-MM-DD-YY audit label.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        campaign_id: { type: "string" },
        geo_target_ids: {
          type: "array",
          items: { type: "string" },
          description: "Numeric geo target constant IDs to remove, e.g. ['2372'] for Ireland.",
        },
        confirm: {
          type: "boolean",
          description: "Must be true to actually remove. Omit or false for a dry-run preview.",
        },
      },
      required: ["campaign_id", "geo_target_ids"],
    },
  },
  {
    name: "google_ads_add_campaign_negatives",
    description: "Add negative keywords at the campaign level. Use for campaign-specific negatives that shouldn't be in a shared list. Refused when a negative would block an ENABLED or PAUSED positive keyword in the campaign (override: confirm_override + reason); a one-word BROAD negative is returned as a warning.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        confirm_override: {
          type: "boolean",
          description: "Negative-keyword guard override. A negative that would block an ENABLED or PAUSED positive keyword in scope is refused with the conflicts listed; pass true with a non-empty reason to add it anyway. The override is logged.",
        },
        reason: {
          type: "string",
          description: "Why the negative is being added despite blocking a positive keyword. Required with confirm_override.",
        },
        customer_id: { type: "string" },
        campaign_id: { type: "string" },
        keywords: {
          type: "array",
          items: {
            type: "object",
            properties: {
              text: { type: "string" },
              match_type: { type: "string", enum: ["BROAD", "PHRASE", "EXACT"] },
            },
            required: ["text", "match_type"],
          },
        },
      },
      required: ["campaign_id", "keywords"],
    },
  },
  {
    name: "google_ads_remove_campaign_negatives",
    description: "Remove campaign-level negative keywords by their resource names. Get resource names from a GAQL query on campaign_criterion.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        resource_names: {
          type: "array",
          items: { type: "string" },
          description: "Resource names of the campaign criteria to remove (e.g. customers/1234/campaignCriteria/5678~9012)",
        },
      },
      required: ["resource_names"],
    },
  },
  {
    name: "google_ads_add_adgroup_negatives",
    description: "Add negative keywords at the ad-group level. Use when only one ad group in a campaign should exclude the term — other ad groups in the same campaign can still match it. For campaign-wide exclusion use google_ads_add_campaign_negatives instead. Refused when a negative would block an ENABLED or PAUSED positive keyword in the ad group (override: confirm_override + reason); a one-word BROAD negative is returned as a warning.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        confirm_override: {
          type: "boolean",
          description: "Negative-keyword guard override. A negative that would block an ENABLED or PAUSED positive keyword in scope is refused with the conflicts listed; pass true with a non-empty reason to add it anyway. The override is logged.",
        },
        reason: {
          type: "string",
          description: "Why the negative is being added despite blocking a positive keyword. Required with confirm_override.",
        },
        customer_id: { type: "string" },
        ad_group_id: { type: "string" },
        keywords: {
          type: "array",
          items: {
            type: "object",
            properties: {
              text: { type: "string" },
              match_type: { type: "string", enum: ["BROAD", "PHRASE", "EXACT"] },
            },
            required: ["text", "match_type"],
          },
        },
      },
      required: ["ad_group_id", "keywords"],
    },
  },
  {
    name: "google_ads_remove_adgroup_negatives",
    description: "Remove ad-group-level negative keywords by their resource names. Get resource names from a GAQL query on ad_group_criterion.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        resource_names: {
          type: "array",
          items: { type: "string" },
          description: "Resource names of the ad group criteria to remove (e.g. customers/1234/adGroupCriteria/5678~9012)",
        },
      },
      required: ["resource_names"],
    },
  },
  {
    name: "google_ads_pause_keywords",
    description: "Pause active keywords by their criterion resource names. Auto-applies today's `claude-MM-DD-YY` label; pass `labels` to attach additional custom labels. Labelling is best-effort and never fails a pause that landed.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        criterion_resource_names: { type: "array", items: { type: "string" }, description: "Full resource names like customers/123/adGroupCriteria/456~789" },
        labels: {
          type: "array",
          items: { type: "string" },
          description: "Optional custom labels to apply to every paused keyword (in addition to the auto-applied `claude-MM-DD-YY` label). Labels are created if they don't exist.",
        },
      },
      required: ["criterion_resource_names"],
    },
  },
  {
    name: "google_ads_enable_keywords",
    description: "Enable paused keywords by their criterion resource names. REQUIRES USER APPROVAL. Use after reviewing in Google Ads UI. Auto-applies today's `Claude-MM-DD-YY` label; pass `labels` to attach additional custom labels so different enable operations stay distinguishable. Before enabling, reads each keyword and the negatives already in place for its ad group (account-level lists, lists attached to its campaign, campaign and ad-group negatives); any keyword one of them would block is listed in keyword_guard.conflicts, since it will not serve. Warn-only: the keywords are always enabled.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        criterion_resource_names: { type: "array", items: { type: "string" }, description: "Full resource names like customers/123/adGroupCriteria/456~789" },
        labels: {
          type: "array",
          items: { type: "string" },
          description: "Optional custom labels to apply to every enabled keyword (in addition to the auto-applied `Claude-MM-DD-YY` label). Labels are created if they don't exist.",
        },
      },
      required: ["criterion_resource_names"],
    },
  },
  {
    name: "google_ads_update_campaign_tracking",
    description: "Update campaign tracking parameters: final URL suffix, tracking URL template, and/or custom URL parameters. Use google_ads_get_campaign_tracking first to see current values.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        confirm_override: {
          type: "boolean",
          description: "Write-guard override. When the client's write_guards.json policy finds a problem (URL lint, campaign-name timeframe or RTG token), the write is refused with the findings; pass true with a non-empty reason to write anyway. The override is logged. No policy file: no guard runs (write_guards.source is \"default-off\").",
        },
        reason: {
          type: "string",
          description: "Why the write-guard findings are being overridden. Required with confirm_override.",
        },
        expected_old: {
          type: "object",
          additionalProperties: false,
          description: "The live tracking values you expect to be overwriting (empty string = none). Only the keys you pass are checked. Optional; when given and it does not match the live value, the tool refuses, returns current vs expected and makes no write.",
          properties: {
            final_url_suffix: { type: "string" },
            tracking_url_template: { type: "string" },
          },
        },
        customer_id: { type: "string" },
        campaign_id: { type: "string", description: "The numeric string campaign ID to update" },
        final_url_suffix: { type: "string", description: "New final URL suffix (appended to landing page URLs). Set to empty string to clear." },
        tracking_url_template: { type: "string", description: "New tracking URL template. Set to empty string to clear." },
        clear_lists: {
          type: "boolean",
          description: "Required to clear: pass true with url_custom_parameters: [] to remove every custom parameter. Without it an empty url_custom_parameters list is refused.",
        },
        url_custom_parameters: {
          type: "array",
          items: {
            type: "object",
            properties: {
              key: { type: "string", description: "Parameter name (without {_ } wrapper)" },
              value: { type: "string", description: "Parameter value (can include ValueTrack macros)" },
            },
            required: ["key", "value"],
          },
          description: "Custom URL parameters (replaces all existing custom params). An empty list is refused unless clear_lists is true.",
        },
      },
      required: ["campaign_id"],
    },
  },
  // ============================================
  // REPORTING TOOLS
  // ============================================
  {
    name: "google_ads_keyword_performance",
    description: "Get keyword performance report with metrics including impressions, clicks, cost, conversions, quality score components (quality score, expected CTR, ad relevance, landing page experience), and impression share metrics. Includes paused and removed keywords that had activity in the date range (status column labels them) — historical metrics are never filtered by current status. Returns an array of rows. If the result is too large for one response it is cut and returned as { rows, truncated: true, original_count, returned_count } instead: that result is PARTIAL, so counts or totals computed from it are understated. Narrow the date range or filters and re-run until truncated is absent.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        start_date: { type: "string", description: "Start date in YYYY-MM-DD format" },
        end_date: { type: "string", description: "End date in YYYY-MM-DD format" },
        keyword_text_contains: { type: "string", description: "Filter keywords containing this text" },
        campaign_ids: { type: "array", items: { type: "string" }, description: "Filter by numeric string campaign IDs" },
        ad_group_ids: { type: "array", items: { type: "string" }, description: "Filter by ad group IDs" },
      },
      required: ["start_date", "end_date"],
    },
  },
  {
    name: "google_ads_keyword_performance_by_conversion",
    description: "Get keyword performance broken down by conversion action. Shows which keywords drive which conversion types (e.g., form fills, MQLs, etc.). Includes paused and removed keywords that had activity in the date range (status column labels them) — historical metrics are never filtered by current status. Returns an array of rows. If the result is too large for one response it is cut and returned as { rows, truncated: true, original_count, returned_count } instead: that result is PARTIAL, so counts or totals computed from it are understated. Narrow the date range or filters and re-run until truncated is absent.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        start_date: { type: "string", description: "Start date in YYYY-MM-DD format" },
        end_date: { type: "string", description: "End date in YYYY-MM-DD format" },
        keyword_text_contains: { type: "string", description: "Filter keywords containing this text" },
        campaign_ids: { type: "array", items: { type: "string" }, description: "Filter by numeric string campaign IDs" },
        ad_group_ids: { type: "array", items: { type: "string" }, description: "Filter by ad group IDs" },
      },
      required: ["start_date", "end_date"],
    },
  },
  {
    name: "google_ads_search_term_report",
    description: "Get search term report showing actual search queries that triggered ads, with the keyword they matched to. Returns an array of rows. If the result is too large for one response it is cut and returned as { rows, truncated: true, original_count, returned_count } instead: that result is PARTIAL, so counts or totals computed from it are understated. Narrow the date range or filters and re-run until truncated is absent.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        start_date: { type: "string", description: "Start date in YYYY-MM-DD format" },
        end_date: { type: "string", description: "End date in YYYY-MM-DD format" },
        keyword_text_contains: { type: "string", description: "Filter by keyword text" },
        search_term_contains: { type: "string", description: "Filter search terms containing this text" },
        campaign_ids: { type: "array", items: { type: "string" }, description: "Filter by numeric string campaign IDs" },
        ad_group_ids: { type: "array", items: { type: "string" }, description: "Filter by ad group IDs" },
      },
      required: ["start_date", "end_date"],
    },
  },
  {
    name: "google_ads_search_term_report_by_conversion",
    description: "Get search term report broken down by conversion action. Shows which search queries drive which conversion types. Returns an array of rows. If the result is too large for one response it is cut and returned as { rows, truncated: true, original_count, returned_count } instead: that result is PARTIAL, so counts or totals computed from it are understated. Narrow the date range or filters and re-run until truncated is absent.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        start_date: { type: "string", description: "Start date in YYYY-MM-DD format" },
        end_date: { type: "string", description: "End date in YYYY-MM-DD format" },
        keyword_text_contains: { type: "string", description: "Filter by keyword text" },
        search_term_contains: { type: "string", description: "Filter search terms containing this text" },
        campaign_ids: { type: "array", items: { type: "string" }, description: "Filter by numeric string campaign IDs" },
        ad_group_ids: { type: "array", items: { type: "string" }, description: "Filter by ad group IDs" },
      },
      required: ["start_date", "end_date"],
    },
  },
  {
    name: "google_ads_ad_performance",
    description: "Get ad performance report with metrics, ad copy (headlines/descriptions), final URLs, and ad strength rating. Includes paused and removed ads that had activity in the date range (status column labels them) — historical metrics are never filtered by current status. Returns an array of rows. If the result is too large for one response it is cut and returned as { rows, truncated: true, original_count, returned_count } instead: that result is PARTIAL, so counts or totals computed from it are understated. Narrow the date range or filters and re-run until truncated is absent.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        start_date: { type: "string", description: "Start date in YYYY-MM-DD format" },
        end_date: { type: "string", description: "End date in YYYY-MM-DD format" },
        campaign_ids: { type: "array", items: { type: "string" }, description: "Filter by numeric string campaign IDs" },
        ad_group_ids: { type: "array", items: { type: "string" }, description: "Filter by ad group IDs" },
      },
      required: ["start_date", "end_date"],
    },
  },
  {
    name: "google_ads_ad_performance_by_conversion",
    description: "Get ad performance broken down by conversion action. Shows which ads drive which conversion types. Includes paused and removed ads that had activity in the date range (status column labels them) — historical metrics are never filtered by current status. Returns an array of rows. If the result is too large for one response it is cut and returned as { rows, truncated: true, original_count, returned_count } instead: that result is PARTIAL, so counts or totals computed from it are understated. Narrow the date range or filters and re-run until truncated is absent.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        start_date: { type: "string", description: "Start date in YYYY-MM-DD format" },
        end_date: { type: "string", description: "End date in YYYY-MM-DD format" },
        campaign_ids: { type: "array", items: { type: "string" }, description: "Filter by numeric string campaign IDs" },
        ad_group_ids: { type: "array", items: { type: "string" }, description: "Filter by ad group IDs" },
      },
      required: ["start_date", "end_date"],
    },
  },
  {
    name: "google_ads_list_conversion_actions",
    description: "List all available conversion actions (e.g., form fills, MQLs, etc.) to understand what conversion tracking is set up. Returns an array of rows. If the result is too large for one response it is cut and returned as { rows, truncated: true, original_count, returned_count } instead: that result is PARTIAL, so counts or totals computed from it are understated. Narrow the date range or filters and re-run until truncated is absent.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
      },
    },
  },
  {
    name: "google_ads_search_term_insights",
    description: "Get search term category insights for a campaign. Shows the search categories your ads appeared against (like the Insights panel in the Google Ads UI). Must query one campaign at a time. Optionally compares two date ranges to show trends.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        campaign_id: { type: "string", description: "The numeric string campaign ID to get insights for (required, one campaign at a time)" },
        start_date: { type: "string", description: "Start date in YYYY-MM-DD format" },
        end_date: { type: "string", description: "End date in YYYY-MM-DD format" },
        compare_start_date: { type: "string", description: "Comparison period start date (optional, for trend calculation)" },
        compare_end_date: { type: "string", description: "Comparison period end date (optional, for trend calculation)" },
      },
      required: ["campaign_id", "start_date", "end_date"],
    },
  },
  {
    name: "google_ads_search_term_insight_terms",
    description: "Drill into a specific search term category to see the individual search terms within it. Requires an insight_id from google_ads_search_term_insights. Returns an array of rows. If the result is too large for one response it is cut and returned as { rows, truncated: true, original_count, returned_count } instead: that result is PARTIAL, so counts or totals computed from it are understated. Narrow the date range or filters and re-run until truncated is absent.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        campaign_id: { type: "string", description: "The numeric string campaign ID" },
        insight_id: { type: "string", description: "The insight category ID from google_ads_search_term_insights results" },
        start_date: { type: "string", description: "Start date in YYYY-MM-DD format" },
        end_date: { type: "string", description: "End date in YYYY-MM-DD format" },
      },
      required: ["campaign_id", "insight_id", "start_date", "end_date"],
    },
  },
  {
    name: "google_ads_update_campaign_budget",
    description: "Update the daily budget for a campaign. Can update the existing budget amount or create a new solo budget and reassign the campaign to it (useful for breaking shared budgets). Reads the current budget first and BLOCKS a change larger than ±20% unless confirm_large_change: true AND a non-empty reason are passed; each such override is logged. Pass expected_old (current daily budget in dollars) to refuse the write if the live budget has changed.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        reason: { type: "string", description: "Why this change is intended. Required (non-empty) together with confirm_large_change: true when the change exceeds the ±20% ceiling; recorded in the override log." },
        confirm_large_change: { type: "boolean", description: "Required to be true, together with a non-empty reason, when the new daily budget differs from the current one by more than 20%. Omit to get a blocking error naming the campaign, old and new amounts and the percentage." },
        expected_old: { type: "number", description: "The current daily budget in dollars that you expect to be overwriting (compared to the cent). Optional; when given and it does not match the live value, the tool refuses, returns current vs expected and makes no write." },
        customer_id: { type: "string" },
        campaign_id: { type: "string", description: "The numeric string campaign ID to update" },
        daily_budget: { type: "number", description: "New daily budget in dollars" },
        create_new_budget: { type: "boolean", description: "If true, creates a new budget and reassigns this campaign to it (breaks shared budgets). If false, updates the existing budget amount in place (affects all campaigns sharing it)." },
      },
      required: ["campaign_id", "daily_budget"],
    },
  },
  {
    name: "google_ads_update_campaign_bidding",
    description: "Update a campaign's bidding strategy and/or target CPA / target ROAS. If `strategy` is omitted the current strategy is preserved and only the target values are updated (useful for adding a tCPA to an existing Max Conversions campaign). Dollar amounts are in dollars (converted to micros internally). target_roas is a decimal (e.g., 3.0 = 300%). BLOCKS by default if the change implies a >20% target delta from the campaign's current value, or removes an existing target / switches off a target-based strategy entirely (a 'loosening' change with no percentage to measure) — pass confirm_large_change: true AND a non-empty reason to override after reviewing the specific numbers; each such override is logged.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        reason: { type: "string", description: "Why this change is intended. Required (non-empty) together with confirm_large_change: true when the change exceeds the 20% ceiling or is a loosening change; recorded in the override log." },
        expected_old: {
          type: "object",
          additionalProperties: false,
          description: "The live bidding values you expect to be overwriting. Only the keys you pass are checked; pass null for a target to assert there is none. Optional; when given and it does not match the live value, the tool refuses, returns current vs expected and makes no write.",
          properties: {
            strategy: { type: "string" },
            target_cpa_dollars: { type: ["number", "null"] },
            target_roas: { type: ["number", "null"] },
          },
        },
        customer_id: { type: "string" },
        campaign_id: { type: "string", description: "The numeric string campaign ID to update" },
        strategy: {
          type: "string",
          enum: ["MAXIMIZE_CONVERSIONS", "MAXIMIZE_CONVERSION_VALUE", "TARGET_CPA", "TARGET_ROAS", "MANUAL_CPC", "MAXIMIZE_CLICKS"],
          description: "Optional. New bidding strategy. If omitted, keeps current strategy and only updates target values.",
        },
        target_cpa_dollars: { type: "number", description: "Target CPA in dollars. Applies to MAXIMIZE_CONVERSIONS (optional ceiling) or TARGET_CPA (required)." },
        target_roas: { type: "number", description: "Target ROAS as decimal (3.0 = 300%). Applies to MAXIMIZE_CONVERSION_VALUE or TARGET_ROAS." },
        cpc_bid_ceiling_dollars: { type: "number", description: "Maximum CPC in dollars. REQUIRED (positive) when strategy is MAXIMIZE_CLICKS on Search/Display — the API rejects a Max Clicks switch with no ceiling or a 0 ceiling. MAXIMIZE_CLICKS is refused on Demand Gen campaigns (the API allows no working shape there; change it in the UI)." },
        confirm_large_change: { type: "boolean", description: "Required to be true, together with a non-empty reason, to proceed when the change exceeds the 20% magnitude ceiling or removes an existing target/target-based strategy entirely. Omit or false to get a blocking error describing the exact delta first." },
      },
      required: ["campaign_id"],
    },
  },
  {
    name: "google_ads_update_campaign_selective_optimization",
    description: "Set a campaign's Selective Optimization conversion actions — the subset of conversion actions a Maximize Conversions / Maximize Conversion Value campaign optimizes bidding toward. FULL-ARRAY REPLACE, not additive: the conversion_action_ids list you pass entirely replaces whatever conversion actions are currently set, it does not merge with them. Pass every conversion action ID you want active, not just the ones to add.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        expected_old: { type: "array", items: { type: "string" }, description: "The conversion action IDs you expect are currently set (order-insensitive). Optional; when given and it does not match the live value, the tool refuses, returns current vs expected and makes no write." },
        customer_id: { type: "string" },
        campaign_id: { type: "string", description: "The numeric string campaign ID to update" },
        conversion_action_ids: {
          type: "array",
          items: { type: "string", description: "Numeric string conversion action ID" },
          description: "Full replacement list of conversion action IDs for selective optimization. This REPLACES the existing set entirely — it is not additive.",
        },
      },
      required: ["campaign_id", "conversion_action_ids"],
    },
  },
  {
    name: "google_ads_detach_portfolio_bid_strategy",
    description: "Detach a campaign from its portfolio (cross-campaign) bid strategy, dropping it to campaign-level Maximize Conversions with no target. This is the ONLY sanctioned way to break a portfolio bid-strategy attachment — google_ads_update_campaign_bidding and google_ads_update_campaign_budget (create_new_budget) both refuse to do this silently and point here instead. IRREVERSIBLE: re-attaching or re-applying tCPA/tROAS targets afterward is a separate manual step. Requires confirm: true.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        campaign_id: { type: "string", description: "The numeric string campaign ID to detach from its portfolio strategy." },
        confirm: {
          type: "boolean",
          description: "Must be true to apply. This is irreversible and the only way to break a portfolio bid-strategy attachment.",
        },
      },
      required: ["campaign_id", "confirm"],
    },
  },
  {
    name: "google_ads_update_ad_asset_automation",
    description: "Set asset_automation_settings (auto-generated video, image enhancements, etc.) on one or more AdGroupAds. Use this to opt Demand Gen multi-asset ads OUT of Google's auto-generation features so creative output stays under advertiser control. Likely Demand Gen UI mappings (verify in UI on first use): 'Auto-generate video' → GENERATE_VIDEOS_FROM_OTHER_ASSETS; 'Adaptive layouts' → GENERATE_DESIGN_VERSIONS_FOR_IMAGES. Animated images made from an image ad's assets → GENERATE_ANIMATED_IMAGES_FROM_OTHER_ASSETS. Reads each ad first and changes only the types you name; its other settings are sent back unchanged and listed in preserved_settings. Changes nothing if any ad's settings cannot be read or sent back in full. Auto-applies today's Claude-MM-DD-YY label.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        ad_ids: {
          type: "array",
          items: { type: "string" },
          description: "Numeric ad IDs OR full ad_group_ad resource names. Resource names are preferred when an ad ID exists in multiple ad groups.",
        },
        automation_types: {
          type: "array",
          items: {
            type: "string",
            enum: [
              "TEXT_ASSET_AUTOMATION",
              "GENERATE_VERTICAL_YOUTUBE_VIDEOS",
              "GENERATE_SHORTER_YOUTUBE_VIDEOS",
              "GENERATE_LANDING_PAGE_PREVIEW",
              "GENERATE_ENHANCED_YOUTUBE_VIDEOS",
              "GENERATE_IMAGE_ENHANCEMENT",
              "GENERATE_IMAGE_EXTRACTION",
              "GENERATE_DESIGN_VERSIONS_FOR_IMAGES",
              "FINAL_URL_EXPANSION_TEXT_ASSET_AUTOMATION",
              "GENERATE_VIDEOS_FROM_OTHER_ASSETS",
              "GENERATE_ANIMATED_IMAGES_FROM_OTHER_ASSETS",
            ],
          },
          description: "AssetAutomationType enum names to set. For Demand Gen 'auto-generate video' + 'adaptive layouts' opt-out, default candidates are GENERATE_VIDEOS_FROM_OTHER_ASSETS and GENERATE_DESIGN_VERSIONS_FOR_IMAGES. Demand Gen image ads also have GENERATE_ANIMATED_IMAGES_FROM_OTHER_ASSETS on by default.",
        },
        status: {
          type: "string",
          enum: ["OPTED_IN", "OPTED_OUT"],
          description: "Default OPTED_OUT.",
        },
        labels: {
          type: "array",
          items: { type: "string" },
          description: "Optional custom labels (added alongside auto-applied Claude-MM-DD-YY label).",
        },
      },
      required: ["ad_ids", "automation_types"],
    },
  },
  {
    name: "google_ads_get_campaign_diagnostics",
    description: "Diagnose why a campaign is not spending or serving. Returns primary_status, primary_status_reasons, serving_status, budget, bidding strategy, and last-7-days metrics in a single call. Use this as the first step when a campaign has unexpectedly low spend or impressions. Includes paused and removed campaigns that had activity in the date range (status column labels them) — historical metrics are never filtered by current status. Returns an array of rows. If the result is too large for one response it is cut and returned as { rows, truncated: true, original_count, returned_count } instead: that result is PARTIAL, so counts or totals computed from it are understated. Narrow the date range or filters and re-run until truncated is absent.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        campaign_ids: {
          type: "array",
          items: { type: "string" },
          description: "One or more numeric campaign IDs to diagnose. If omitted, returns diagnostics for all enabled campaigns.",
        },
      },
    },
  },
  {
    name: "google_ads_get_ad_strength",
    description: "Get the ad strength rating (POOR, AVERAGE, GOOD, EXCELLENT) for RSAs in a campaign or ad group, along with headline/description counts. Ad strength below GOOD suppresses delivery. Use this to identify ads that need more creative assets. Returns an array of rows. If the result is too large for one response it is cut and returned as { rows, truncated: true, original_count, returned_count } instead: that result is PARTIAL, so counts or totals computed from it are understated. Narrow the date range or filters and re-run until truncated is absent.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        campaign_ids: {
          type: "array",
          items: { type: "string" },
          description: "Filter by numeric campaign IDs.",
        },
        ad_group_ids: {
          type: "array",
          items: { type: "string" },
          description: "Filter by ad group IDs.",
        },
      },
    },
  },
  {
    name: "google_ads_gaql_query",
    description: "Execute a raw GAQL (Google Ads Query Language) query. Use this for custom reports or accessing any Google Ads API resource not covered by other tools. See https://developers.google.com/google-ads/api/docs/query/overview for GAQL syntax. Returns an array of rows. If the result is too large for one response it is cut and returned as { rows, truncated: true, original_count, returned_count } instead: that result is PARTIAL (only returned_count of original_count rows), so never treat it as complete or sum totals from it. Narrow the query (fewer fields, a tighter WHERE or date range, or a LIMIT) and re-run until truncated is absent.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        query: { type: "string", description: "The GAQL query to execute" },
      },
      required: ["query"],
    },
  },
  {
    name: "google_ads_update_asset_urls",
    description: "Update the final_urls on one or more assets (e.g. sitelinks, callouts). DRY-RUN BY DEFAULT: omit `confirm` or pass `confirm: false` to get a preview. Updating an asset's URL affects EVERY campaign/ad group/customer link that uses that asset ID -- use GAQL against customer_asset/campaign_asset/ad_group_asset to check attachments first.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        confirm_override: {
          type: "boolean",
          description: "Write-guard override. When the client's write_guards.json policy finds a problem (URL lint, campaign-name timeframe or RTG token), the write is refused with the findings; pass true with a non-empty reason to write anyway. The override is logged. No policy file: no guard runs (write_guards.source is \"default-off\").",
        },
        reason: {
          type: "string",
          description: "Why the write-guard findings are being overridden. Required with confirm_override.",
        },
        customer_id: { type: "string" },
        updates: {
          type: "array",
          description: "List of assets to update.",
          items: {
            type: "object",
            additionalProperties: false,
            properties: {
              asset_id: { type: "string", description: "Numeric asset ID" },
              final_urls: {
                type: "array",
                items: { type: "string" },
                description: "New final URLs. Must start with http:// or https://.",
              },
              expected_old: {
                type: "array",
                items: { type: "string" },
                description: "This asset's current final URLs (order-insensitive). Checked only when confirm is true. Optional; when given and it does not match the live value, the tool refuses, returns current vs expected and makes no write.",
              },
            },
            required: ["asset_id", "final_urls"],
          },
        },
        confirm: {
          type: "boolean",
          description: "Must be true to actually update. Omit or false for dry-run preview.",
        },
      },
      required: ["updates"],
    },
  },
  {
    name: "google_ads_create_sitelink",
    description: "Create a new sitelink Asset (link_text + final_urls, optional two description lines). Sitelinks are shared across campaigns/ad groups -- use google_ads_replace_sitelink_url if the goal is to fix a broken URL on an existing sitelink (sitelink final_urls are immutable; the correct pattern is create new + re-link). DRY-RUN BY DEFAULT: omit `confirm` or pass `confirm: false` to preview.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        confirm_override: {
          type: "boolean",
          description: "Write-guard override. When the client's write_guards.json policy finds a problem (URL lint, campaign-name timeframe or RTG token), the write is refused with the findings; pass true with a non-empty reason to write anyway. The override is logged. No policy file: no guard runs (write_guards.source is \"default-off\").",
        },
        reason: {
          type: "string",
          description: "Why the write-guard findings are being overridden. Required with confirm_override.",
        },
        customer_id: { type: "string" },
        link_text: { type: "string", description: "Clickable sitelink label (max 25 chars)." },
        final_urls: {
          type: "array",
          items: { type: "string" },
          description: "Destination URLs. Must start with http:// or https://.",
        },
        description1: { type: "string", description: "Optional description line 1 (max 35 chars). If set, description2 must also be set." },
        description2: { type: "string", description: "Optional description line 2 (max 35 chars). If set, description1 must also be set." },
        confirm: {
          type: "boolean",
          description: "Must be true to actually create. Omit or false for dry-run preview.",
        },
      },
      required: ["link_text", "final_urls"],
    },
  },
  {
    name: "google_ads_replace_sitelink_url",
    description: "Fix a broken/outdated sitelink URL. Google Ads treats sitelink Asset.final_urls as immutable, so this creates a new sitelink asset with the corrected URL (preserving link_text + descriptions from the old one unless overridden), re-links every campaign / ad-group / customer-level attachment to the new asset, then removes the old links. The old Asset itself is NOT deleted. DRY-RUN BY DEFAULT.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        confirm_override: {
          type: "boolean",
          description: "Write-guard override. When the client's write_guards.json policy finds a problem (URL lint, campaign-name timeframe or RTG token), the write is refused with the findings; pass true with a non-empty reason to write anyway. The override is logged. No policy file: no guard runs (write_guards.source is \"default-off\").",
        },
        reason: {
          type: "string",
          description: "Why the write-guard findings are being overridden. Required with confirm_override.",
        },
        expected_old: { type: "array", items: { type: "string" }, description: "The old sitelink asset's current final URLs (order-insensitive). Optional; when given and it does not match the live value, the tool refuses, returns current vs expected and makes no write." },
        customer_id: { type: "string" },
        old_asset_id: { type: "string", description: "Numeric ID of the existing sitelink asset to replace." },
        new_final_urls: {
          type: "array",
          items: { type: "string" },
          description: "New destination URLs for the replacement sitelink. Must start with http:// or https://.",
        },
        new_link_text: { type: "string", description: "Optional override for the sitelink click text (default: preserve from old asset). Max 25 chars." },
        new_description1: { type: "string", description: "Optional override for description line 1 (default: preserve from old asset). Max 35 chars." },
        new_description2: { type: "string", description: "Optional override for description line 2 (default: preserve from old asset). Max 35 chars." },
        confirm: {
          type: "boolean",
          description: "Must be true to actually replace. Omit or false for dry-run preview.",
        },
      },
      required: ["old_asset_id", "new_final_urls"],
    },
  },
  {
    name: "google_ads_pause_asset_links",
    description: "Pause asset links (customer_asset, campaign_asset, or ad_group_asset). Use this to stop a sitelink from serving without deleting the underlying asset. DRY-RUN BY DEFAULT: omit `confirm` or pass `confirm: false` to get a preview. Resource name form: customers/{cid}/customerAssets/{assetId}~SITELINK, customers/{cid}/campaignAssets/{campId}~{assetId}~SITELINK, or customers/{cid}/adGroupAssets/{agId}~{assetId}~SITELINK. Ad-group links created by google_ads_link_asset_to_ad_group return their adGroupAssets resource names for exactly this. An asset link cannot carry a label, so the claude-MM-DD-YY label goes on the campaign or ad group of each paused link; account-level links have no parent to label. The inverse is google_ads_enable_asset_links.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        resource_names: {
          type: "array",
          items: { type: "string" },
          description: "Full resource names of the asset links to pause.",
        },
        confirm: {
          type: "boolean",
          description: "Must be true to actually pause. Omit or false for dry-run preview.",
        },
      },
      required: ["resource_names"],
    },
  },
  {
    name: "google_ads_enable_asset_links",
    description: "Enable PAUSED asset links so their asset serves. google_ads_link_asset_to_campaign, google_ads_link_asset_to_ad_group and google_ads_link_asset_to_customer create links PAUSED; pass the resource_names they return. Accepts only exact asset-link resource names, all from one account: customers/{cid}/campaignAssets/{campaignId}~{assetId}~{FIELD_TYPE}, customers/{cid}/adGroupAssets/{adGroupId}~{assetId}~{FIELD_TYPE} or customers/{cid}/customerAssets/{assetId}~{FIELD_TYPE}; anything else is refused before any read. Reads each link first and returns a per-link result: enabled, already_enabled, not_found, removed (a REMOVED link cannot be re-enabled), parent_removed (its campaign or ad group is REMOVED) or failed. An asset link cannot carry a label, so the claude-MM-DD-YY label goes on the campaign or ad group of each link it enabled; account-level links have no parent to label and report audit_label: null. Enabling a LEAD_FORM link requires explicit_lead_form_request=true. Enabling an ad group's first ad-group sitelink switches its campaign-level sitelinks off there. DRY-RUN BY DEFAULT: omit `confirm` or pass `confirm: false` to preview. The inverse is google_ads_pause_asset_links.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        explicit_lead_form_request: {
          type: "boolean",
          description: "Lead forms are NEVER created or attached unless the user explicitly asked for a lead form in this conversation. Set true only then; the call is refused otherwise. (Policy 2026-10-07: an unrequested lead form produced 555 junk submits that were never imported.)",
        },
        customer_id: { type: "string", description: "Account the links belong to. Optional: defaults to the account in the resource names, and must match them when given." },
        resource_names: {
          type: "array",
          items: { type: "string" },
          description: "Full resource names of the PAUSED asset links to enable, as returned by the link_asset_to_* tools.",
        },
        confirm: {
          type: "boolean",
          description: "Must be true to actually enable. Omit or false for dry-run preview.",
        },
      },
      required: ["resource_names"],
    },
  },
  {
    name: "google_ads_keyword_volume",
    description: "Get historical search volume estimates for a list of keywords using the Google Ads Keyword Planner. Returns avg monthly searches, competition level, and CPC bid range for each keyword.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string", description: "The Google Ads customer ID" },
        keywords: {
          type: "array",
          items: { type: "string" },
          description: "List of keywords to get volume estimates for (max 20 per call)",
        },
        geo_target_constants: {
          type: "array",
          items: { type: "string" },
          description: "Geo target resource names, e.g. ['geoTargetConstants/2840'] for US. Defaults to US if omitted.",
        },
        language: {
          type: "string",
          description: "Language resource name, e.g. 'languageConstants/1000' for English. Defaults to English if omitted.",
        },
      },
      required: ["keywords"],
    },
  },
  {
    name: "google_ads_create_demand_gen_multi_asset_ad",
    description: "Create a Demand Gen Multi-Asset ad under a DEMAND_GEN_MULTI_ASSET_AD_GROUP (will be PAUSED until approved). Image ads only: the API's multi-asset ad has no video field, so video_asset_ids is refused (nothing created); for videos use google_ads_create_demand_gen_video_responsive_ad. Validates character limits and count caps before the API call: headlines (max 5, ≤40 chars each), descriptions (max 5, ≤90 chars). Multi-asset ads have no long headlines, so a call that passes them is refused. Needs at least one landscape (marketing_image_asset_ids, 1.91:1) or square (square_marketing_image_asset_ids, 1:1) image; portrait/logo assets are optional. call_to_action is a string enum value such as 'LEARN_MORE' or 'SHOP_NOW'. After the create the ad is read back with GAQL; if any requested asset is not on the saved ad the call fails with success=false, ad_created=true and the ad id (the PAUSED ad is left in place, not removed). Auto-labels the created ad.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        confirm_override: {
          type: "boolean",
          description: "Write-guard override. When the client's write_guards.json policy finds a problem (URL lint, campaign-name timeframe or RTG token), the write is refused with the findings; pass true with a non-empty reason to write anyway. The override is logged. No policy file: no guard runs (write_guards.source is \"default-off\").",
        },
        reason: {
          type: "string",
          description: "Why the write-guard findings are being overridden. Required with confirm_override.",
        },
        customer_id: { type: "string" },
        ad_group_id: { type: "string" },
        name: {
          type: "string",
          description: "Optional internal ad name (not user-facing) shown in the UI's Ad column — e.g. 'Gartner CIO AI - NAM Gov'. Set it to avoid the generic auto-name ('Ad 1'). NOTE: immutable after creation on DG multi-asset ads, so set it here.",
        },
        final_urls: { type: "array", items: { type: "string" } },
        business_name: { type: "string" },
        call_to_action: {
          type: "string",
          description: "CallToAction enum value, e.g. LEARN_MORE, SHOP_NOW, SIGN_UP, DOWNLOAD, BOOK_NOW, CONTACT_US, GET_QUOTE, APPLY_NOW, SUBSCRIBE, BUY_NOW, DONATE_NOW, ORDER_NOW, PLAY_NOW, SEE_MORE, START_NOW, VISIT_SITE, WATCH_NOW.",
        },
        marketing_image_asset_ids: {
          type: "array",
          items: { type: "string" },
          description: "1.91:1 landscape marketing image asset IDs. Required unless square_marketing_image_asset_ids is given. Get IDs from google_ads_create_image_asset.",
        },
        square_marketing_image_asset_ids: {
          type: "array",
          items: { type: "string" },
          description: "1:1 square marketing image asset IDs. Required unless marketing_image_asset_ids is given.",
        },
        portrait_marketing_image_asset_ids: {
          type: "array",
          items: { type: "string" },
          description: "Optional 4:5 portrait marketing image asset IDs.",
        },
        logo_image_asset_ids: {
          type: "array",
          items: { type: "string" },
          description: "Optional 1:1 logo image asset IDs. Before the create, each logo's asset name is read; a name that reads as a photo of a person (whole words man, woman, person, holding, phone or portrait, camelCase split) refuses the create, as does a logo id not found in the account. Nothing is created on a refusal.",
        },
        allow_person_photo_logos: {
          type: "boolean",
          description: "Skip the logo name check above (default false). Use only when a flagged logo really is a brand mark.",
        },
        headlines: {
          type: "array",
          description: "Max 5 headlines, each ≤40 characters. Each item is a string or { text, pinned_position? }.",
          items: {
            oneOf: [
              { type: "string" },
              {
                type: "object",
                properties: {
                  text: { type: "string" },
                  pinned_position: { type: "number" },
                },
                required: ["text"],
              },
            ],
          },
        },
        descriptions: {
          type: "array",
          description: "Max 5 descriptions, each ≤90 characters.",
          items: { type: "string" },
        },
        labels: {
          type: "array",
          items: { type: "string" },
          description: "Optional additional labels (auto-applied Claude-MM-DD-YY label is added regardless).",
        },
      },
      required: [
        "ad_group_id",
        "final_urls",
        "business_name",
        "call_to_action",
        "headlines",
        "descriptions",
      ],
    },
  },
  {
    name: "google_ads_create_demand_gen_video_responsive_ad",
    description: "Create a Demand Gen video ad (the API's DemandGenVideoResponsiveAdInfo) under a Demand Gen ad group, PAUSED. This is the Demand Gen ad type that carries YouTube videos; multi-asset ads have no video field. Required by the API: video_asset_ids (YouTube video asset ids, ≥1), logo_image_asset_ids (1:1 logo, ≥1) and business_name; plus final_urls. Headlines, long headlines, descriptions and breadcrumbs are optional in the schema, but Google refuses the ad with no text at all (TOO_FEW, seen with validate_only 2026-12-08), a headline over 40 characters or a breadcrumb over 15. The API reference states no limits for this ad type, so they are not checked locally: run with validate_only=true first and let Google check. The call-to-action button is a CallToActionAsset (call_to_action_asset_ids), not a CTA enum string. Only one companion banner is supported. Each logo's asset name is checked for a photo of a person before the create (skip with allow_person_photo_logos). After the create the ad is read back with GAQL: if any requested video, logo, banner or call-to-action asset is not on the saved ad the call fails with success=false, ad_created=true and the ad id (the PAUSED ad is left in place). Auto-labels the created ad.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        confirm_override: {
          type: "boolean",
          description: "Write-guard override. When the client's write_guards.json policy finds a problem (URL lint), the write is refused with the findings; pass true with a non-empty reason to write anyway. The override is logged.",
        },
        reason: {
          type: "string",
          description: "Why the write-guard findings are being overridden. Required with confirm_override.",
        },
        customer_id: { type: "string" },
        ad_group_id: { type: "string", description: "A Demand Gen ad group id." },
        name: {
          type: "string",
          description: "Optional internal ad name (not user-facing) shown in the UI's Ad column. Set it here: it is not editable later.",
        },
        final_urls: { type: "array", items: { type: "string" } },
        business_name: { type: "string", description: "Advertiser/brand name (required)." },
        video_asset_ids: {
          type: "array",
          items: { type: "string" },
          description: "YouTube video asset ids (required, ≥1). Find them with a GAQL query on asset where asset.type = 'YOUTUBE_VIDEO'.",
        },
        logo_image_asset_ids: {
          type: "array",
          items: { type: "string" },
          description: "1:1 logo image asset ids (required, ≥1; at least 128x128).",
        },
        companion_banner_asset_ids: {
          type: "array",
          items: { type: "string" },
          description: "Optional companion banner image asset id; the API supports only one.",
        },
        call_to_action_asset_ids: {
          type: "array",
          items: { type: "string" },
          description: "Optional CallToActionAsset asset ids for the button (asset.type = 'CALL_TO_ACTION').",
        },
        headlines: { type: "array", items: { type: "string" }, description: "Optional short headlines." },
        long_headlines: { type: "array", items: { type: "string" }, description: "Optional long headlines." },
        descriptions: { type: "array", items: { type: "string" }, description: "Optional descriptions." },
        breadcrumb1: { type: "string", description: "Optional first display-URL path segment." },
        breadcrumb2: { type: "string", description: "Optional second display-URL path segment." },
        allow_person_photo_logos: {
          type: "boolean",
          description: "Skip the logo name check (default false). Use only when a flagged logo really is a brand mark.",
        },
        validate_only: {
          type: "boolean",
          description: "true sends the create with validate_only so Google checks it and nothing is created (no labels, no read-back). Default false.",
        },
        labels: {
          type: "array",
          items: { type: "string" },
          description: "Optional additional labels (the auto Claude-MM-DD-YY label is added regardless).",
        },
      },
      required: ["customer_id", "ad_group_id", "final_urls", "business_name", "video_asset_ids", "logo_image_asset_ids"],
    },
  },
  {
    name: "google_ads_update_demand_gen_multi_asset_ad",
    description: "Edit the headlines and/or descriptions of a Demand Gen multi-asset ad IN PLACE via AdService: same ad ID, status and ad-level history kept, the same edit the Google Ads UI makes; Google re-reviews the edited ad. Only the fields you pass change; each copy list you pass replaces that field's whole list. Images are APPEND-only (add_marketing_image_asset_ids, add_square_marketing_image_asset_ids, add_portrait_marketing_image_asset_ids, add_logo_image_asset_ids): the tool reads the ad's live images and sends them back with the new assets after them, so no existing image is dropped; assets already on the ad are skipped and reported. Upload images first with google_ads_create_image_asset; Google checks each slot's aspect ratio and image counts. Business name, call to action and final URL are not edited here (final URL: google_ads_update_ad_final_urls). Building a new ad is the wrong way to change copy: the new ad gets a new ID, loses its history and Google pauses its auto-generated video siblings. If the Ad is linked into several ad groups, every link changes (see affected_ad_group_ad_links). Long headlines and pinned headlines are refused (multi-asset ads have neither). Set validate_only=true to have Google check the edit without changing anything. Provide the ad's resource name (customers/XXX/adGroupAds/YYY~ZZZ) or numeric ad ID. Auto-labels every linked ad claude-MM-DD-YY.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        expected_old: {
          type: "object",
          additionalProperties: false,
          description: "The ad's current texts (order-insensitive). Only the keys you pass are checked. Optional; when given and it does not match the live value, the tool refuses, returns current vs expected and makes no write.",
          properties: {
            headlines: { type: "array", items: { type: "string" } },
            descriptions: { type: "array", items: { type: "string" } },
          },
        },
        customer_id: { type: "string" },
        ad_resource_name: {
          type: "string",
          description: "Full resource name (e.g. customers/1234567890/adGroupAds/111111111111~222222222222) or numeric ad ID (222222222222). If numeric ID, the tool resolves it to the full name.",
        },
        headlines: {
          type: "array",
          description: "Optional: the full new headline list, max 5, each ≤40 characters. Omit to keep current value.",
          items: { type: "string" },
        },
        descriptions: {
          type: "array",
          description: "Optional: the full new description list, max 5, each ≤90 characters. Omit to keep current value.",
          items: { type: "string" },
        },
        add_marketing_image_asset_ids: {
          type: "array",
          items: { type: "string" },
          description: "Optional: image asset ids (numeric or customers/X/assets/Y) to APPEND to the ad's landscape (1.91:1) images. Live images are kept.",
        },
        add_square_marketing_image_asset_ids: {
          type: "array",
          items: { type: "string" },
          description: "Optional: image asset ids (numeric or customers/X/assets/Y) to APPEND to the ad's square (1:1) images. Live images are kept.",
        },
        add_portrait_marketing_image_asset_ids: {
          type: "array",
          items: { type: "string" },
          description: "Optional: image asset ids (numeric or customers/X/assets/Y) to APPEND to the ad's portrait (4:5) images. Live images are kept.",
        },
        add_logo_image_asset_ids: {
          type: "array",
          items: { type: "string" },
          description: "Optional: image asset ids (numeric or customers/X/assets/Y) to APPEND to the ad's logos (1:1). Live images are kept.",
        },
        labels: {
          type: "array",
          items: { type: "string" },
          description: "Optional additional labels (auto-applied Claude-MM-DD-YY label is added regardless).",
        },
        validate_only: {
          type: "boolean",
          description: "Optional: true sends the edit with validate_only so Google checks it and changes nothing (no labels applied). Default false.",
        },
      },
      required: [
        "customer_id",
        "ad_resource_name",
      ],
    },
  },
  {
    name: "google_ads_update_video_ad_videos",
    description: "Add or replace the YouTube videos on an existing video responsive ad (VIDEO campaigns, e.g. YouTube reach). The VIDEO channel is campaign-level API-locked, but AD-level video_responsive_ad.videos updates ARE allowed and edit the ad in place (same ad ID) — verified live 2026-07-18. Accepts YouTube URLs (watch/shorts/youtu.be/embed) or 11-char video IDs; finds-or-creates the YouTube video assets; preflights each new video via oEmbed (private videos are rejected by Google Ads — must be Public or Unlisted). Default mode 'append' keeps existing videos and adds new ones. Auto-labels the ad claude-MM-DD-YY.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        expected_old: { type: "array", items: { type: "string" }, description: "The video asset IDs (or asset resource names) currently on the ad (order-insensitive). Optional; when given and it does not match the live value, the tool refuses, returns current vs expected and makes no write." },
        customer_id: { type: "string" },
        ad_id: {
          type: "string",
          description: "Numeric ad ID (e.g. 815638860130) or full ads resource name (customers/XXX/ads/YYY). Must be a VIDEO_RESPONSIVE_AD.",
        },
        videos: {
          type: "array",
          items: { type: "string" },
          description: "YouTube video URLs or 11-char video IDs to add (or, with mode=replace, the complete target list).",
        },
        mode: {
          type: "string",
          enum: ["append", "replace"],
          description: "append (default): keep current videos, add new ones. replace: the ad ends up with exactly the given list.",
        },
        skip_visibility_check: {
          type: "boolean",
          description: "Skip the oEmbed public/unlisted preflight (e.g. offline testing). Default false.",
        },
      },
      required: ["customer_id", "ad_id", "videos"],
    },
  },
  {
    name: "google_ads_create_page_feed",
    description: "Create an AI Max / DSA page feed (AssetSet of type PAGE_FEED) and attach it to a campaign. Each URL becomes a PageFeedAsset tagged with the given label. Use this to constrain AI Max final-URL expansion to a specific list of landing pages. Returns the AssetSet resource name and the number of URLs added.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        confirm_override: {
          type: "boolean",
          description: "Write-guard override. When the client's write_guards.json policy finds a problem (URL lint, campaign-name timeframe or RTG token), the write is refused with the findings; pass true with a non-empty reason to write anyway. The override is logged. No policy file: no guard runs (write_guards.source is \"default-off\").",
        },
        reason: {
          type: "string",
          description: "Why the write-guard findings are being overridden. Required with confirm_override.",
        },
        customer_id: { type: "string" },
        campaign_id: { type: "string", description: "Numeric campaign ID to attach the page feed to." },
        name: { type: "string", description: "Display name for the AssetSet (shown in Business Data)." },
        urls: {
          type: "array",
          items: { type: "string" },
          description: "List of full landing page URLs to include.",
        },
        label: { type: "string", description: "Custom label applied to all feed items (default: 'page-feed')." },
      },
      required: ["campaign_id", "name", "urls"],
    },
  },
  {
    name: "google_ads_create_image_asset",
    description: "Upload an image asset for use in Demand Gen (or other image-capable) ads. Provide exactly one of file_path (absolute path to PNG/JPG/GIF on disk) or base64_data (raw base64, no data URL prefix). Validates mime type, max 5MB, min dimensions 600x314 (Demand Gen minimum). Assets cannot carry a label, so no claude-MM-DD-YY label is applied and the result says so (audit_label: null). Returns {asset_id, resource_name, audit_label, audit_label_note, name, bytes, mime_type}.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        name: { type: "string", description: "Human-readable asset name (shown in the Google Ads UI)." },
        file_path: { type: "string", description: "Absolute path to the image on disk. Mutually exclusive with base64_data." },
        base64_data: { type: "string", description: "Raw base64-encoded image data (no 'data:image/...;base64,' prefix). Mutually exclusive with file_path." },
      },
      required: ["name"],
    },
  },
  {
    name: "google_ads_create_lead_form_asset",
    description: "Create a LeadFormAsset (Google Demand Gen / Discovery / Search lead form). Validates required fields, enum membership, and Google's character limits before hitting the API. NEVER use unless the user explicitly asked for a lead form: requires explicit_lead_form_request=true. After creation, use google_ads_link_asset_to_campaign with field_type=LEAD_FORM (also requires explicit_lead_form_request=true) to attach it to a campaign. Supports standard fields (incl. FIRST_NAME/LAST_NAME), Google's predefined qualifying questions (COMPANY_SIZE, JOB_DEPARTMENT, JOB_ROLE, PURCHASE_TIMELINE, ...), custom questions (single choice, or free text when answers are omitted) and an optional webhook delivery method (create-only; the secret is never echoed). Lead form assets cannot be edited after creation, so run with validate_only=true first. Assets cannot carry a label, so no claude-MM-DD-YY label is applied and the result says so (audit_label: null). Returns {asset_id, resource_name, name, qualifying_questions, custom_questions, webhook_configured, audit_label, audit_label_note}.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        confirm_override: {
          type: "boolean",
          description: "Write-guard override. When the client's write_guards.json policy finds a problem (URL lint, campaign-name timeframe or RTG token), the write is refused with the findings; pass true with a non-empty reason to write anyway. The override is logged. No policy file: no guard runs (write_guards.source is \"default-off\").",
        },
        reason: {
          type: "string",
          description: "Why the write-guard findings are being overridden. Required with confirm_override.",
        },
        explicit_lead_form_request: {
          type: "boolean",
          description: "Lead forms are NEVER created or attached unless the user explicitly asked for a lead form in this conversation. Set true only then; the call is refused otherwise. (Policy 2026-10-07: an unrequested lead form produced 555 junk submits that were never imported.)",
        },
        customer_id: { type: "string" },
        name: { type: "string", description: "Human-readable asset name shown in the Google Ads UI." },
        business_name: { type: "string", description: "Business name shown on the form (≤25 chars)." },
        call_to_action: {
          type: "string",
          enum: ["LEARN_MORE", "GET_QUOTE", "APPLY_NOW", "SIGN_UP", "CONTACT_US", "SUBSCRIBE", "DOWNLOAD", "BOOK_NOW", "GET_OFFER", "REGISTER", "GET_INFO", "REQUEST_DEMO", "JOIN_NOW", "GET_STARTED"],
          description: "Primary CTA enum on the form (button label).",
        },
        call_to_action_description: {
          type: "string",
          description: "Secondary CTA description text (≤30 chars). Shown alongside the CTA button.",
        },
        headline: { type: "string", description: "Form headline (≤30 chars)." },
        description: { type: "string", description: "Form description / value proposition (≤200 chars)." },
        privacy_policy_url: { type: "string", description: "https:// URL to the privacy policy. Required by Google." },
        privacy_policy_text: { type: "string", description: "Optional custom privacy policy disclosure text." },
        final_urls: {
          type: "array",
          items: { type: "string" },
          description: "Required by Google. At least one https:// landing URL — e.g. the landing page for the offer. Distinct from privacy_policy_url. Without this the API returns REQUIRED_NONEMPTY_LIST on operations.create.final_urls.",
        },
        post_submit_headline: { type: "string", description: "Confirmation screen headline (≤25 chars)." },
        post_submit_description: { type: "string", description: "Confirmation screen description (≤200 chars)." },
        post_submit_call_to_action: {
          type: "string",
          enum: ["VISIT_SITE", "DOWNLOAD", "LEARN_MORE", "SHOP_NOW"],
          description: "Post-submit CTA enum.",
        },
        desired_intent: {
          type: "string",
          enum: ["LOW_INTENT", "HIGH_INTENT"],
          description: "Optional. LOW_INTENT (more leads, lower quality) vs HIGH_INTENT (review screen before submit; fewer/higher-quality leads). Defaults to Google's default if omitted.",
        },
        fields: {
          type: "array",
          items: {
            type: "string",
            enum: ["FULL_NAME", "EMAIL", "PHONE_NUMBER", "POSTAL_CODE", "STREET_ADDRESS", "CITY", "REGION", "COUNTRY", "WORK_EMAIL", "COMPANY_NAME", "WORK_PHONE", "JOB_TITLE", "FIRST_NAME", "LAST_NAME"],
          },
          description: "Standard fields collected from the user. Must include EMAIL or WORK_EMAIL.",
        },
        background_image_asset_id: {
          type: "string",
          description: "Optional. Numeric asset_id of a previously-uploaded image asset to use as the form background. Use google_ads_create_image_asset to create one first.",
        },
        qualifying_questions: {
          type: "array",
          description: "Optional. Google predefined qualifying questions, appended after `fields`. Cannot be combined with custom_questions (Google refuses the mix). Each may carry 2-12 single-choice answers; omit answers for Google's default format.",
          items: {
            type: "object",
            additionalProperties: false,
            properties: {
              type: { type: "string", enum: ["COMPANY_SIZE", "ANNUAL_SALES", "YEARS_IN_BUSINESS", "JOB_DEPARTMENT", "JOB_ROLE", "JOB_INDUSTRY", "PURCHASE_TIMELINE"] },
              answers: { type: "array", items: { type: "string" } },
            },
            required: ["type"],
          },
        },
        custom_questions: {
          type: "array",
          description: "Optional. Custom questions. Through the API, the text must match one of Google's preset custom-question texts exactly (e.g. 'What kind of vehicle do you have?'); text written from scratch is refused with INVALID_VALUE on custom_question_text, so write those in the Google Ads UI. Give 2-12 answers for single choice; omit answers for free text. Always run validate_only first.",
          items: {
            type: "object",
            additionalProperties: false,
            properties: {
              text: { type: "string" },
              answers: { type: "array", items: { type: "string" } },
            },
            required: ["text"],
          },
        },
        webhook: {
          type: "object",
          additionalProperties: false,
          description: "Optional CRM webhook delivery, set at creation only. google_secret is the key the receiver checks; it is never returned. For HubSpot, prefer enabling lead syncing in HubSpot, which writes its own URL and key.",
          properties: {
            url: { type: "string", description: "https:// webhook URL." },
            google_secret: { type: "string", description: "Webhook key shared with the receiver." },
            payload_schema_version: { type: "number", description: "Defaults to 1." },
          },
          required: ["url", "google_secret"],
        },
        validate_only: {
          type: "boolean",
          description: "If true, Google validates the create without making the asset. Use before every real create.",
        },
      },
      required: [
        "name",
        "business_name",
        "call_to_action",
        "call_to_action_description",
        "headline",
        "description",
        "privacy_policy_url",
        "final_urls",
        "post_submit_headline",
        "post_submit_description",
        "post_submit_call_to_action",
        "fields",
      ],
    },
  },
  // ============================================
  // EXPERIMENT TOOLS
  // ============================================
  {
    name: "google_ads_create_experiment",
    description: "Create a SEARCH_CUSTOM experiment (A/B test) on an existing campaign. Google automatically creates a treatment campaign as a copy of the base. Returns experiment_id and treatment_campaign_id so you can modify the treatment arm (e.g. change final URLs, add RSAs) before scheduling. Use google_ads_schedule_experiment to go live.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        base_campaign_id: {
          type: "string",
          description: "Numeric ID of the base (control) campaign.",
        },
        name: {
          type: "string",
          description: "Human-readable experiment name.",
        },
        description: {
          type: "string",
          description: "Optional description.",
        },
        suffix: {
          type: "string",
          description: "Suffix appended to the auto-created treatment campaign name. Defaults to ' [EXP]'.",
        },
        traffic_split_percent: {
          type: "number",
          description: "Percent of traffic sent to the treatment arm (1–99). Defaults to 50.",
        },
        start_date: {
          type: "string",
          description: "YYYY-MM-DD start date. Defaults to today.",
        },
        end_date: {
          type: "string",
          description: "YYYY-MM-DD end date.",
        },
      },
      required: ["base_campaign_id", "name"],
    },
  },
  {
    name: "google_ads_list_experiments",
    description: "List every experiment type in the account (custom Search, ad variations, Demand Gen and the rest), optionally filtered by base campaign ID. Each row gives type and status as enum names. REMOVED experiments are left out unless include_removed is true or status_filter is REMOVED.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        campaign_id: {
          type: "string",
          description: "Optional: filter to experiments on this base campaign.",
        },
        status_filter: {
          type: "string",
          enum: ["ALL", "SETUP", "INITIATED", "ENABLED", "HALTED", "PROMOTED", "GRADUATED", "REMOVED"],
          description: "Filter by status. Defaults to ALL, which excludes REMOVED unless include_removed is true. INITIATED is scheduled but not yet started.",
        },
        include_removed: {
          type: "boolean",
          description: "With status_filter ALL (the default), also list REMOVED experiments. Ignored when status_filter names a status.",
        },
      },
    },
  },
  {
    name: "google_ads_get_experiment",
    description: "Get full details for an experiment including its arms and treatment campaign ID.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        experiment_id: {
          type: "string",
          description: "Numeric experiment ID (from google_ads_create_experiment or google_ads_list_experiments).",
        },
      },
      required: ["experiment_id"],
    },
  },
  {
    name: "google_ads_schedule_experiment",
    description: "Start a SETUP experiment so it begins serving traffic. Moves status from SETUP → ENABLED.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        experiment_id: { type: "string" },
      },
      required: ["experiment_id"],
    },
  },
  {
    name: "google_ads_end_experiment",
    description: "Halt a running experiment. Traffic returns entirely to the base (control) campaign. Moves status to HALTED.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        experiment_id: { type: "string" },
      },
      required: ["experiment_id"],
    },
  },
  {
    name: "google_ads_promote_experiment",
    description: "Graduate the treatment arm to become the permanent campaign (replaces base). Use when the treatment wins. Moves status to PROMOTED.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        experiment_id: { type: "string" },
        validate_only: {
          type: "boolean",
          description: "Dry-run: validate without actually promoting. Defaults to false.",
        },
      },
      required: ["experiment_id"],
    },
  },
  {
    name: "google_ads_remove_experiment",
    description: "Permanently remove an experiment that is in SETUP status. Use to clean up orphaned or misconfigured experiments before recreating them. Only works on SETUP experiments (not yet scheduled/running).",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        experiment_id: {
          type: "string",
          description: "Numeric experiment ID to remove.",
        },
      },
      required: ["experiment_id"],
    },
  },
  {
    name: "google_ads_update_campaign_ad_urls",
    description: "Bulk-replace the final URL on every non-removed ad (enabled and paused) in a campaign, in place: same ad IDs, history kept, Google re-reviews each ad. Used to point an experiment treatment campaign at a new landing page. Only responsive search and Demand Gen multi-asset ads can be edited; if the campaign holds any other ad type, the apply is refused (the dry run lists them as non_editable_ad_ids). An ad shared with another campaign changes there too (other_links). Returns a dry-run preview unless execute=true.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        confirm_override: {
          type: "boolean",
          description: "Write-guard override. When the client's write_guards.json policy finds a problem (URL lint, campaign-name timeframe or RTG token), the write is refused with the findings; pass true with a non-empty reason to write anyway. The override is logged. No policy file: no guard runs (write_guards.source is \"default-off\").",
        },
        reason: {
          type: "string",
          description: "Why the write-guard findings are being overridden. Required with confirm_override.",
        },
        expected_old: { type: "string", description: "The final URL every non-removed ad in the campaign currently has; refused if any ad differs. Checked only when the change is applied. Optional; when given and it does not match the live value, the tool refuses, returns current vs expected and makes no write." },
        customer_id: { type: "string" },
        campaign_id: {
          type: "string",
          description: "Campaign whose ads will be updated.",
        },
        new_final_url: {
          type: "string",
          description: "The new final URL to set on all ads (e.g. 'https://www.example.com/form/free-trial').",
        },
        execute: {
          type: "boolean",
          description: "Set true to apply changes. Omit or false for a dry-run preview of affected ads.",
        },
      },
      required: ["campaign_id", "new_final_url"],
    },
  },
  {
    name: "google_ads_update_ad_final_urls",
    description: "Update final_urls on specific RSAs or Demand Gen multi-asset ads by ID, IN PLACE via AdService: same ad ID, status and ad-level history kept; Google re-reviews the edited ad. Leaves other ads in the ad group untouched. Also accepts Demand Gen multi-asset ads. Refuses other types (video final_urls are API-immutable). If an ad is also linked in other ad groups, those links change too -- see other_links in the dry run. Dry-run by default — pass confirm=true to apply.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        confirm_override: {
          type: "boolean",
          description: "Write-guard override. When the client's write_guards.json policy finds a problem (URL lint, campaign-name timeframe or RTG token), the write is refused with the findings; pass true with a non-empty reason to write anyway. The override is logged. No policy file: no guard runs (write_guards.source is \"default-off\").",
        },
        reason: {
          type: "string",
          description: "Why the write-guard findings are being overridden. Required with confirm_override.",
        },
        expected_old: { type: "string", description: "The final URL every listed ad currently has; refused if any differs. Checked only when confirm is true. Optional; when given and it does not match the live value, the tool refuses, returns current vs expected and makes no write." },
        customer_id: { type: "string" },
        ad_group_id: {
          type: "string",
          description: "Numeric ad group ID. Required: each ad belongs to exactly one ad group, and the AdService resource name is ad_group_ad/{ad_group_id}~{ad_id}.",
        },
        ad_ids: {
          type: "array",
          items: { type: "string" },
          description: "Numeric ad IDs to update. All ads must live in the specified ad_group_id.",
        },
        new_final_url: {
          type: "string",
          description: "New final URL (must start with http:// or https://). Replaces existing final_urls with [new_final_url].",
        },
        confirm: {
          type: "boolean",
          description: "Must be true to apply. Omit or false for dry-run preview.",
        },
      },
      required: ["ad_group_id", "ad_ids", "new_final_url"],
    },
  },
  {
    name: "google_ads_update_responsive_search_ad_text",
    description: "Update an RSA's headline/description text IN PLACE via AdService — same ad ID, no new ad created, no pause/clone. Use this instead of google_ads_create_responsive_search_ad + google_ads_pause_items for a text-only edit. WARNING: an Ad resource can be linked into more than one ad group (e.g. a base campaign and an experiment-page campaign sharing unedited ads); this tool edits the shared Ad resource, so one call changes EVERY linked ad_group_ad — check `affected_ad_group_ad_links` / `shared_across_multiple_ad_groups` in the dry-run before confirming. Pass only headlines and/or descriptions you want changed; omitted fields are left untouched. DRY-RUN BY DEFAULT: omit `confirm` or pass `confirm: false` to preview old→new text and the affected links.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        expected_old: {
          type: "object",
          additionalProperties: false,
          description: "The ad's current headline and/or description texts (order-insensitive). Only the keys you pass are checked; checked only when confirm is true. Optional; when given and it does not match the live value, the tool refuses, returns current vs expected and makes no write.",
          properties: {
            headlines: { type: "array", items: { type: "string" } },
            descriptions: { type: "array", items: { type: "string" } },
          },
        },
        customer_id: { type: "string" },
        ad_id: { type: "string", description: "Numeric ad ID of the RESPONSIVE_SEARCH_AD to edit." },
        headlines: {
          type: "array",
          description: "Optional: the FULL replacement headline list (3-15 items, ≤30 chars each). Omit to leave headlines untouched.",
          items: {
            oneOf: [
              { type: "string" },
              {
                type: "object",
                properties: {
                  text: { type: "string" },
                  pinned_position: { type: "number", description: "Pin to position 1, 2, or 3" },
                },
                required: ["text"],
              },
            ],
          },
        },
        descriptions: {
          type: "array",
          description: "Optional: the FULL replacement description list (2-4 items, ≤90 chars each). Omit to leave descriptions untouched.",
          items: {
            oneOf: [
              { type: "string" },
              {
                type: "object",
                properties: {
                  text: { type: "string" },
                  pinned_position: { type: "number", description: "Pin to position 1 or 2" },
                },
                required: ["text"],
              },
            ],
          },
        },
        confirm: {
          type: "boolean",
          description: "Must be true to apply. Omit or false for dry-run preview.",
        },
      },
      required: ["ad_id"],
    },
  },
  {
    name: "google_ads_rename_ad_group",
    description: "Rename an ad group. DRY-RUN BY DEFAULT: omit `confirm` or pass `confirm: false` to preview the change.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        expected_old: { type: "string", description: "The ad group's current name. Optional; when given and it does not match the live value, the tool refuses, returns current vs expected and makes no write." },
        customer_id: { type: "string" },
        ad_group_id: { type: "string", description: "Numeric ID of the ad group to rename." },
        new_name: { type: "string", description: "New ad group name." },
        confirm: {
          type: "boolean",
          description: "Must be true to apply the rename. Omit or false for dry-run preview.",
        },
      },
      required: ["ad_group_id", "new_name"],
    },
  },
  {
    name: "google_ads_rename_campaign",
    description: "Rename a campaign. DRY-RUN BY DEFAULT: omit `confirm` or pass `confirm: false` to preview the change. Note: renaming a campaign does NOT update its url_custom_parameters (utmcampaign value carries the literal old name). Pair with google_ads_update_campaign_tracking to sync.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        confirm_override: {
          type: "boolean",
          description: "Write-guard override. When the client's write_guards.json policy finds a problem (URL lint, campaign-name timeframe or RTG token), the write is refused with the findings; pass true with a non-empty reason to write anyway. The override is logged. No policy file: no guard runs (write_guards.source is \"default-off\").",
        },
        reason: {
          type: "string",
          description: "Why the write-guard findings are being overridden. Required with confirm_override.",
        },
        expected_old: { type: "string", description: "The campaign's current name. Optional; when given and it does not match the live value, the tool refuses, returns current vs expected and makes no write." },
        customer_id: { type: "string" },
        campaign_id: { type: "string", description: "Numeric ID of the campaign to rename." },
        new_name: { type: "string", description: "New campaign name." },
        confirm: {
          type: "boolean",
          description: "Must be true to apply the rename. Omit or false for dry-run preview.",
        },
      },
      required: ["campaign_id", "new_name"],
    },
  },
  {
    name: "google_ads_link_asset_to_campaign",
    description: "Link an existing asset to one or more campaigns by field type. Supports SITELINK, CALLOUT, STRUCTURED_SNIPPET, and LEAD_FORM. Create the asset first (e.g. with google_ads_create_sitelink or google_ads_create_lead_form_asset), then use this to attach it to campaigns. Links are created PAUSED and do not serve until google_ads_enable_asset_links enables the returned resource_names. Reads each campaign first and reports its name; a campaign id that is not found (or is REMOVED) is refused on confirm. Campaigns that already have the asset linked, ENABLED or PAUSED, are skipped and reported with the link's status (existing_link_status), so re-running a staged link does not fail as a duplicate; enable a PAUSED one with google_ads_enable_asset_links. An asset link cannot carry a label, so each campaign it linked is labeled claude-MM-DD-YY. DRY-RUN BY DEFAULT: omit `confirm` or pass `confirm: false` to preview.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        explicit_lead_form_request: {
          type: "boolean",
          description: "Lead forms are NEVER created or attached unless the user explicitly asked for a lead form in this conversation. Set true only then; the call is refused otherwise. (Policy 2026-10-07: an unrequested lead form produced 555 junk submits that were never imported.)",
        },
        customer_id: { type: "string" },
        asset_id: { type: "string", description: "Numeric ID of the existing asset to link." },
        campaign_ids: {
          type: "array",
          items: { type: "string" },
          description: "IDs of campaigns to link the asset to.",
        },
        field_type: {
          type: "string",
          enum: ["SITELINK", "CALLOUT", "STRUCTURED_SNIPPET", "LEAD_FORM"],
          description: "Asset field type — determines how the asset appears in ads.",
        },
        confirm: {
          type: "boolean",
          description: "Must be true to apply. Omit or false for dry-run preview.",
        },
      },
      required: ["asset_id", "campaign_ids", "field_type"],
    },
  },
  {
    name: "google_ads_link_asset_to_ad_group",
    description: "Link an existing asset to one or more ad groups by field type (ad-group level). Supports SITELINK, CALLOUT, STRUCTURED_SNIPPET, and LEAD_FORM (LEAD_FORM requires explicit_lead_form_request=true). Links are created PAUSED and do not serve until google_ads_enable_asset_links enables the returned resource_names. Reads each ad group first and reports its name, campaign, current enabled link count of that field type and the count once the new link is enabled. WARNS when a SITELINK link would leave an ad group with fewer than 4 enabled ad-group sitelinks once enabled: once an ad group has any enabled ad-group sitelink, its campaign-level sitelinks stop serving there, so enabling the first one can cut it to 1. The tool does not copy the campaign set; link those yourself if needed. Ad groups that already have the asset linked, ENABLED or PAUSED, are skipped and reported with the link's status (existing_link_status); enable a PAUSED one with google_ads_enable_asset_links. An asset link cannot carry a label, so each ad group it linked is labeled claude-MM-DD-YY (or the audit_label given). To pause a link after enabling it, pass the returned resource_names to google_ads_pause_asset_links. DRY-RUN BY DEFAULT: omit `confirm` or pass `confirm: false` to preview.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        explicit_lead_form_request: {
          type: "boolean",
          description: "Lead forms are NEVER created or attached unless the user explicitly asked for a lead form in this conversation. Set true only then; the call is refused otherwise. (Policy 2026-10-07: an unrequested lead form produced 555 junk submits that were never imported.)",
        },
        customer_id: { type: "string" },
        asset_id: { type: "string", description: "Numeric ID of the existing asset to link." },
        ad_group_ids: {
          type: "array",
          items: { type: "string" },
          description: "Numeric IDs of the ad groups to link the asset to.",
        },
        field_type: {
          type: "string",
          enum: ["SITELINK", "CALLOUT", "STRUCTURED_SNIPPET", "LEAD_FORM"],
          description: "Asset field type — determines how the asset appears in ads.",
        },
        audit_label: {
          type: "string",
          description: "Optional label in claude-MM-DD-YY[-desc] form to put on each ad group linked. Defaults to today's claude-MM-DD-YY (America/Los_Angeles date).",
        },
        confirm: {
          type: "boolean",
          description: "Must be true to apply. Omit or false for dry-run preview.",
        },
      },
      required: ["asset_id", "ad_group_ids", "field_type"],
    },
  },
  {
    name: "google_ads_create_callout",
    description: "Create a new CALLOUT Asset (short promotional snippet, max 25 chars, e.g. \"Free Shipping\"). Callouts are shared and must be linked separately -- use google_ads_link_asset_to_campaign (campaign-level) or google_ads_link_asset_to_customer (account-level) after creation. DRY-RUN BY DEFAULT: omit `confirm` or pass `confirm: false` to preview.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        callout_text: { type: "string", description: "Callout text (max 25 chars)." },
        confirm: {
          type: "boolean",
          description: "Must be true to actually create. Omit or false for dry-run preview.",
        },
      },
      required: ["callout_text"],
    },
  },
  {
    name: "google_ads_create_structured_snippet",
    description: "Create a new STRUCTURED_SNIPPET Asset (a header + 3-10 short values, e.g. header \"Types\" with values [\"DLP\", \"DSPM\"]). The header must be one of Google's fixed structured-snippet headers (Amenities, Brands, Courses, Degree programs, Destinations, Featured hotels, Insurance coverage, Models, Neighborhoods, Service catalog, Shows, Styles, Types) -- Google rejects any other header. Each value is max 25 chars. Structured snippets are shared and must be linked separately -- use google_ads_link_asset_to_campaign (campaign-level) or google_ads_link_asset_to_customer (account-level) after creation. DRY-RUN BY DEFAULT: omit `confirm` or pass `confirm: false` to preview.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        header: {
          type: "string",
          enum: ["Amenities", "Brands", "Courses", "Degree programs", "Destinations", "Featured hotels", "Insurance coverage", "Models", "Neighborhoods", "Service catalog", "Shows", "Styles", "Types"],
          description: "One of Google's fixed structured-snippet headers.",
        },
        values: {
          type: "array",
          items: { type: "string" },
          description: "3-10 short values (max 25 chars each).",
        },
        confirm: {
          type: "boolean",
          description: "Must be true to actually create. Omit or false for dry-run preview.",
        },
      },
      required: ["header", "values"],
    },
  },
  {
    name: "google_ads_link_asset_to_customer",
    description: "Link an existing asset to the customer account itself (account-level, applies across every campaign unless overridden at a lower level). Supports SITELINK, CALLOUT, and STRUCTURED_SNIPPET. Create the asset first (e.g. with google_ads_create_sitelink, google_ads_create_callout, or google_ads_create_structured_snippet), then use this to attach it at the account level. Links are created PAUSED and do not serve until google_ads_enable_asset_links enables the returned resource_names. To remove an account-level link, use google_ads_pause_asset_links against the resulting customer_asset resource name. An account-level link has no campaign or ad group to label, so the result reports audit_label: null. DRY-RUN BY DEFAULT: omit `confirm` or pass `confirm: false` to preview.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        asset_id: { type: "string", description: "Numeric ID of the existing asset to link." },
        field_type: {
          type: "string",
          enum: ["SITELINK", "CALLOUT", "STRUCTURED_SNIPPET"],
          description: "Asset field type — determines how the asset appears in ads.",
        },
        confirm: {
          type: "boolean",
          description: "Must be true to apply. Omit or false for dry-run preview.",
        },
      },
      required: ["asset_id", "field_type"],
    },
  },
  {
    name: "google_ads_attach_user_list_audience",
    description: "Attach a Customer Match / user-list audience to one or more ad groups. Defaults to OBSERVATION mode (reporting-only, does not restrict delivery) — pass mode='TARGETING' to restrict delivery to list members. Use for measuring on-list reach/CPM/conversions of existing campaigns without changing targeting. Get user_list_id from a GAQL query on user_list. DRY-RUN BY DEFAULT: omit `confirm` or pass `confirm: false` to preview.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        confirm_override: {
          type: "boolean",
          description: "Write-guard override. When the client's write_guards.json policy finds a problem (URL lint, campaign-name timeframe or RTG token), the write is refused with the findings; pass true with a non-empty reason to write anyway. The override is logged. No policy file: no guard runs (write_guards.source is \"default-off\").",
        },
        reason: {
          type: "string",
          description: "Why the write-guard findings are being overridden. Required with confirm_override.",
        },
        customer_id: { type: "string" },
        ad_group_ids: {
          type: "array",
          items: { type: "string" },
          description: "Numeric IDs of ad groups to attach the user list to.",
        },
        user_list_id: { type: "string", description: "Numeric ID of the user_list (Customer Match list, similar audience, etc)." },
        mode: {
          type: "string",
          enum: ["OBSERVATION", "TARGETING"],
          description: "OBSERVATION (default) reports on list members without restricting delivery. TARGETING restricts the ad group to list members only.",
        },
        confirm: {
          type: "boolean",
          description: "Must be true to apply. Omit or false for dry-run preview.",
        },
      },
      required: ["ad_group_ids", "user_list_id"],
    },
  },
  {
    name: "google_ads_create_and_attach_audience_bundle",
    description: "Create an Audience resource that bundles one or more user_lists (Customer Match lists, lookalikes, etc.) and attach it to ad groups. OR pass `existing_audience_id` to skip creation and attach an existing Audience to additional ad groups (useful for replicating one bundle across many campaigns/theaters). Required for Demand Gen ad groups whose use_audience_grouped flag is set (where direct user_list criterion attachment is rejected with CANNOT_ADD_AUDIENCE_SEGMENT_CRITERION_WHEN_AUDIENCE_GROUPED_IS_SET). Also handles Lookalike audiences which can never be attached as direct user_list criteria. Note: each ad group can only have one Audience criterion (ONE_AUDIENCE_ALLOWED_PER_AD_GROUP) — the call will fail for ad groups that already have one. DELIVERY: this tool does not set Observation. On Demand Gen with optimized targeting off, the ad group serves only to the attached audience (Google can still reach beyond a Lookalike segment's similarity threshold unless the ad group is opted out). With optimized targeting on, Google documents the audience as a signal and may show ads to users beyond it. Check ad_group.optimized_targeting_enabled before attaching. Results surface in ad_group_audience_view reports. DRY-RUN BY DEFAULT: omit `confirm` or pass `confirm: false` to preview.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        confirm_override: {
          type: "boolean",
          description: "Write-guard override. When the client's write_guards.json policy finds a problem (URL lint, campaign-name timeframe or RTG token), the write is refused with the findings; pass true with a non-empty reason to write anyway. The override is logged. No policy file: no guard runs (write_guards.source is \"default-off\").",
        },
        reason: {
          type: "string",
          description: "Why the write-guard findings are being overridden. Required with confirm_override.",
        },
        customer_id: { type: "string" },
        name: { type: "string", description: "Name for the new Audience resource (required when creating; ignored when existing_audience_id is set)." },
        description: { type: "string", description: "Optional human-readable description of the audience." },
        user_list_ids: {
          type: "array",
          items: { type: "string" },
          description: "Numeric IDs of user_lists to bundle into the audience. Required when creating; ignored when existing_audience_id is set.",
        },
        existing_audience_id: {
          type: "string",
          description: "Optional: numeric ID of an existing Audience resource to attach instead of creating a new one. When set, name and user_list_ids are ignored.",
        },
        ad_group_ids: {
          type: "array",
          items: { type: "string" },
          description: "Numeric IDs of ad groups to attach the bundled audience to.",
        },
        confirm: {
          type: "boolean",
          description: "Must be true to apply. Omit or false for dry-run preview.",
        },
      },
      required: ["ad_group_ids"],
    },
  },
  {
    name: "google_ads_update_campaign_ad_rotation",
    description: "Set a campaign's ad rotation (ad_serving_optimization_status) — the setting behind the UI's Settings > Ad rotation. Affects EVERY ad group in the campaign, not just one. ROTATE (\"Rotate evenly\") self-reverts to OPTIMIZE (\"Optimize: Prefer best performing ads\") after ~90 days — Google-managed, no follow-up needed. ROTATE_INDEFINITELY does NOT auto-revert and needs a manual revert or reminder. No default mode is applied — you must pass one explicitly, so ROTATE_INDEFINITELY can never be set by omission. DRY-RUN BY DEFAULT: omit `confirm` or pass `confirm: false` to preview.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        expected_old: { type: "string", enum: ["OPTIMIZE", "CONVERSION_OPTIMIZE", "ROTATE", "ROTATE_INDEFINITELY"], description: "The campaign's current ad rotation mode. Optional; when given and it does not match the live value, the tool refuses, returns current vs expected and makes no write." },
        customer_id: { type: "string" },
        campaign_id: { type: "string", description: "Numeric ID of the campaign to update." },
        mode: {
          type: "string",
          enum: ["OPTIMIZE", "CONVERSION_OPTIMIZE", "ROTATE", "ROTATE_INDEFINITELY"],
          description: "OPTIMIZE = prefer best-performing ads (Google default). CONVERSION_OPTIMIZE = prefer ads likely to convert (requires conversion tracking). ROTATE = rotate evenly, auto-reverts to OPTIMIZE after ~90 days. ROTATE_INDEFINITELY = rotate evenly forever, no auto-revert.",
        },
        confirm: {
          type: "boolean",
          description: "Must be true to apply. Omit or false for dry-run preview.",
        },
      },
      required: ["campaign_id", "mode"],
    },
  },
  {
    name: "google_ads_update_campaign_geo_target_type",
    description: "Set one or more campaigns' positive geo target type (geo_target_type_setting.positive_geo_target_type) — the setting behind the UI's Locations > Location options > \"Presence\" vs \"Presence or interest\". PRESENCE targets people physically in or regularly in the location; PRESENCE_OR_INTEREST also serves people searching about the location from elsewhere. Only these two modes are accepted here. Applies the same mode to every campaign_id passed in the same call. If `label` is passed, it is applied to every one of those campaigns as part of the same call. DRY-RUN BY DEFAULT: omit `confirm` or pass `confirm: false` to preview.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        expected_old: { type: "string", enum: ["PRESENCE", "PRESENCE_OR_INTEREST"], description: "The positive geo target type every listed campaign currently has; refused if any differs. Optional; when given and it does not match the live value, the tool refuses, returns current vs expected and makes no write." },
        customer_id: { type: "string" },
        campaign_ids: {
          type: "array",
          items: { type: "string", description: "Numeric ID of a campaign to update." },
          description: "Campaign IDs to apply the same positive geo target type to.",
        },
        mode: {
          type: "string",
          enum: ["PRESENCE", "PRESENCE_OR_INTEREST"],
          description: "PRESENCE = only people physically in / regularly in the targeted locations. PRESENCE_OR_INTEREST = also people who searched about the targeted locations from elsewhere.",
        },
        label: {
          type: "string",
          description: "Optional label name to apply to every campaign in campaign_ids as part of this call. Created if it doesn't already exist.",
        },
        confirm: {
          type: "boolean",
          description: "Must be true to apply. Omit or false for dry-run preview.",
        },
      },
      required: ["campaign_ids", "mode"],
    },
  },
  {
    name: "google_ads_update_campaign_end_date",
    description: "Set the last serving day on one or more existing campaigns (Campaign.end_date_time = end_date 23:59:59 in the account's time zone). The campaign stops serving after that moment and its status stays ENABLED (serving status reads ENDED), so a report filtered on status alone still shows it. To extend or restart a campaign, call again with a later end_date. Clearing an end date (run indefinitely) is not supported here. Refuses an unknown campaign id with no write. Refuses VIDEO campaigns, in the dry run too: Google blocks campaign-level API changes on them, so set their end date in the Google Ads UI. Applies the auto claude-MM-DD-YY label plus any `label`, then reads back each campaign's end date. DRY-RUN BY DEFAULT: omit `confirm` or pass `confirm: false` to preview each campaign's name and current -> new end date; nothing is written.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        confirm_override: {
          type: "boolean",
          description: "Write-guard override. When the client's write_guards.json policy finds a problem (URL lint, campaign-name timeframe or RTG token), the write is refused with the findings; pass true with a non-empty reason to write anyway. The override is logged. No policy file: no guard runs (write_guards.source is \"default-off\").",
        },
        reason: {
          type: "string",
          description: "Why the write-guard findings are being overridden. Required with confirm_override.",
        },
        expected_old: { type: "string", description: "The end date every listed campaign currently has, YYYY-MM-DD, or NONE for no end date; refused if any differs. Optional; when given and it does not match the live value, the tool refuses, returns current vs expected and makes no write." },
        customer_id: { type: "string" },
        campaign_ids: {
          type: "array",
          items: { type: "string", description: "Numeric ID of a campaign to update." },
          description: "Campaign IDs to give the same end date.",
        },
        end_date: { type: "string", description: "Last serving day, YYYY-MM-DD, in the account's time zone. The campaign serves through 23:59:59 that day." },
        label: {
          type: "string",
          description: "Optional label name to apply to every campaign in campaign_ids as part of this call. Created if it doesn't already exist.",
        },
        confirm: {
          type: "boolean",
          description: "Must be true to apply. Omit or false for dry-run preview.",
        },
      },
      required: ["campaign_ids", "end_date"],
    },
  },
  {
    name: "google_ads_update_campaign_network_settings",
    description: "Turn search partners (network_settings.target_search_network) and/or the Display Network (network_settings.target_content_network) on or off for one or more SEARCH campaigns. Only the settings you pass are changed; Google Search targeting is never touched. Refuses non-SEARCH campaigns. Applies today's claude-MM-DD-YY label to every campaign automatically; `label` adds one more. DRY-RUN BY DEFAULT: omit `confirm` or pass `confirm: false` to preview.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        campaign_ids: {
          type: "array",
          items: { type: "string", description: "Numeric ID of a SEARCH campaign to update." },
          description: "SEARCH campaign IDs to apply the same settings to.",
        },
        search_partners: { type: "boolean", description: "true/false for target_search_network (search partners). Omit to leave unchanged." },
        display_network: { type: "boolean", description: "true/false for target_content_network (Display Network). Omit to leave unchanged." },
        expected_old: {
          type: "object",
          additionalProperties: false,
          properties: {
            search_partners: { type: "boolean" },
            display_network: { type: "boolean" },
          },
          description: "Values every listed campaign currently has; refused if any differs. Optional; on mismatch the tool returns current vs expected and makes no write.",
        },
        label: { type: "string", description: "Optional extra label applied to every campaign, beyond the automatic claude-MM-DD-YY label. Created if missing." },
        confirm: { type: "boolean", description: "Must be true to apply. Omit or false for dry-run preview." },
      },
      required: ["campaign_ids"],
    },
  },
  {
    name: "google_ads_update_campaign_audience_mode",
    description: "Switch one or more campaigns' audiences between OBSERVATION (report and bid only; delivery not restricted) and TARGETING (deliver only to attached audiences). Changes only the AUDIENCE entry of campaign.targeting_setting; every other target restriction is kept. A campaign with no AUDIENCE entry reads as NOT_SET, which Google treats as TARGETING. Google refuses this on a campaign whose ad groups carry their own targeting setting. Applies today's claude-MM-DD-YY label to each changed campaign and reads the result back. DRY-RUN BY DEFAULT: omit `confirm` or pass `confirm: false` to see each campaign's current and new mode.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        campaign_ids: { type: "array", items: { type: "string", description: "Numeric campaign ID." }, description: "Campaigns to set to the same mode." },
        mode: { type: "string", enum: ["OBSERVATION", "TARGETING"], description: "OBSERVATION = bid_only true; TARGETING = bid_only false." },
        expected_old: { type: "string", enum: ["OBSERVATION", "TARGETING", "NOT_SET"], description: "Mode every listed campaign currently has; refused if any differs, with no write. NOT_SET = no AUDIENCE entry. Optional." },
        confirm: { type: "boolean", description: "Must be true to apply. Omit or false for dry-run preview." },
      },
      required: ["campaign_ids", "mode"],
    },
  },
  {
    name: "google_ads_attach_campaign_user_list",
    description: "Attach a user list to one or more campaigns at campaign level, or exclude it with `negative: true`. A positive attach is refused on a campaign whose audience mode is TARGETING or NOT_SET, because it would restrict delivery to the list: set OBSERVATION first with google_ads_update_campaign_audience_mode, or pass `accept_restricted_delivery: true`. Campaigns that already have the list the same way are skipped; one that has it the other way round is refused. Google does not accept campaign-level audiences on Demand Gen: use google_ads_attach_user_list_audience or google_ads_create_and_attach_audience_bundle there. Applies today's claude-MM-DD-YY label to each changed campaign and reads the result back. DRY-RUN BY DEFAULT: omit `confirm` or pass `confirm: false` to preview.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        confirm_override: {
          type: "boolean",
          description: "Write-guard override. When the client's write_guards.json policy finds a problem (URL lint, campaign-name timeframe or RTG token), the write is refused with the findings; pass true with a non-empty reason to write anyway. The override is logged. No policy file: no guard runs (write_guards.source is \"default-off\").",
        },
        reason: {
          type: "string",
          description: "Why the write-guard findings are being overridden. Required with confirm_override.",
        },
        customer_id: { type: "string" },
        campaign_ids: { type: "array", items: { type: "string", description: "Numeric campaign ID." }, description: "Campaigns to attach the list to or exclude it from." },
        user_list_id: { type: "string", description: "Numeric ID of the user_list. Get it from a GAQL query on user_list." },
        negative: { type: "boolean", description: "true = exclude the list's members from the campaigns. Default false = attach." },
        accept_restricted_delivery: { type: "boolean", description: "Allow a positive attach on a campaign not in OBSERVATION, which limits its delivery to the attached audiences." },
        confirm: { type: "boolean", description: "Must be true to apply. Omit or false for dry-run preview." },
      },
      required: ["campaign_ids", "user_list_id"],
    },
  },
  {
    name: "google_ads_update_recommendation_subscriptions",
    description: "Turn Recommendations > Auto-apply on (status ENABLED) or off (status PAUSED) for one or more recommendation types on the account, e.g. RESPONSIVE_SEARCH_AD (\"Responsive search ad\") and RESPONSIVE_SEARCH_AD_IMPROVE_AD_STRENGTH (\"Improve responsive search ad strength\"). Reads current subscriptions first: pausing a type with no subscription is a no-op, enabling one creates it. Account-level settings carry no label. DRY-RUN BY DEFAULT: omit `confirm` or pass `confirm: false` to see the plan. Read current state with google_ads_gaql_query on recommendation_subscription.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        recommendation_types: { type: "array", items: { type: "string", description: "RecommendationType enum name, e.g. RESPONSIVE_SEARCH_AD." }, description: "Recommendation types to change." },
        status: { type: "string", enum: ["ENABLED", "PAUSED"], description: "PAUSED = untick auto-apply; ENABLED = tick it." },
        expected_old: { type: "string", enum: ["ENABLED", "PAUSED"], description: "Status every listed existing subscription currently has; refused on mismatch with no write. Optional." },
        confirm: { type: "boolean", description: "Must be true to apply. Omit or false for dry-run preview." },
      },
      required: ["recommendation_types", "status"],
    },
  },
  {
    name: "google_ads_set_campaign_languages",
    description: "Set the exact language targeting on one or more campaigns (Settings > Languages). REPLACES the set: languages not listed are removed, and missing ones are added (added first, so a campaign never passes through 'all languages'). No language criteria means all languages. Accepts codes en, de, fr, es, it, ja, nl, ko, pt, sv, zh_CN, ar, hi, id, pl, tr, or a numeric languageConstant id. Applies today's claude-MM-DD-YY label to changed campaigns. DRY-RUN BY DEFAULT: the preview lists every language each campaign gains and loses. validate_only: true sends it to Google to check without changing anything.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        campaign_ids: { type: "array", items: { type: "string", description: "Numeric campaign ID." }, description: "Campaigns to set." },
        languages: { type: "array", items: { type: "string", description: "Language code (e.g. en) or numeric languageConstant id." }, description: "The complete language set each campaign should end with." },
        expected_old: { type: "array", items: { type: "string" }, description: "The language set every listed campaign has now (codes or ids); refused with no write if any differs. Optional; can't express 'all languages', so omit it for campaigns with no language criteria." },
        validate_only: { type: "boolean", description: "true = Google validates the mutate; nothing changes." },
        confirm: { type: "boolean", description: "Must be true to apply. Omit or false for dry-run preview." },
      },
      required: ["campaign_ids", "languages"],
    },
  },
  {
    name: "google_ads_add_youtube_channel_exclusions",
    description: "Exclude YouTube channels, at account level (Content > Exclusions; default, applies to every campaign) or on named campaigns. Takes channel ids (UC + 22 chars); the 90_-prefixed id from group_placement_view is accepted. Channels already excluded at that level are skipped. Campaign level applies today's claude-MM-DD-YY label to changed campaigns; account-level exclusions have no label surface. DRY-RUN BY DEFAULT. validate_only: true sends it to Google to check without changing anything.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        level: { type: "string", enum: ["account", "campaign"], description: "account (default) or campaign." },
        channel_ids: { type: "array", items: { type: "string", description: "YouTube channel id, e.g. UC4JCksJF76g_MdzPVBJoC3Q." }, description: "Channels to exclude." },
        campaign_ids: { type: "array", items: { type: "string" }, description: "Required when level is campaign." },
        validate_only: { type: "boolean", description: "true = Google validates the mutate; nothing changes." },
        confirm: { type: "boolean", description: "Must be true to apply. Omit or false for dry-run preview." },
      },
      required: ["channel_ids"],
    },
  },
  {
    name: "google_ads_add_ad_group_targeting",
    description: "Add positive topic and/or custom-segment targeting to ad groups (e.g. topic 77 = Computers & Electronics > Enterprise Technology). Criteria already on the ad group are skipped. Note the targeting logic: Google combines different criterion types with AND (an ad group with an audience AND a topic serves only where both match). Look up topic ids with google_ads_gaql_query on topic_constant, and custom segment ids on custom_audience. Applies today's claude-MM-DD-YY label to the new criteria. DRY-RUN BY DEFAULT. validate_only: true sends it to Google to check without changing anything.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        ad_group_ids: { type: "array", items: { type: "string" }, description: "Ad groups to add the targeting to." },
        topic_ids: { type: "array", items: { type: "string", description: "Numeric topicConstant id." }, description: "Topics to add." },
        custom_audience_ids: { type: "array", items: { type: "string", description: "Numeric custom_audience id." }, description: "Custom segments to add." },
        validate_only: { type: "boolean", description: "true = Google validates the mutate; nothing changes." },
        confirm: { type: "boolean", description: "Must be true to apply. Omit or false for dry-run preview." },
      },
      required: ["ad_group_ids"],
    },
  },
  {
    name: "google_ads_create_custom_audience",
    description: "Create a custom segment. SEARCH = people who searched for these terms on Google (search terms only). AUTO = Google's default custom segment, taking interest keywords and/or website URLs (people who browse sites like these). INTEREST and PURCHASE_INTENT are the older explicit types. Returns the new custom_audience id to pass to google_ads_add_ad_group_targeting. Custom segments have no label surface. DRY-RUN BY DEFAULT. validate_only: true sends it to Google to check without changing anything.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        name: { type: "string", description: "Segment name, unique in the account." },
        type: { type: "string", enum: ["SEARCH", "AUTO", "INTEREST", "PURCHASE_INTENT"], description: "Segment type." },
        keywords: { type: "array", items: { type: "string" }, description: "Search terms (SEARCH) or interest keywords." },
        urls: { type: "array", items: { type: "string" }, description: "Website URLs (not allowed on SEARCH)." },
        description: { type: "string", description: "Optional description." },
        validate_only: { type: "boolean", description: "true = Google validates the mutate; nothing changes." },
        confirm: { type: "boolean", description: "Must be true to apply. Omit or false for dry-run preview." },
      },
      required: ["name", "type"],
    },
  },
  {
    name: "google_ads_create_lookalike_user_list",
    description: "Create a lookalike segment (Demand Gen / YouTube) from seed user lists, at NARROW (~2.5% of the country), BALANCED (~5%) or BROAD (~10%) expansion, in the given countries. An existing lookalike's expansion can't be edited: create a new one and swap it into the audience. Reads back the stored expansion_level; size populates over 24–48h. User lists have no label surface. DRY-RUN BY DEFAULT. validate_only: true sends it to Google to check without changing anything.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        name: { type: "string", description: "List name, unique in the account." },
        seed_user_list_ids: { type: "array", items: { type: "string" }, description: "Numeric ids of the seed user lists." },
        expansion_level: { type: "string", enum: ["NARROW", "BALANCED", "BROAD"], description: "Lookalike reach." },
        country_codes: { type: "array", items: { type: "string", description: "ISO 3166-1 alpha-2, e.g. US." }, description: "Countries the lookalike is built for." },
        validate_only: { type: "boolean", description: "true = Google validates the mutate; nothing changes." },
        confirm: { type: "boolean", description: "Must be true to apply. Omit or false for dry-run preview." },
      },
      required: ["name", "seed_user_list_ids", "expansion_level", "country_codes"],
    },
  },
  {
    name: "google_ads_update_video_inventory",
    description: "Turn YouTube ad formats on or off for VIDEO campaigns: Shorts (allow_shorts), in-feed (allow_in_feed), in-stream (allow_in_stream) — campaign Settings > Inventory / Ad formats. Only the settings you pass change; refuses turning all three off and refuses non-VIDEO campaigns. Applies today's claude-MM-DD-YY label and reads back the result. DRY-RUN BY DEFAULT. validate_only: true sends it to Google to check without changing anything.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        campaign_ids: { type: "array", items: { type: "string" }, description: "VIDEO campaign IDs." },
        allow_shorts: { type: "boolean", description: "Serve on YouTube Shorts." },
        allow_in_feed: { type: "boolean", description: "Serve in-feed." },
        allow_in_stream: { type: "boolean", description: "Serve in-stream." },
        validate_only: { type: "boolean", description: "true = Google validates the mutate; nothing changes." },
        confirm: { type: "boolean", description: "Must be true to apply. Omit or false for dry-run preview." },
      },
      required: ["campaign_ids"],
    },
  },
  {
    name: "google_ads_revert_change",
    description: "Undo one recorded change by restoring its before-value. The write tools record a before-value in a local change log, and their results carry the change_ids, for: an in-place daily budget change and a move to a newly created budget (google_ads_update_campaign_budget, create_new_budget: the revert re-points the campaign at its old budget and leaves the new one unattached); a tCPA / tROAS change within one bidding strategy (google_ads_update_campaign_bidding; a strategy change is not recorded); final URL changes (google_ads_update_asset_urls, google_ads_update_ad_final_urls, google_ads_update_campaign_ad_urls; an ad's URLs are restored in place on the same ad id); and campaign, ad group or ad status changes (google_ads_pause_items / google_ads_enable_items). Refuses, with no write, if the live value is no longer what the change set it to (someone edited it since; for a bid, also if the bidding strategy changed), the same compare as expected_old. A budget restore or budget re-point obeys the same \u00b120% ceiling as google_ads_update_campaign_budget, and a bid restore the bidding tool's \u00b120% ceiling, with restoring 'no target' treated as a loosening change: confirm_large_change + reason to exceed. A budget restore applies to every campaign sharing that budget. Labels the campaign (budget, bid, budget swap) or the entity (status, ad URL) with today's claude-MM-DD-YY label (an asset cannot carry one) and records the revert as its own change. Omit change_id to list this account's recorded changes, newest first. Not covered: keyword or ad group CPC bids (no tool changes them in place), the Max Clicks CPC ceiling, google_ads_replace_sitelink_url (it swaps in a new asset), campaign tracking templates. DRY-RUN BY DEFAULT. validate_only: true sends it to Google to check without changing anything.",
    inputSchema: {
      additionalProperties: false,
      type: "object",
      properties: {
        customer_id: { type: "string" },
        change_id: { type: "string", description: "change_id from a write tool's change_log, or from the list this tool returns without one." },
        limit: { type: "number", description: "Listing only: how many recorded changes to return (default 20)." },
        confirm_large_change: { type: "boolean", description: "Budget, budget swap or bid: allow a restore larger than \u00b120% of the live value, or a bid restore to 'no target'. Needs reason." },
        reason: { type: "string", description: "Why a restore past the ceiling is wanted; logged with the override." },
        validate_only: { type: "boolean", description: "true = Google validates the mutate; nothing changes." },
        confirm: { type: "boolean", description: "Must be true to apply. Omit or false for dry-run preview." },
      },
      required: ["customer_id"],
    },
  },
];
