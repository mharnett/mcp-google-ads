// Refuse-or-override decision shared by the URL lint and the campaign-name
// token checks. Same contract as the budget ceiling: a finding refuses the
// write with a named reason unless the caller passes confirm_override: true
// and a non-empty reason; an override is recorded with recordOverride
// (overrideLog.ts) after the write.

export class WriteGuardRefused extends Error {
  tool: string;
  entity: string;
  findings: string[];

  constructor(tool: string, entity: string, findings: string[], hint: string) {
    super(
      `${tool}: refused on ${entity}. ${findings.length} write-guard finding(s): ` +
        findings.map((f, i) => `(${i + 1}) ${f}`).join(" ") +
        ` No write was made. ${hint}`
    );
    this.name = "WriteGuardRefused";
    this.tool = tool;
    this.entity = entity;
    this.findings = findings;
  }
}

export interface WriteGuardInput {
  tool: string;
  entity: string;
  findings: string[];
  confirmOverride?: boolean;
  reason?: string;
}

export interface WriteGuardVerdict {
  findings: string[];
  /** True only when findings existed and an explicit override let the write through. */
  override: boolean;
}

export function evaluateWriteGuard(input: WriteGuardInput): WriteGuardVerdict {
  if (input.findings.length === 0) return { findings: [], override: false };
  const hasReason = typeof input.reason === "string" && input.reason.trim().length > 0;
  if (input.confirmOverride === true && hasReason) return { findings: input.findings, override: true };
  const hint =
    input.confirmOverride === true
      ? "confirm_override was passed without a reason: add a non-empty reason string to proceed."
      : "Fix the value, or pass confirm_override: true and a non-empty reason to write it anyway (the override is logged).";
  throw new WriteGuardRefused(input.tool, input.entity, input.findings, hint);
}

export interface GuardPolicySource {
  source: "policy-file" | "default-off";
  path: string | null;
}

/** The `write_guards` block a guarded tool returns in its result. */
export function guardReport(
  policy: GuardPolicySource,
  checked: string[],
  findings: string[],
  override: boolean
): Record<string, unknown> {
  if (policy.source === "default-off") return { source: "default-off", checked: [] };
  return { source: "policy-file", policy_path: policy.path, checked, findings, override };
}
