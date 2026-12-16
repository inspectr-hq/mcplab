import type { AgentContext } from './types.js';

export const DEFAULT_AGENT_TOOL_OUTPUT_LIMITS = {
  maxCharsPerOutput: 4000,
  maxCharsTotal: 30000,
  /**
   * Size of the smallest output section, `{"tool_outputs":[],"tool_outputs_incomplete":true}`.
   * The total limit covers the whole section, so no smaller total can be enforced.
   */
  minCharsTotal: 50
} as const;

export function validateAgentContext(value: unknown): AgentContext {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('agent_context must be an object.');
  }
  const context = value as Record<string, unknown>;
  for (const field of [
    'include_prompt',
    'include_tool_sequence',
    'include_tool_inputs',
    'include_tool_outputs'
  ]) {
    if (context[field] !== undefined && typeof context[field] !== 'boolean') {
      throw new Error(`agent_context.${field} must be a boolean.`);
    }
  }
  const outputs = context.tool_output_options;
  if (outputs === undefined) return value as AgentContext;
  if (!outputs || typeof outputs !== 'object' || Array.isArray(outputs)) {
    throw new Error('agent_context.tool_output_options must be an object.');
  }
  const config = outputs as Record<string, unknown>;
  for (const field of ['tools', 'exclude_tools']) {
    const names = config[field];
    if (names === undefined) continue;
    if (!Array.isArray(names) || names.some((name) => typeof name !== 'string' || !name.trim())) {
      throw new Error(
        `agent_context.tool_output_options.${field} must contain non-empty tool names.`
      );
    }
    if (new Set(names).size !== names.length) {
      throw new Error(`agent_context.tool_output_options.${field} must contain unique tool names.`);
    }
  }
  const minimums = {
    max_chars_per_output: 1,
    max_chars_total: DEFAULT_AGENT_TOOL_OUTPUT_LIMITS.minCharsTotal
  };
  for (const [field, minimum] of Object.entries(minimums)) {
    const limit = config[field];
    if (limit !== undefined && (!Number.isInteger(limit) || (limit as number) < minimum)) {
      throw new Error(
        `agent_context.tool_output_options.${field} must be an integer of at least ${minimum}.`
      );
    }
  }
  if (config.prefer !== undefined && config.prefer !== 'structured' && config.prefer !== 'text') {
    throw new Error('agent_context.tool_output_options.prefer must be structured or text.');
  }
  if (
    config.include_errors !== undefined &&
    !['always', 'if_space', 'never'].includes(String(config.include_errors))
  ) {
    throw new Error(
      'agent_context.tool_output_options.include_errors must be always, if_space, or never.'
    );
  }
  return value as AgentContext;
}
