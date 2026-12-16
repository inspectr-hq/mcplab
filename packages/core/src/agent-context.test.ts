import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TOOL_OUTPUT_LIMITS, validateAgentContext } from './agent-context.js';

describe('validateAgentContext total limit', () => {
  it('matches the size of an empty output section', () => {
    expect(DEFAULT_AGENT_TOOL_OUTPUT_LIMITS.minCharsTotal).toBe(
      JSON.stringify({ tool_outputs: [], tool_outputs_incomplete: true }).length
    );
  });

  it('rejects a total the output section cannot fit in', () => {
    expect(() =>
      validateAgentContext({
        include_tool_outputs: true,
        tool_output_options: { max_chars_total: DEFAULT_AGENT_TOOL_OUTPUT_LIMITS.minCharsTotal - 1 }
      })
    ).toThrow('max_chars_total');
    expect(() =>
      validateAgentContext({
        include_tool_outputs: true,
        tool_output_options: { max_chars_total: DEFAULT_AGENT_TOOL_OUTPUT_LIMITS.minCharsTotal }
      })
    ).not.toThrow();
  });
});
