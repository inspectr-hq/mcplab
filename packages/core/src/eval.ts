import { JSONPath } from 'jsonpath-plus';
import { isAbortError } from './abort.js';
import type {
  AgentAssertion,
  AgentAssertionJudgeResult,
  AgentJudgeContext,
  CheckResult,
  EvalRules,
  ResponseAssertion,
  ToolConstraints,
  ToolCall,
  ToolInputAssertion
} from './types.js';
import {
  formatToolExpression,
  normalizeToolExpression,
  parseToolAlternatives
} from './tool-rule-expressions.js';
import { buildResourceCheckResults } from './resource-checks.js';
import { DEFAULT_AGENT_TOOL_OUTPUT_LIMITS } from './agent-context.js';

export interface EvalResult {
  pass: boolean;
  failures: string[];
  check_results: CheckResult[];
}

export function toJudgeErrorResults(
  assertions: AgentAssertion[],
  error: unknown
): AgentAssertionJudgeResult[] {
  if (isAbortError(error)) throw error;
  const reason = `Agent check failed: ${error instanceof Error ? error.message : String(error)}`;
  return assertions.map(({ label }) => ({ label, pass: false, reason }));
}

export interface JudgeAgentAssertionsInput {
  assertions: AgentAssertion[];
  context?: AgentJudgeContext;
}

export interface EvaluateScenarioWithAgentChecksOptions {
  toolCalls?: ToolCall[];
  availableToolNames?: string[];
  judgeAgentAssertions?: (input: JudgeAgentAssertionsInput) => Promise<AgentAssertionJudgeResult[]>;
  scenarioPrompt?: string;
  toolTelemetryAvailable?: boolean;
}

export function buildNotExecutedCheckResults(evalRules?: EvalRules): CheckResult[] {
  if (!evalRules) return [];
  const results: CheckResult[] = [];
  for (const rule of buildToolConstraintCheckResults(evalRules.tool_constraints ?? {})) {
    results.push({
      type: rule.type,
      label: rule.label,
      status: 'not_executed',
      reason: undefined
    });
  }
  const sequence = evalRules.tool_sequence ?? [];
  if (sequence.length > 0) {
    results.push({
      type: 'tool_sequence',
      label: formatToolSequenceLabel(sequence),
      status: 'not_executed',
      metadata: { actual: [], expected: sequence }
    });
  }
  for (const rule of (evalRules.response_assertions ?? []).map(
    toCheckResultTemplateForResponseAssertion
  )) {
    results.push({ ...rule, status: 'not_executed', reason: undefined });
  }
  for (const rule of evalRules.tool_input_assertions ?? []) {
    results.push({
      type: toolInputAssertionType(rule),
      label: formatToolInputAssertionLabel(rule),
      status: 'not_executed',
      metadata: {
        tool: rule.tool,
        ...(rule.type === 'jsonpath' ? { path: rule.path } : {})
      }
    });
  }
  for (const rule of evalRules.tool_output_assertions ?? []) {
    results.push({
      type: `tool_output_${rule.type}`,
      label: formatToolAssertionLabel(rule, 'output'),
      status: 'not_executed',
      metadata: { tool: rule.tool, ...(rule.type === 'jsonpath' ? { path: rule.path } : {}) }
    });
  }
  for (const assertion of evalRules.agent_assertions ?? []) {
    results.push({ type: 'agent_check', label: assertion.label, status: 'not_executed' });
  }
  results.push(...buildResourceCheckResults(evalRules, 'not_executed'));
  return results;
}

export function buildNotEvaluatedCheckResults(evalRules?: EvalRules): CheckResult[] {
  if (!evalRules) return [];
  const results: CheckResult[] = [];
  for (const rule of buildToolConstraintCheckResults(evalRules.tool_constraints ?? {})) {
    results.push({
      type: rule.type,
      label: rule.label,
      status: 'not_evaluated',
      reason: 'Tool telemetry is not available for this execution source.'
    });
  }
  if (evalRules.tool_sequence?.length) {
    results.push({
      type: 'tool_sequence',
      label: formatToolSequenceLabel(evalRules.tool_sequence),
      status: 'not_evaluated',
      reason: 'Tool telemetry is not available for this execution source.',
      metadata: { actual: [], expected: evalRules.tool_sequence }
    });
  }
  for (const rule of evalRules.tool_input_assertions ?? []) {
    results.push({
      type: toolInputAssertionType(rule),
      label: formatToolInputAssertionLabel(rule),
      status: 'not_evaluated',
      reason: 'Tool telemetry is not available for this execution source.',
      metadata: { tool: rule.tool, ...(rule.type === 'jsonpath' ? { path: rule.path } : {}) }
    });
  }
  for (const rule of evalRules.tool_output_assertions ?? []) {
    results.push({
      type: `tool_output_${rule.type}`,
      label: formatToolAssertionLabel(rule, 'output'),
      status: 'not_evaluated',
      reason: 'Tool telemetry is not available for this execution source.',
      metadata: { tool: rule.tool, ...(rule.type === 'jsonpath' ? { path: rule.path } : {}) }
    });
  }
  return results;
}

export function evaluateScenario(
  finalText: string,
  toolSequence: string[],
  evalRules?: EvalRules,
  toolCalls: ToolCall[] = []
): EvalResult {
  const failures: string[] = [];
  const check_results: CheckResult[] = [];
  if (evalRules?.tool_constraints) {
    const results = evaluateToolConstraints(toolSequence, evalRules.tool_constraints);
    failures.push(...results.failures);
    check_results.push(...results.check_results);
  }
  if (evalRules?.tool_sequence?.length) {
    const results = evaluateToolSequence(toolSequence, evalRules.tool_sequence);
    failures.push(...results.failures);
    check_results.push(...results.check_results);
  }
  if (evalRules?.tool_input_assertions?.length) {
    const results = evaluateToolAssertions(toolCalls, evalRules.tool_input_assertions, 'input');
    failures.push(...results.failures);
    check_results.push(...results.check_results);
  }
  if (evalRules?.tool_output_assertions?.length) {
    const results = evaluateToolAssertions(toolCalls, evalRules.tool_output_assertions, 'output');
    failures.push(...results.failures);
    check_results.push(...results.check_results);
  }
  if (evalRules?.response_assertions?.length) {
    const results = evaluateResponseAssertions(finalText, evalRules.response_assertions);
    failures.push(...results.failures);
    check_results.push(...results.check_results);
  }
  return { pass: failures.length === 0, failures, check_results };
}

export async function evaluateScenarioWithAgentChecks(
  finalText: string,
  toolSequence: string[],
  evalRules?: EvalRules,
  options?: EvaluateScenarioWithAgentChecksOptions
): Promise<EvalResult> {
  const toolCalls = options?.toolCalls ?? [];
  const normalizedRules = normalizeToolConstraintAliases(evalRules, options?.availableToolNames);
  const base = evaluateScenario(finalText, toolSequence, normalizedRules, toolCalls);
  const failures = [...base.failures];
  const check_results =
    normalizedRules === evalRules
      ? [...base.check_results]
      : withAuthoredToolNames(
          base.check_results,
          evaluateScenario(finalText, toolSequence, evalRules, toolCalls).check_results
        );

  const agentAssertions = evalRules?.agent_assertions ?? [];
  if (agentAssertions.length === 0) {
    return { pass: failures.length === 0, failures, check_results };
  }

  if (!options?.judgeAgentAssertions) {
    for (const assertion of agentAssertions) {
      const reason = `Agent check could not run: no judge configured for "${assertion.label}"`;
      failures.push(reason);
      check_results.push({
        type: 'agent_check',
        label: assertion.label,
        status: 'failed',
        reason
      });
    }
    return { pass: failures.length === 0, failures, check_results };
  }

  try {
    const cfg = evalRules?.agent_context;
    const hasPerCheckToolOutputs = agentAssertions.some(
      (assertion) => assertion.context?.tool_outputs
    );
    const perCheckTools = new Set(
      agentAssertions.flatMap((assertion) => assertion.context?.tool_outputs ?? [])
    );
    const outputContext =
      cfg?.include_tool_outputs || hasPerCheckToolOutputs
        ? buildToolOutputContext(options.toolCalls ?? [], cfg ?? {}, {
            scenarioWide: cfg?.include_tool_outputs === true,
            perCheckTools
          })
        : undefined;
    const builtContext: AgentJudgeContext =
      cfg || hasPerCheckToolOutputs
        ? {
            ...(cfg?.include_prompt &&
            options.scenarioPrompt != null &&
            options.scenarioPrompt !== ''
              ? { scenario_prompt: options.scenarioPrompt }
              : {}),
            ...(cfg?.include_tool_sequence ? { tool_sequence: toolSequence } : {}),
            ...(cfg?.include_tool_inputs
              ? {
                  tool_inputs: (options.toolCalls ?? []).map(({ name, arguments: args }) => ({
                    tool: name,
                    arguments: args as Record<string, unknown>
                  }))
                }
              : {}),
            ...(cfg?.include_tool_outputs || hasPerCheckToolOutputs
              ? {
                  tool_outputs: outputContext?.entries ?? [],
                  ...(cfg?.include_tool_outputs ? {} : { tool_outputs_scope: 'checks' as const }),
                  ...(outputContext?.omitted_calls.length
                    ? { tool_outputs_omitted: outputContext.omitted_calls }
                    : {}),
                  ...(options.toolTelemetryAvailable === false || outputContext?.incomplete
                    ? { tool_outputs_incomplete: true }
                    : {})
                }
              : {})
          }
        : {};
    const context: AgentJudgeContext | undefined =
      Object.keys(builtContext).length > 0 ? builtContext : undefined;
    const judgedResults = await options.judgeAgentAssertions({
      assertions: agentAssertions,
      context
    });
    for (const [index, assertion] of agentAssertions.entries()) {
      const judged = judgedResults[index];
      if (!judged) {
        const reason = `Judge did not return a result for "${assertion.label}"`;
        failures.push(reason);
        check_results.push({
          type: 'agent_check',
          label: assertion.label,
          status: 'failed',
          reason
        });
        continue;
      }
      if (!judged.pass && !judged.inconclusive) failures.push(judged.reason);
      check_results.push({
        type: 'agent_check',
        label: assertion.label,
        status: judged.inconclusive ? 'not_evaluated' : judged.pass ? 'passed' : 'failed',
        reason: judged.reason,
        ...(judged.metadata || judged.inconclusive
          ? {
              metadata: {
                ...(judged.metadata ?? {}),
                ...(judged.inconclusive ? { insufficient_tool_evidence: true } : {})
              }
            }
          : {})
      });
    }
  } catch (error) {
    for (const result of toJudgeErrorResults(agentAssertions, error)) {
      failures.push(result.reason);
      check_results.push({
        type: 'agent_check',
        label: result.label,
        status: 'failed',
        reason: result.reason
      });
    }
  }

  return { pass: failures.length === 0, failures, check_results };
}

function buildToolOutputContext(
  toolCalls: ToolCall[],
  cfg: NonNullable<EvalRules['agent_context']>,
  selection: { scenarioWide: boolean; perCheckTools: Set<string> }
) {
  const config = cfg.tool_output_options ?? {};
  const allowlist = config.tools?.length ? new Set(config.tools) : undefined;
  const denylist = new Set(config.exclude_tools ?? []);
  const perOutputLimit =
    config.max_chars_per_output ?? DEFAULT_AGENT_TOOL_OUTPUT_LIMITS.maxCharsPerOutput;
  const totalLimit = config.max_chars_total ?? DEFAULT_AGENT_TOOL_OUTPUT_LIMITS.maxCharsTotal;
  const isSelected = (call: ToolCall) => {
    if (config.include_errors === 'never' && call.is_error) return false;
    if (denylist.has(call.name)) return false;
    if (selection.perCheckTools.has(call.name)) return true;
    return selection.scenarioWide && (!allowlist || allowlist.has(call.name));
  };
  const selected = toolCalls.flatMap((call, index) => {
    if (!isSelected(call)) return [];
    const raw = judgeVisibleToolOutput(
      call.judge_output ?? call.result,
      config.prefer ?? 'structured'
    );
    const serialized = serializeToolOutput(raw);
    return [
      {
        index: index + 1,
        tool: call.name,
        ...(call.server ? { server: call.server } : {}),
        is_error: call.is_error === true,
        ...(serialized !== undefined ? { output: serialized } : {})
      }
    ];
  });
  // The marker counts toward the limit, so a cut output never exceeds max_chars_per_output.
  const budgeted: NonNullable<AgentJudgeContext['tool_outputs']> = selected.map((entry) => {
    const raw = entry.output;
    if (raw === undefined) return { ...entry, unavailable: true };
    return raw.length > perOutputLimit
      ? {
          ...entry,
          output: `${raw.slice(0, Math.max(0, perOutputLimit - 1))}…`,
          truncated: true,
          original_chars: raw.length
        }
      : entry;
  });
  const errorFirst = config.include_errors === 'always' || config.include_errors === undefined;
  const prioritized = [...budgeted].sort(
    (a, b) => (errorFirst ? Number(b.is_error) - Number(a.is_error) : 0) || a.index - b.index
  );
  const kept: typeof prioritized = [];
  const omittedCalls: number[] = [];
  for (const entry of prioritized) {
    if (JSON.stringify(kept.concat(entry)).length <= totalLimit) kept.push(entry);
    else omittedCalls.push(entry.index);
  }
  // The omitted-call list is part of what is sent, so it has to fit the budget too.
  const sectionSize = () =>
    JSON.stringify({
      tool_outputs: kept,
      ...(omittedCalls.length ? { tool_outputs_omitted: omittedCalls } : {})
    }).length;
  while (kept.length > 0 && sectionSize() > totalLimit) omittedCalls.push(kept.pop()!.index);
  let omittedListCut = false;
  omittedCalls.sort((a, b) => a - b);
  while (omittedCalls.length > 0 && sectionSize() > totalLimit) {
    omittedCalls.pop();
    omittedListCut = true;
  }
  return {
    entries: kept.sort((a, b) => a.index - b.index),
    omitted_calls: omittedCalls,
    incomplete:
      kept.length === 0 ||
      omittedCalls.length > 0 ||
      omittedListCut ||
      budgeted.some((entry) => entry.unavailable || entry.truncated)
  };
}

function serializeToolOutput(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return undefined;
  }
}

function judgeVisibleToolOutput(result: unknown, prefer: 'structured' | 'text'): unknown {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return result;
  const record = result as Record<string, unknown>;
  if (prefer === 'structured' && record.structuredContent !== undefined)
    return record.structuredContent;
  if (Array.isArray(record.content)) {
    const textBlocks = record.content.flatMap((block) =>
      block &&
      typeof block === 'object' &&
      (block as { type?: unknown }).type === 'text' &&
      typeof (block as { text?: unknown }).text === 'string'
        ? [(block as { text: string }).text]
        : []
    );
    if (textBlocks.length) return textBlocks.join('\n');
  }
  return result;
}

/**
 * Alias resolution maps rules 1:1, so authored and resolved evaluations yield checks in the same
 * order. Keep the authored labels and tool names so results match the rules the user wrote.
 */
function withAuthoredToolNames(resolved: CheckResult[], authored: CheckResult[]): CheckResult[] {
  return resolved.map((check, index) => {
    const source = authored[index];
    if (source?.type !== check.type) return check;
    const tool = source.metadata?.tool;
    return {
      ...check,
      label: source.label,
      ...(check.metadata && tool !== undefined ? { metadata: { ...check.metadata, tool } } : {})
    };
  });
}

/** Resolve client display aliases such as `MCPLab:tool_name` to exposed MCP names. */
export function normalizeToolConstraintAliases(
  evalRules: EvalRules | undefined,
  availableToolNames: string[] | undefined
): EvalRules | undefined {
  if (!evalRules || !availableToolNames?.length) return evalRules;
  const available = new Set(availableToolNames);
  const resolve = (name: string): string => {
    if (available.has(name)) return name;
    const separator = name.lastIndexOf(':');
    if (separator < 0) return name;
    const suffix = name.slice(separator + 1);
    return available.has(suffix) ? suffix : name;
  };
  const resolveExpression = (expression: string): string =>
    normalizeToolExpression(expression, { mapTool: resolve });
  const constraints = evalRules.tool_constraints;
  return {
    ...evalRules,
    ...(constraints
      ? {
          tool_constraints: {
            ...constraints,
            ...(constraints.required_tools
              ? { required_tools: constraints.required_tools.map(resolveExpression) }
              : {}),
            ...(constraints.forbidden_tools
              ? { forbidden_tools: constraints.forbidden_tools.map(resolve) }
              : {})
          }
        }
      : {}),
    ...(evalRules.tool_sequence
      ? { tool_sequence: evalRules.tool_sequence.map(resolveExpression) }
      : {}),
    ...(evalRules.tool_input_assertions
      ? {
          tool_input_assertions: evalRules.tool_input_assertions.map((a) => ({
            ...a,
            tool: resolve(a.tool)
          }))
        }
      : {}),
    ...(evalRules.tool_output_assertions
      ? {
          tool_output_assertions: evalRules.tool_output_assertions.map((a) => ({
            ...a,
            tool: resolve(a.tool)
          }))
        }
      : {})
  };
}

function evaluateToolConstraints(
  toolSequence: string[],
  constraints: ToolConstraints
): Pick<EvalResult, 'failures' | 'check_results'> {
  const failures: string[] = [];
  const unique = new Set(toolSequence);
  const check_results: CheckResult[] = buildToolConstraintCheckResults(constraints).map(
    (template): CheckResult => {
      const reason =
        template.type === 'forbidden_tool'
          ? unique.has(template.tool)
            ? `Forbidden tool used: ${template.tool}`
            : undefined
          : !parseToolAlternatives(template.tool).some((tool) => unique.has(tool))
            ? `Required tool not used: ${formatToolExpression(template.tool)}`
            : undefined;
      if (reason) failures.push(reason);
      return {
        type: template.type,
        label: template.label,
        status: reason ? 'failed' : 'passed',
        reason
      };
    }
  );
  return { failures, check_results };
}

function evaluateToolSequence(
  actual: string[],
  expected: string[]
): Pick<EvalResult, 'failures' | 'check_results'> {
  const label = formatToolSequenceLabel(expected);
  if (expected.length === 0) {
    return {
      failures: [],
      check_results: [
        {
          type: 'tool_sequence',
          label,
          status: 'passed',
          metadata: { actual, expected }
        }
      ]
    };
  }

  let cursor = 0;
  for (const step of expected) {
    const alternatives = parseToolAlternatives(step);
    const index = actual.findIndex((tool, i) => i >= cursor && alternatives.includes(tool));
    if (index < 0) {
      const reason = alternatives.some((tool) => actual.includes(tool))
        ? `Tool sequence order was not satisfied: ${formatToolSequenceText(expected)}`
        : `Required tool in sequence not used: ${formatToolExpression(step)}`;
      return {
        failures: [reason],
        check_results: [
          {
            type: 'tool_sequence',
            label,
            status: 'failed',
            reason,
            metadata: { actual, expected }
          }
        ]
      };
    }
    cursor = index + 1;
  }

  return {
    failures: [],
    check_results: [
      {
        type: 'tool_sequence',
        label,
        status: 'passed',
        metadata: { actual, expected }
      }
    ]
  };
}

function toolInputAssertionType(assertion: ToolInputAssertion): string {
  return `tool_input_${assertion.type}`;
}

export function formatToolInputAssertionLabel(assertion: ToolInputAssertion): string {
  return formatToolAssertionLabel(assertion, 'input');
}

export function formatToolAssertionLabel(
  assertion: ToolInputAssertion,
  target: 'input' | 'output'
): string {
  const operator =
    assertion.type === 'contains'
      ? `contains ${assertion.value}`
      : assertion.type === 'regex'
        ? `matches regex ${assertion.pattern}`
        : assertion.equals !== undefined
          ? `JSONPath ${assertion.path} == ${String(assertion.equals)}`
          : `JSONPath ${assertion.path} exists`;
  return `Tool ${target} · ${assertion.tool} ${operator}`;
}

function usesSerializedToolInput(
  assertion: ToolInputAssertion
): assertion is Extract<ToolInputAssertion, { type: 'contains' | 'regex' }> {
  return assertion.type === 'contains' || assertion.type === 'regex';
}

export type ToolInputAssertionFailureKind =
  | 'output_unavailable'
  | 'tool_not_used'
  | 'input_mismatch'
  | 'invalid_regex'
  | 'invalid_jsonpath'
  | 'serialization';

export function formatToolAssertionFailureReason(
  assertion: ToolInputAssertion,
  kind: ToolInputAssertionFailureKind,
  target: 'input' | 'output' = 'input'
): string {
  if (kind === 'output_unavailable')
    return `Tool output assertion failed: output not available for ${assertion.tool}`;
  if (kind === 'tool_not_used') {
    return `Tool ${target} assertion failed: tool not used: ${assertion.tool}`;
  }
  if (kind === 'invalid_regex' && assertion.type === 'regex') {
    return `Tool ${target} assertion failed: invalid regex ${assertion.pattern}`;
  }
  const expectation =
    assertion.type === 'contains'
      ? `contains ${assertion.value}`
      : assertion.type === 'regex'
        ? `regex ${assertion.pattern}`
        : assertion.equals !== undefined
          ? `JSONPath ${assertion.path} == ${String(assertion.equals)}`
          : `JSONPath ${assertion.path} exists`;
  if (kind === 'invalid_jsonpath' && assertion.type === 'jsonpath') {
    return `Tool ${target} assertion failed: invalid JSONPath ${assertion.path} (expected: ${expectation})`;
  }
  if (kind === 'serialization' && usesSerializedToolInput(assertion)) {
    return `Tool ${target} assertion failed: could not serialize tool ${target} for ${assertion.tool} (expected: ${expectation})`;
  }
  return `Tool ${target} assertion failed: ${assertion.tool} ${target} did not match (expected: ${expectation})`;
}

/** @deprecated Use formatToolAssertionFailureReason. */
export const formatToolInputAssertionFailureReason = formatToolAssertionFailureReason;

function evaluateToolAssertions(
  toolCalls: ToolCall[],
  assertions: ToolInputAssertion[],
  target: 'input' | 'output'
): Pick<EvalResult, 'failures' | 'check_results'> {
  const failures: string[] = [];
  const check_results: CheckResult[] = assertions.map((assertion) => {
    const matchingCalls = toolCalls.filter((call) => call.name === assertion.tool);
    let reason: string | undefined;
    let matchedCallCount = 0;
    let inputErrorCount = 0;
    let unavailableCount = 0;

    if (assertion.type === 'regex') {
      try {
        new RegExp(assertion.pattern);
      } catch {
        reason = formatToolAssertionFailureReason(assertion, 'invalid_regex', target);
      }
    }

    if (!reason) {
      for (const call of matchingCalls) {
        if (target === 'output' && call.result === undefined) {
          unavailableCount++;
          continue;
        }
        const data = target === 'output' ? call.result : call.arguments;
        try {
          const values = usesSerializedToolInput(assertion)
            ? [JSON.stringify(data)]
            : (JSONPath({ path: assertion.path, json: data as any }) as unknown[]);
          if (matchesToolInputAssertion(assertion, values)) matchedCallCount += 1;
        } catch {
          inputErrorCount += 1;
          continue;
        }
      }
    }
    if (matchedCallCount === 0 && !reason) {
      reason =
        matchingCalls.length === 0
          ? formatToolAssertionFailureReason(assertion, 'tool_not_used', target)
          : unavailableCount === matchingCalls.length
            ? formatToolAssertionFailureReason(assertion, 'output_unavailable', target)
            : inputErrorCount + unavailableCount === matchingCalls.length &&
                assertion.type === 'jsonpath'
              ? formatToolAssertionFailureReason(assertion, 'invalid_jsonpath', target)
              : inputErrorCount + unavailableCount === matchingCalls.length &&
                  usesSerializedToolInput(assertion)
                ? formatToolAssertionFailureReason(assertion, 'serialization', target)
                : formatToolAssertionFailureReason(assertion, 'input_mismatch', target);
    }
    if (reason) failures.push(reason);
    return {
      type: `tool_${target}_${assertion.type}`,
      label: formatToolAssertionLabel(assertion, target),
      status: reason ? 'failed' : 'passed',
      reason,
      metadata: {
        tool: assertion.tool,
        ...(assertion.type === 'contains' ? { value: assertion.value } : {}),
        ...(assertion.type === 'regex' ? { pattern: assertion.pattern } : {}),
        ...(assertion.type === 'jsonpath'
          ? {
              path: assertion.path,
              ...(assertion.equals !== undefined ? { equals: assertion.equals } : {})
            }
          : {}),
        matched_call_count: matchedCallCount,
        observed_call_count: matchingCalls.length
      }
    };
  });
  return { failures, check_results };
}

function matchesToolInputAssertion(assertion: ToolInputAssertion, values: unknown[]): boolean {
  if (assertion.type === 'contains') {
    return values.some((value) =>
      String(value ?? '')
        .toLowerCase()
        .includes(assertion.value.toLowerCase())
    );
  }
  if (assertion.type === 'regex') {
    return new RegExp(assertion.pattern).test(String(values[0] ?? ''));
  }
  return assertion.equals === undefined
    ? values.length > 0
    : values.some((value) => value === assertion.equals);
}

function evaluateResponseAssertions(
  text: string,
  assertions: ResponseAssertion[]
): Pick<EvalResult, 'failures' | 'check_results'> {
  const failures: string[] = [];
  const check_results: CheckResult[] = [];
  const normalizedText = text.toLowerCase();
  for (const assertion of assertions) {
    let reason: string | undefined;
    const template = toCheckResultTemplateForResponseAssertion(assertion);
    if (assertion.type === 'regex') {
      try {
        // Default text pattern checks to case-insensitive to reduce brittle LLM-output casing failures.
        // Strip inline flags like (?i), (?m), (?s) — not valid in JS; 'i' is already applied.
        // Only leading flags (at the very start of the pattern) are stripped; embedded flags mid-pattern are not handled.
        const sanitized = assertion.pattern.replace(/^\(\?[imsx]+\)/, '');
        const re = new RegExp(sanitized, 'i');
        if (!re.test(text)) {
          reason = `Regex assertion failed: ${assertion.pattern}`;
        }
      } catch (err) {
        reason = `Invalid regex: ${assertion.pattern}`;
      }
    }

    if (assertion.type === 'contains') {
      if (!normalizedText.includes(assertion.value.toLowerCase())) {
        reason = `Contains assertion failed: ${assertion.value}`;
      }
    }

    if (assertion.type === 'not_contains') {
      if (normalizedText.includes(assertion.value.toLowerCase())) {
        reason = `Not-contains assertion failed: ${assertion.value}`;
      }
    }

    if (assertion.type === 'starts_with') {
      if (!normalizedText.startsWith(assertion.value.toLowerCase())) {
        reason = `Starts-with assertion failed: ${assertion.value}`;
      }
    }

    if (assertion.type === 'ends_with') {
      if (!normalizedText.endsWith(assertion.value.toLowerCase())) {
        reason = `Ends-with assertion failed: ${assertion.value}`;
      }
    }

    if (assertion.type === 'equals') {
      if (normalizedText !== assertion.value.toLowerCase()) {
        reason = `Equals assertion failed: ${assertion.value}`;
      }
    }

    if (
      assertion.type === 'jsonpath' ||
      assertion.type === 'jsonpath_exists' ||
      assertion.type === 'jsonpath_not_exists'
    ) {
      let json: any;
      try {
        json = JSON.parse(text);
      } catch {
        reason = `JSONPath assertion failed: invalid JSON for path ${assertion.path}`;
        failures.push(reason);
        check_results.push({ ...template, status: 'failed', reason });
        continue;
      }
      const result = JSONPath({ path: assertion.path, json });
      if (assertion.type === 'jsonpath' && assertion.equals !== undefined) {
        const matched = result.some((value: unknown) => value === assertion.equals);
        if (!matched) {
          reason = `JSONPath equals assertion failed: ${assertion.path}`;
        }
      } else if (assertion.type === 'jsonpath_not_exists') {
        if (result && result.length > 0) {
          reason = `JSONPath not-exists assertion failed: ${assertion.path}`;
        }
      } else if (!result || result.length === 0) {
        reason = `JSONPath assertion failed: ${assertion.path}`;
      }
    }
    if (reason) failures.push(reason);
    check_results.push({ ...template, status: reason ? 'failed' : 'passed', reason });
  }
  return { failures, check_results };
}

export function extractValues(
  text: string,
  extractRules: { name: string; regex: string }[] = []
): Record<string, string | number | boolean | null> {
  const extracted: Record<string, string | number | boolean | null> = {};
  for (const rule of extractRules) {
    try {
      const re = new RegExp(rule.regex);
      const match = re.exec(text);
      if (!match) {
        extracted[rule.name] = null;
        continue;
      }
      const value = match.groups?.value ?? match[1] ?? match[0];
      extracted[rule.name] = coerceValue(value);
    } catch {
      extracted[rule.name] = null;
    }
  }
  return extracted;
}

function coerceValue(value: string): string | number | boolean {
  const trimmed = value.trim();
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  const num = Number(trimmed);
  if (!Number.isNaN(num) && trimmed !== '') {
    return num;
  }
  return value;
}

function toUiRuleType(assertionType: ResponseAssertion['type']): string {
  switch (assertionType) {
    case 'regex':
      return 'response_regex';
    case 'contains':
      return 'response_contains';
    case 'not_contains':
      return 'response_not_contains';
    case 'starts_with':
      return 'response_starts_with';
    case 'ends_with':
      return 'response_ends_with';
    case 'equals':
      return 'response_equals';
    case 'jsonpath':
      return 'response_jsonpath';
    case 'jsonpath_exists':
      return 'response_jsonpath_exists';
    case 'jsonpath_not_exists':
      return 'response_jsonpath_not_exists';
    default:
      return assertNever(assertionType);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unhandled response assertion type: ${String(value)}`);
}

function buildToolConstraintCheckResults(
  constraints: ToolConstraints
): Array<{ type: 'forbidden_tool' | 'required_tool'; tool: string; label: string }> {
  const results: Array<{ type: 'forbidden_tool' | 'required_tool'; tool: string; label: string }> =
    [];
  for (const tool of constraints.forbidden_tools ?? []) {
    results.push({
      type: 'forbidden_tool',
      tool,
      label: `Forbidden tool · ${tool}`
    });
  }
  for (const tool of constraints.required_tools ?? []) {
    results.push({
      type: 'required_tool',
      tool,
      label: `Required tool · ${formatToolExpression(tool)}`
    });
  }
  return results;
}

function toCheckResultTemplateForResponseAssertion(assertion: ResponseAssertion): CheckResult {
  if (assertion.type === 'regex') {
    return {
      type: toUiRuleType(assertion.type),
      label: `Text matches regex · ${assertion.pattern}`,
      status: 'passed'
    };
  }
  if (assertion.type === 'contains') {
    return {
      type: toUiRuleType(assertion.type),
      label: `Text contains · ${assertion.value}`,
      status: 'passed'
    };
  }
  if (assertion.type === 'not_contains') {
    return {
      type: toUiRuleType(assertion.type),
      label: `Text does not contain · ${assertion.value}`,
      status: 'passed'
    };
  }
  if (assertion.type === 'starts_with') {
    return {
      type: toUiRuleType(assertion.type),
      label: `Text starts with · ${assertion.value}`,
      status: 'passed'
    };
  }
  if (assertion.type === 'ends_with') {
    return {
      type: toUiRuleType(assertion.type),
      label: `Text ends with · ${assertion.value}`,
      status: 'passed'
    };
  }
  if (assertion.type === 'equals') {
    return {
      type: toUiRuleType(assertion.type),
      label: `Text equals · ${assertion.value}`,
      status: 'passed'
    };
  }
  if (assertion.type === 'jsonpath') {
    return {
      type: toUiRuleType(assertion.type),
      label:
        assertion.equals !== undefined
          ? `JSONPath equals · ${assertion.path} == ${String(assertion.equals)}`
          : `JSONPath exists · ${assertion.path}`,
      status: 'passed'
    };
  }
  if (assertion.type === 'jsonpath_exists') {
    return {
      type: toUiRuleType(assertion.type),
      label: `JSONPath exists · ${assertion.path}`,
      status: 'passed'
    };
  }
  return {
    type: toUiRuleType(assertion.type),
    label: `JSONPath not exists · ${assertion.path}`,
    status: 'passed'
  };
}

export function formatToolSequenceLabel(sequence: string[]): string {
  return sequence.length > 0
    ? `Tool sequence · ${formatToolSequenceText(sequence)}`
    : 'Tool sequence';
}

function formatToolSequenceText(sequence: string[]): string {
  return sequence.map(formatToolExpression).join(' -> ');
}
