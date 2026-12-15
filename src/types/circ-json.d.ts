// circ-json ships its types as app/dist/esm/circJson.d.ts, but its "exports"
// map has no "types" condition, so TypeScript's "bundler" resolution (needed
// for google-ads-api's "./fields" subpath since 25.1.0) cannot find them.
// Only parse() is used (src/backfillDefaults.ts).
declare module "circ-json" {
  export function parse(text: string): unknown;
}
