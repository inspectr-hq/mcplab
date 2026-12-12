import type { CheckResult, EvalRules, ResourceAccess, ResourceRef } from './types.js';

export type ResourceCheckType =
  | 'required_resource'
  | 'forbidden_resource'
  | 'required_skill'
  | 'forbidden_skill';

const RESOURCE_CHECK_TYPES = new Set<string>([
  'required_resource',
  'forbidden_resource',
  'required_skill',
  'forbidden_skill'
]);

const CHECK_KIND: Record<ResourceCheckType, string> = {
  required_resource: 'Required resource',
  forbidden_resource: 'Forbidden resource',
  required_skill: 'Required skill',
  forbidden_skill: 'Forbidden skill'
};

export const RESOURCE_TELEMETRY_UNAVAILABLE_REASON =
  'Resource read telemetry is not available for this execution source.';

interface ResourceRule {
  type: ResourceCheckType;
  uri: string;
  server?: string;
  label: string;
}

export function normalizeResourceRef(ref: ResourceRef): { uri: string; server?: string } {
  return typeof ref === 'string' ? { uri: ref } : { uri: ref.uri, server: ref.server || undefined };
}

export function formatResourceCheckLabel(type: ResourceCheckType, ref: ResourceRef): string {
  const { uri, server } = normalizeResourceRef(ref);
  return `${CHECK_KIND[type]} · ${uri}${server ? ` (${server})` : ''}`;
}

export function isResourceCheckType(type: string): type is ResourceCheckType {
  return RESOURCE_CHECK_TYPES.has(type);
}

/** Forbidden entries come first, matching the order of tool constraint checks. */
function resourceRules(rules: EvalRules | undefined): ResourceRule[] {
  const entries: Array<[ResourceCheckType, ResourceRef[] | undefined]> = [
    ['forbidden_resource', rules?.resource_constraints?.forbidden_resources],
    ['required_resource', rules?.resource_constraints?.required_resources],
    ['forbidden_skill', rules?.skill_constraints?.forbidden_skills],
    ['required_skill', rules?.skill_constraints?.required_skills]
  ];
  return entries.flatMap(([type, refs]) =>
    (refs ?? []).map((ref) => ({
      type,
      ...normalizeResourceRef(ref),
      label: formatResourceCheckLabel(type, ref)
    }))
  );
}

function ruleMetadata({ uri, server }: ResourceRule) {
  return { uri, ...(server ? { server } : {}) };
}

function evidence(access: ResourceAccess) {
  return {
    server: access.server,
    method: access.method,
    ...(access.via ? { via: access.via } : {})
  };
}

/** Checks that did not run, because execution ended early or could not be observed. */
export function buildResourceCheckResults(
  rules: EvalRules | undefined,
  status: 'not_executed' | 'not_evaluated'
): CheckResult[] {
  return resourceRules(rules).map((rule) => ({
    type: rule.type,
    label: rule.label,
    status,
    ...(status === 'not_evaluated' ? { reason: RESOURCE_TELEMETRY_UNAVAILABLE_REASON } : {}),
    metadata: ruleMetadata(rule)
  }));
}

function satisfies(type: ResourceCheckType, access: ResourceAccess): boolean {
  if (!access.ok) return false;
  return type === 'required_skill' ? access.has_text === true : (access.contents ?? 0) > 0;
}

function requiredReason(rule: ResourceRule, reads: ResourceAccess[]): string {
  const kind = rule.type === 'required_skill' ? 'skill' : 'resource';
  if (!reads.length) return `Required ${kind} not read: ${rule.uri}`;
  const lastError = [...reads].reverse().find((access) => !access.ok)?.error;
  if (lastError && reads.every((access) => !access.ok))
    return `Required ${kind} read failed: ${rule.uri} (${lastError})`;
  return rule.type === 'required_skill'
    ? `Required skill instructions had no text: ${rule.uri}`
    : `Required resource returned no content: ${rule.uri}`;
}

/**
 * Scores resource and skill rules against one run's resource telemetry. Discovery
 * (`resources/list`) never counts; only a read of the exact URI does. A required entry needs a
 * successful read; a forbidden entry fails on any read request, like a forbidden tool fails on
 * any call. Without telemetry, every rule is reported as not evaluated.
 */
export function evaluateResourceChecks(
  rules: EvalRules | undefined,
  accesses: ResourceAccess[] | undefined,
  scenarioServers: string[]
): { failures: string[]; check_results: CheckResult[] } {
  if (!accesses)
    return { failures: [], check_results: buildResourceCheckResults(rules, 'not_evaluated') };
  const failures: string[] = [];
  const check_results = resourceRules(rules).map((rule): CheckResult => {
    const reads = accesses.filter(
      (access) =>
        access.method === 'resources/read' &&
        access.uri === rule.uri &&
        (rule.server ? access.server === rule.server : scenarioServers.includes(access.server))
    );
    const metadata = ruleMetadata(rule);
    const result = { type: rule.type, label: rule.label };

    if (rule.type === 'forbidden_resource' || rule.type === 'forbidden_skill') {
      const [first] = reads;
      if (!first) return { ...result, status: 'passed', metadata };
      const reason = `${CHECK_KIND[rule.type]} read: ${rule.uri}`;
      failures.push(reason);
      return {
        ...result,
        status: 'failed',
        reason,
        metadata: { ...metadata, attempts: reads.length, evidence: evidence(first) }
      };
    }

    const match = reads.find((access) => satisfies(rule.type, access));
    if (match)
      return { ...result, status: 'passed', metadata: { ...metadata, evidence: evidence(match) } };
    const reason = requiredReason(rule, reads);
    failures.push(reason);
    return {
      ...result,
      status: 'failed',
      reason,
      metadata: { ...metadata, attempts: reads.length }
    };
  });
  return { failures, check_results };
}

/**
 * Why a resource or skill rule URI is invalid, or undefined when it is valid. A URI is one
 * non-empty token without whitespace; skill rules must name the skill's `SKILL.md` file.
 * Shared by config validation and editors so both accept exactly the same URIs.
 */
export function resourceRuleUriIssue(
  uri: unknown,
  kind: 'resource' | 'skill'
): 'invalid_uri' | 'not_skill_document' | undefined {
  if (typeof uri !== 'string' || !uri || /\s/.test(uri)) return 'invalid_uri';
  if (kind === 'skill' && !uri.endsWith('/SKILL.md')) return 'not_skill_document';
  return undefined;
}

/** Whether a rule type checks a skill's `SKILL.md` rather than a plain resource. */
export function isSkillCheckType(type: ResourceCheckType): boolean {
  return type === 'required_skill' || type === 'forbidden_skill';
}

const RESOURCE_RULE_LISTS = [
  ['resource_constraints', 'required_resources'],
  ['resource_constraints', 'forbidden_resources'],
  ['skill_constraints', 'required_skills'],
  ['skill_constraints', 'forbidden_skills']
] as const;

/**
 * Entries are an exact URI string or `{ uri, server }`. Skill entries must name the skill's
 * `SKILL.md` instruction file, including any namespace.
 */
export function validateEvalResourceRules(
  rules: EvalRules | undefined,
  context = 'Eval rules'
): void {
  if (!rules || typeof rules !== 'object') return;
  const raw = rules as unknown as Record<string, unknown>;
  for (const group of ['resource_constraints', 'skill_constraints'] as const) {
    const value = raw[group];
    if (value === undefined) continue;
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new Error(`${context}: ${group} must be an object.`);
    const allowed = RESOURCE_RULE_LISTS.filter(([owner]) => owner === group).map(
      ([, list]) => list
    );
    const unknown = Object.keys(value).filter(
      (key) => !(allowed as readonly string[]).includes(key)
    );
    if (unknown.length)
      throw new Error(`${context}: ${group} has unknown field(s): ${unknown.join(', ')}.`);
  }
  for (const [group, list] of RESOURCE_RULE_LISTS) {
    const entries = (raw[group] as Record<string, unknown> | undefined)?.[list];
    if (entries === undefined) continue;
    const path = `${group}.${list}`;
    if (!Array.isArray(entries)) throw new Error(`${context}: ${path} must be an array.`);
    entries.forEach((entry: unknown, index) => {
      const at = `${context}: ${path}[${index}]`;
      const objectEntry =
        entry && typeof entry === 'object' && !Array.isArray(entry)
          ? (entry as Record<string, unknown>)
          : undefined;
      if (objectEntry) {
        const extra = Object.keys(objectEntry).filter((key) => key !== 'uri' && key !== 'server');
        if (extra.length) throw new Error(`${at} has unknown field(s): ${extra.join(', ')}.`);
        if (
          objectEntry.server !== undefined &&
          (typeof objectEntry.server !== 'string' || !objectEntry.server.trim())
        )
          throw new Error(`${at}.server must be a non-empty server name.`);
      }
      const issue = resourceRuleUriIssue(
        objectEntry ? objectEntry.uri : entry,
        group === 'skill_constraints' ? 'skill' : 'resource'
      );
      if (issue === 'invalid_uri')
        throw new Error(`${at} must be a URI string or { uri, server } with a non-empty URI.`);
      if (issue === 'not_skill_document')
        throw new Error(`${at} must be a skill's SKILL.md URI (e.g. skill://name/SKILL.md).`);
    });
  }
}

/** A resource or skill rule in the flat form the app and Preview use: `value` holds the URI. */
export interface ResourceRuleEntry {
  type: ResourceCheckType;
  value: string;
  server?: string;
}

const RULE_LIST: Record<ResourceCheckType, (typeof RESOURCE_RULE_LISTS)[number]> = {
  required_resource: RESOURCE_RULE_LISTS[0],
  forbidden_resource: RESOURCE_RULE_LISTS[1],
  required_skill: RESOURCE_RULE_LISTS[2],
  forbidden_skill: RESOURCE_RULE_LISTS[3]
};

/** Flat rules for an editor, in check order. */
export function resourceRuleEntriesFromEval(rules: EvalRules | undefined): ResourceRuleEntry[] {
  return resourceRules(rules).map(({ type, uri, server }) => ({
    type,
    value: uri,
    ...(server ? { server } : {})
  }));
}

/** Builds `resource_constraints` / `skill_constraints` from flat rules; other rule types are ignored. */
export function resourceConstraintsFromRuleEntries(
  entries: ReadonlyArray<{ type: string; value?: unknown; server?: unknown }>
): Pick<EvalRules, 'resource_constraints' | 'skill_constraints'> {
  const result: Record<string, Record<string, ResourceRef[]>> = {};
  for (const entry of entries) {
    if (!isResourceCheckType(entry.type)) continue;
    const uri = typeof entry.value === 'string' ? entry.value.trim() : '';
    if (!uri) continue;
    const server = typeof entry.server === 'string' ? entry.server.trim() : '';
    const [group, list] = RULE_LIST[entry.type];
    ((result[group] ??= {})[list] ??= []).push(server ? { uri, server } : uri);
  }
  return result as Pick<EvalRules, 'resource_constraints' | 'skill_constraints'>;
}
