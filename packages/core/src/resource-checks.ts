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

/** A resource or skill check the execution source could not observe; such a run is incomplete. */
export function isUnavailableResourceCheck(check: Pick<CheckResult, 'type' | 'status'>): boolean {
  return isResourceCheckType(check.type) && check.status === 'not_evaluated';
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
