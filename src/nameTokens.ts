// Campaign-name token checks: the name's tokens must be TRUE of the campaign.
//
// For clients whose campaign names follow an 11-segment dot-separated naming
// convention (<theater>.<territory>.<area>.<source>.<sub_source>.<campaign>.
// <vendor>.<type>.<topic>.<description>.<timeframe+year>), a name cannot say
// "expiring" (a dated timeframe token) or "retargeting" (an RTG token) when
// the flight or the audience says otherwise. Names that don't have 11
// segments are not this check's business and always pass.
//
// Ported from the reference Python implementation the client's daily lint
// runs; tests/fixtures/write-guards/name-tokens.json pins the two to the same
// outputs. Only runs when the client's write_guards.json enables it.

import { normalizeEndDate } from "./campaignEndDate.js";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Google returns an end date in 2037 for a campaign with no end date. */
const GOOGLE_NO_END_YEAR = 2037;

export type TimeframePeriod = "evergreen" | [string, string] | null;

function splitName(name: string): string[] | null {
  const parts = String(name ?? "").split(".");
  return parts.length === 11 ? parts : null;
}

function year(yy: string): number {
  return yy.length === 2 ? 2000 + Number(yy) : Number(yy);
}

function iso(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function lastDay(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/**
 * The [start, end] ISO dates a Timeframe+Year token names, "evergreen" for
 * Ever / Ev<yy>, or null for a token this check cannot read (left to the
 * client's format lint).
 */
export function timeframePeriod(token: string): TimeframePeriod {
  const tok = String(token ?? "");
  if (tok === "Ever" || /^Ev\d{2}$/.test(tok)) return "evergreen";
  let m = tok.match(/^Q([1-4])_(\d{2})$/);
  if (m) {
    const q = Number(m[1]);
    const y = year(m[2]);
    const first = 3 * q - 2;
    const last = 3 * q;
    return [iso(y, first, 1), iso(y, last, lastDay(y, last))];
  }
  m = tok.match(/^H([12])_(\d{2})$/);
  if (m) {
    const y = year(m[2]);
    return m[1] === "1" ? [iso(y, 1, 1), iso(y, 6, 30)] : [iso(y, 7, 1), iso(y, 12, 31)];
  }
  m = tok.match(/^([A-Z][a-z]{2})(\d{2})$/);
  if (m && MONTHS.includes(m[1])) {
    const mo = MONTHS.indexOf(m[1]) + 1;
    const y = year(m[2]);
    return [iso(y, mo, 1), iso(y, mo, lastDay(y, mo))];
  }
  if (/^(\d{2}|\d{4})$/.test(tok)) {
    const y = year(tok);
    return [iso(y, 1, 1), iso(y, 12, 31)];
  }
  return null;
}

function suggestToken(isoDate: string): string {
  const [y, mo] = isoDate.split("-").map(Number);
  return `Q${Math.floor((mo - 1) / 3) + 1}_${String(y % 100).padStart(2, "0")}`;
}

/**
 * The Timeframe+Year token must agree with the flight end. `flightEnd` is the
 * last serving day (YYYY-MM-DD) or null for a flight with no end date. "Ever"
 * only when there is no end date; a dated flight takes a period that contains
 * its end date.
 */
export function lintTimeframeAgainstFlight(name: string, flightEnd: string | null): string[] {
  const parts = splitName(name);
  if (!parts) return [];
  const token = parts[10];
  const period = timeframePeriod(token);
  if (period === null) return [];
  if (flightEnd === null) {
    if (period === "evergreen") return [];
    return [
      `Timeframe '${token}' says the campaign expires, but the flight has no end date. ` +
        `An open-ended flight is named 'Ever'.`,
    ];
  }
  if (period === "evergreen") {
    return [
      `Timeframe '${token}' says evergreen, but the flight ends ${flightEnd}. A dated flight takes ` +
        `the period it ends in (e.g. '${suggestToken(flightEnd)}').`,
    ];
  }
  const [start, end] = period;
  if (!(start <= flightEnd && flightEnd <= end)) {
    return [
      `Timeframe '${token}' (${start}..${end}) does not contain the flight end ${flightEnd}. Use the ` +
        `period the flight ends in (e.g. '${suggestToken(flightEnd)}').`,
    ];
  }
  return [];
}

/** Description tokens that claim the campaign is retargeting. */
export const RTG_TOKENS = new Set(["RTG", "RETARGETING"]);

/**
 * An RTG Description token requires the campaign to TARGET (not exclude) a
 * site-visitor audience.
 */
export function lintRtgAgainstAudience(name: string, hasSiteVisitor: boolean): string[] {
  const parts = splitName(name);
  if (!parts) return [];
  const tokens = new Set(parts[9].split(/[_-]/).filter(Boolean).map((t) => t.toUpperCase()));
  const hit = [...tokens].filter((t) => RTG_TOKENS.has(t)).sort();
  if (hit.length === 0 || hasSiteVisitor) return [];
  return [
    `Description '${parts[9]}' says retargeting ('${hit[0]}'), but the campaign targets no ` +
      `site-visitor or pixel audience. Either attach one or drop the RTG token.`,
  ];
}

/** The campaign name must fit the client's length cap (e.g. a CRM's 80-char campaign-name limit). */
export function lintNameLength(name: string, max: number): string[] {
  if (name.length <= max) return [];
  return [`Campaign name exceeds ${max} characters (${name.length} chars): ${name}`];
}

/**
 * The last serving day from Google's campaign.end_date_time, or null when the
 * campaign has no end date. The calendar date as written (account time zone):
 * a 23:59:59 end on the last day of a quarter stays in that quarter.
 */
export function flightEndFromGoogle(endDateTime: string | null | undefined): string | null {
  const day = normalizeEndDate(endDateTime);
  if (day === "NONE") return null;
  return Number(day.slice(0, 4)) >= GOOGLE_NO_END_YEAR ? null : day;
}

/** user_list.type values built from site/app visits (CRM, lookalike, similar and logical lists are not). */
export const GOOGLE_SITE_VISITOR_LIST_TYPES = new Set(["REMARKETING", "RULE_BASED", "EXTERNAL_REMARKETING"]);

/** UserListTypeEnum ints, as the API returns them. */
const USER_LIST_TYPE_NAMES: Record<number, string> = {
  2: "REMARKETING",
  3: "LOGICAL",
  4: "EXTERNAL_REMARKETING",
  5: "RULE_BASED",
  6: "SIMILAR",
  7: "CRM_BASED",
  9: "LOOKALIKE",
};

export function userListTypeName(value: unknown): string {
  if (typeof value === "number") return USER_LIST_TYPE_NAMES[value] ?? "UNKNOWN";
  return String(value ?? "").toUpperCase();
}

export interface UserListRef {
  type: unknown;
  name?: string;
  negative?: boolean;
}

/** Whether any targeted (non-negative) list is a site-visitor list. */
export function hasSiteVisitorAudienceGoogle(lists: UserListRef[]): boolean {
  return lists.some((u) => GOOGLE_SITE_VISITOR_LIST_TYPES.has(userListTypeName(u.type)) && !u.negative);
}
