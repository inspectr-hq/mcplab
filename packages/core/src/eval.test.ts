import { DEFAULT_AGENT_TOOL_OUTPUT_LIMITS } from './agent-context.js';
import { describe, it, expect, vi } from 'vitest';
import { createAbortError } from './abort.js';
import {
  buildNotExecutedCheckResults,
  evaluateScenario,
  evaluateScenarioWithAgentChecks,
  extractValues,
  normalizeToolConstraintAliases,
  toJudgeErrorResults
} from './eval.js';
import type { ToolCall } from './types.js';

describe('evaluateScenario — no rules', () => {
  it('passes when there are no eval rules', () => {
    const result = evaluateScenario('some response', ['tool1']);
    expect(result.pass).toBe(true);
    expect(result.failures).toHaveLength(0);
  });
});

describe('evaluateScenario — tool_constraints', () => {
  it('resolves a client namespace prefix when the raw tool is exposed', () => {
    const rules = normalizeToolConstraintAliases(
      { tool_constraints: { required_tools: ['MCPLab:mcplab_aggregate_runs'] } },
      ['mcplab_aggregate_runs']
    );
    const result = evaluateScenario('response', ['mcplab_aggregate_runs'], rules);
    expect(result.pass).toBe(true);
  });

  it('does not resolve an unknown or ambiguous-looking prefixed tool', () => {
    const rules = normalizeToolConstraintAliases(
      { tool_constraints: { required_tools: ['Other:mcplab_aggregate_runs'] } },
      ['different_tool']
    );
    const result = evaluateScenario('response', ['mcplab_aggregate_runs'], rules);
    expect(result.pass).toBe(false);
  });

  it('passes when required tool is used', () => {
    const result = evaluateScenario('response', ['search', 'fetch'], {
      tool_constraints: { required_tools: ['search'] }
    });
    expect(result.pass).toBe(true);
  });

  it('fails when required tool is missing', () => {
    const result = evaluateScenario('response', ['fetch'], {
      tool_constraints: { required_tools: ['search'] }
    });
    expect(result.pass).toBe(false);
    expect(result.failures).toContain('Required tool not used: search');
  });

  it('fails when a forbidden tool is used', () => {
    const result = evaluateScenario('response', ['delete', 'fetch'], {
      tool_constraints: { forbidden_tools: ['delete'] }
    });
    expect(result.pass).toBe(false);
    expect(result.failures).toContain('Forbidden tool used: delete');
  });

  it('passes when a forbidden tool is not used', () => {
    const result = evaluateScenario('response', ['fetch'], {
      tool_constraints: { forbidden_tools: ['delete'] }
    });
    expect(result.pass).toBe(true);
  });

  it('reports one failure per missing required tool', () => {
    const result = evaluateScenario('response', [], {
      tool_constraints: { required_tools: ['search', 'fetch', 'store'] }
    });
    expect(result.failures).toHaveLength(3);
  });

  it('deduplicates repeated tools — forbidden check fires only once', () => {
    const result = evaluateScenario('response', ['search', 'search', 'search'], {
      tool_constraints: { forbidden_tools: ['search'] }
    });
    expect(result.failures).toHaveLength(1);
  });
});

describe('evaluateScenario — tool_sequence', () => {
  it('passes when the required tools appear in order with tools in between', () => {
    const result = evaluateScenario('response', ['search', 'lookup', 'fetch'], {
      tool_sequence: ['search', 'fetch']
    });
    expect(result.pass).toBe(true);
  });

  it('fails when the required tools appear out of order', () => {
    const result = evaluateScenario('response', ['fetch', 'search'], {
      tool_sequence: ['search', 'fetch']
    });
    expect(result.pass).toBe(false);
    expect(result.failures).toContain('Tool sequence order was not satisfied: search -> fetch');
  });

  it('fails when a required tool is missing', () => {
    const result = evaluateScenario('response', ['search'], {
      tool_sequence: ['search', 'fetch']
    });
    expect(result.pass).toBe(false);
    expect(result.failures).toContain('Required tool in sequence not used: fetch');
  });

  it('supports repeated tools in the required sequence', () => {
    const result = evaluateScenario('response', ['search', 'fetch', 'search', 'fetch'], {
      tool_sequence: ['search', 'fetch', 'search', 'fetch']
    });
    expect(result.pass).toBe(true);
  });
});

describe('evaluateScenario — response_assertions regex', () => {
  it('passes when response matches the pattern', () => {
    const result = evaluateScenario('The price is $42.00', [], {
      response_assertions: [{ type: 'regex', pattern: '\\$\\d+\\.\\d+' }]
    });
    expect(result.pass).toBe(true);
  });

  it('fails when response does not match the pattern', () => {
    const result = evaluateScenario('No price here', [], {
      response_assertions: [{ type: 'regex', pattern: '\\$\\d+\\.\\d+' }]
    });
    expect(result.pass).toBe(false);
    expect(result.failures[0]).toMatch(/Regex assertion failed/);
  });

  it('is case-insensitive by default', () => {
    const result = evaluateScenario('HELLO WORLD', [], {
      response_assertions: [{ type: 'regex', pattern: 'hello world' }]
    });
    expect(result.pass).toBe(true);
  });

  it('fails gracefully with "Invalid regex" for a broken pattern', () => {
    const result = evaluateScenario('response', [], {
      response_assertions: [{ type: 'regex', pattern: '[invalid(' }]
    });
    expect(result.pass).toBe(false);
    expect(result.failures[0]).toMatch(/Invalid regex/);
  });
});

describe('evaluateScenario — response_assertions jsonpath', () => {
  it('passes when the path matches a value', () => {
    const result = evaluateScenario('{"name": "Alice"}', [], {
      response_assertions: [{ type: 'jsonpath', path: '$.name' }]
    });
    expect(result.pass).toBe(true);
  });

  it('fails when the path matches nothing', () => {
    const result = evaluateScenario('{"name": "Alice"}', [], {
      response_assertions: [{ type: 'jsonpath', path: '$.missing' }]
    });
    expect(result.pass).toBe(false);
    expect(result.failures[0]).toMatch(/JSONPath assertion failed/);
  });

  it('fails with "invalid JSON" when response is not JSON', () => {
    const result = evaluateScenario('not json', [], {
      response_assertions: [{ type: 'jsonpath', path: '$.name' }]
    });
    expect(result.pass).toBe(false);
    expect(result.failures[0]).toMatch(/invalid JSON/);
  });

  it('passes when equals assertion matches', () => {
    const result = evaluateScenario('{"status": "active"}', [], {
      response_assertions: [{ type: 'jsonpath', path: '$.status', equals: 'active' }]
    });
    expect(result.pass).toBe(true);
  });

  it('fails when equals assertion does not match', () => {
    const result = evaluateScenario('{"status": "inactive"}', [], {
      response_assertions: [{ type: 'jsonpath', path: '$.status', equals: 'active' }]
    });
    expect(result.pass).toBe(false);
    expect(result.failures[0]).toMatch(/JSONPath equals assertion failed/);
  });
});

describe('evaluateScenario — response_assertions contains/not_contains', () => {
  it('passes contains when literal text exists (case-insensitive)', () => {
    const result = evaluateScenario('Refund PROCESSED successfully', [], {
      response_assertions: [{ type: 'contains', value: 'refund processed' }]
    });
    expect(result.pass).toBe(true);
  });

  it('fails contains when literal text is missing', () => {
    const result = evaluateScenario('Refund queued', [], {
      response_assertions: [{ type: 'contains', value: 'refund processed' }]
    });
    expect(result.pass).toBe(false);
    expect(result.failures[0]).toMatch(/Contains assertion failed/);
  });

  it('passes not_contains when literal text is absent (case-insensitive)', () => {
    const result = evaluateScenario('Operation complete', [], {
      response_assertions: [{ type: 'not_contains', value: 'error' }]
    });
    expect(result.pass).toBe(true);
  });

  it('fails not_contains when literal text is present', () => {
    const result = evaluateScenario('Operation ERROR: timeout', [], {
      response_assertions: [{ type: 'not_contains', value: 'error' }]
    });
    expect(result.pass).toBe(false);
    expect(result.failures[0]).toMatch(/Not-contains assertion failed/);
  });
});

describe('evaluateScenario — response_assertions starts_with/ends_with/equals', () => {
  it('passes starts_with when prefix matches (case-insensitive)', () => {
    const result = evaluateScenario('Hello customer, refund complete', [], {
      response_assertions: [{ type: 'starts_with', value: 'hello customer' }]
    });
    expect(result.pass).toBe(true);
  });

  it('fails starts_with when prefix does not match', () => {
    const result = evaluateScenario('Customer hello', [], {
      response_assertions: [{ type: 'starts_with', value: 'hello customer' }]
    });
    expect(result.pass).toBe(false);
    expect(result.failures[0]).toMatch(/Starts-with assertion failed/);
  });

  it('passes ends_with when suffix matches (case-insensitive)', () => {
    const result = evaluateScenario('status: complete', [], {
      response_assertions: [{ type: 'ends_with', value: 'COMPLETE' }]
    });
    expect(result.pass).toBe(true);
  });

  it('fails ends_with when suffix does not match', () => {
    const result = evaluateScenario('status: complete!', [], {
      response_assertions: [{ type: 'ends_with', value: 'complete' }]
    });
    expect(result.pass).toBe(false);
    expect(result.failures[0]).toMatch(/Ends-with assertion failed/);
  });

  it('passes equals when full text matches (case-insensitive)', () => {
    const result = evaluateScenario('SUCCESS', [], {
      response_assertions: [{ type: 'equals', value: 'success' }]
    });
    expect(result.pass).toBe(true);
  });

  it('fails equals when full text does not match', () => {
    const result = evaluateScenario('success!', [], {
      response_assertions: [{ type: 'equals', value: 'success' }]
    });
    expect(result.pass).toBe(false);
    expect(result.failures[0]).toMatch(/Equals assertion failed/);
  });
});

describe('evaluateScenario — response_assertions jsonpath_exists/jsonpath_not_exists', () => {
  it('passes jsonpath_exists when path resolves', () => {
    const result = evaluateScenario('{"data":{"id":123}}', [], {
      response_assertions: [{ type: 'jsonpath_exists', path: '$.data.id' }]
    });
    expect(result.pass).toBe(true);
  });

  it('fails jsonpath_exists when path does not resolve', () => {
    const result = evaluateScenario('{"data":{"id":123}}', [], {
      response_assertions: [{ type: 'jsonpath_exists', path: '$.data.missing' }]
    });
    expect(result.pass).toBe(false);
    expect(result.failures[0]).toMatch(/JSONPath assertion failed/);
  });

  it('passes jsonpath_not_exists when path does not resolve', () => {
    const result = evaluateScenario('{"data":{"id":123}}', [], {
      response_assertions: [{ type: 'jsonpath_not_exists', path: '$.data.missing' }]
    });
    expect(result.pass).toBe(true);
  });

  it('fails jsonpath_not_exists when path resolves', () => {
    const result = evaluateScenario('{"data":{"id":123}}', [], {
      response_assertions: [{ type: 'jsonpath_not_exists', path: '$.data.id' }]
    });
    expect(result.pass).toBe(false);
    expect(result.failures[0]).toMatch(/JSONPath not-exists assertion failed/);
  });

  it('fails jsonpath_exists with invalid JSON', () => {
    const result = evaluateScenario('not json', [], {
      response_assertions: [{ type: 'jsonpath_exists', path: '$.data.id' }]
    });
    expect(result.pass).toBe(false);
    expect(result.failures[0]).toMatch(/invalid JSON/);
  });
});

describe('evaluateScenario — response_assertions mixed stack', () => {
  it('reports failures from multiple assertion types in one run', () => {
    const result = evaluateScenario('status: queued', [], {
      response_assertions: [
        { type: 'contains', value: 'processed' },
        { type: 'not_contains', value: 'queued' },
        { type: 'starts_with', value: 'ok' }
      ]
    });
    expect(result.pass).toBe(false);
    expect(result.failures).toHaveLength(3);
  });
});

describe('evaluateScenario — tool_input_assertions', () => {
  const calls: ToolCall[] = [
    { name: 'search', arguments: { query: 'weather in Paris' } },
    {
      name: 'stats',
      arguments: {
        statistics: ['MIN', 'MAX', 'MEAN'],
        periods: [{ start: '2024-01-01', end: '2024-02-01' }]
      }
    }
  ];

  it('supports simple contains and JSONPath checks', () => {
    const result = evaluateScenario(
      'ok',
      ['search', 'stats'],
      {
        tool_input_assertions: [
          { type: 'contains', tool: 'search', value: 'weather in Paris' },
          { type: 'jsonpath', tool: 'stats', path: '$.periods[0].end' },
          { type: 'jsonpath', tool: 'stats', path: '$.statistics[*]', equals: 'MEAN' },
          { type: 'jsonpath', tool: 'stats', path: '$.periods[*].start', equals: '2024-01-01' }
        ]
      },
      calls
    );

    expect(result.pass).toBe(true);
    expect(result.check_results).toHaveLength(4);
  });

  it('passes when any repeated call matches', () => {
    const result = evaluateScenario(
      'ok',
      ['search', 'search'],
      {
        tool_input_assertions: [{ type: 'contains', tool: 'search', value: 'Paris' }]
      },
      [
        { name: 'search', arguments: { query: 'weather in London' } },
        { name: 'search', arguments: { query: 'weather in Paris' } }
      ]
    );

    expect(result.pass).toBe(true);
  });

  it('fails when the tool is missing or the input does not match', () => {
    const result = evaluateScenario(
      'ok',
      [],
      {
        tool_input_assertions: [
          { type: 'jsonpath', tool: 'missing', path: '$.value' },
          { type: 'jsonpath', tool: 'search', path: '$.query', equals: 'wrong' }
        ]
      },
      calls
    );

    expect(result.pass).toBe(false);
    expect(result.failures).toEqual([
      'Tool input assertion failed: tool not used: missing',
      'Tool input assertion failed: search input did not match (expected: JSONPath $.query == wrong)'
    ]);
  });

  it('matches text anywhere in structured input', () => {
    const result = evaluateScenario(
      'ok',
      ['search'],
      {
        tool_input_assertions: [{ type: 'contains', tool: 'search', value: 'PARIS' }]
      },
      calls
    );

    expect(result.pass).toBe(true);
  });

  it('matches a regular expression against serialized tool input', () => {
    const result = evaluateScenario(
      'ok',
      ['search'],
      {
        tool_input_assertions: [{ type: 'regex', tool: 'search', pattern: '\\*TM5-BP2\\*' }]
      },
      [{ name: 'search', arguments: { name: '*TM5-BP2*' } }]
    );

    expect(result.pass).toBe(true);
    expect(result.check_results[0]).toMatchObject({
      type: 'tool_input_regex',
      status: 'passed'
    });
  });

  it('reports invalid tool-input regexes as regex errors', () => {
    const result = evaluateScenario(
      'ok',
      ['search'],
      { tool_input_assertions: [{ type: 'regex', tool: 'search', pattern: '[invalid(' }] },
      [{ name: 'search', arguments: { query: 'Paris' } }]
    );

    expect(result.failures).toEqual(['Tool input assertion failed: invalid regex [invalid(']);
  });

  it('includes assertion details when repeated tool-input checks fail', () => {
    const result = evaluateScenario(
      'ok',
      ['search'],
      {
        tool_input_assertions: [
          { type: 'contains', tool: 'search', value: 'London' },
          { type: 'contains', tool: 'search', value: 'Paris' }
        ]
      },
      [{ name: 'search', arguments: { query: 'Paris' } }]
    );

    expect(result.failures).toEqual([
      'Tool input assertion failed: search input did not match (expected: contains London)'
    ]);
  });

  it('continues checking repeated calls after one input cannot be inspected', () => {
    const result = evaluateScenario(
      'ok',
      ['search', 'search'],
      {
        tool_input_assertions: [
          { type: 'jsonpath', tool: 'search', path: '$.query', equals: 'Paris' }
        ]
      },
      [
        { name: 'search', arguments: null as unknown as Record<string, unknown> },
        { name: 'search', arguments: { query: 'Paris' } }
      ]
    );

    expect(result.pass).toBe(true);
    expect(result.check_results[0]).toMatchObject({
      status: 'passed',
      metadata: { matched_call_count: 1 }
    });
  });

  it('does not report an input error when another repeated call was inspected normally', () => {
    const result = evaluateScenario(
      'ok',
      ['search', 'search'],
      {
        tool_input_assertions: [
          { type: 'jsonpath', tool: 'search', path: '$.query', equals: 'Paris' }
        ]
      },
      [
        { name: 'search', arguments: null as unknown as Record<string, unknown> },
        { name: 'search', arguments: { query: 'London' } }
      ]
    );

    expect(result.failures).toEqual([
      'Tool input assertion failed: search input did not match (expected: JSONPath $.query == Paris)'
    ]);
  });

  it('reports regex serialization errors when every repeated input is unserializable', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    const result = evaluateScenario(
      'ok',
      ['search'],
      { tool_input_assertions: [{ type: 'regex', tool: 'search', pattern: 'Paris' }] },
      [{ name: 'search', arguments: cyclic }]
    );

    expect(result.failures).toEqual([
      'Tool input assertion failed: could not serialize tool input for search (expected: regex Paris)'
    ]);
  });
});

describe('evaluateScenarioWithAgentChecks', () => {
  it('passes when the batched judge returns pass=true for a single check', async () => {
    const result = await evaluateScenarioWithAgentChecks(
      'has valid timestamps',
      [],
      {
        agent_assertions: [{ label: 'Logical range', prompt: 'Confirm there is a logical range.' }]
      },
      {
        judgeAgentAssertions: async () => [
          { label: 'Logical range', pass: true, reason: 'Range present and logical.' }
        ]
      }
    );

    expect(result.pass).toBe(true);
    expect(result.check_results).toEqual([
      {
        type: 'agent_check',
        label: 'Logical range',
        status: 'passed',
        reason: 'Range present and logical.'
      }
    ]);
  });

  it('fails when the batched judge returns pass=false', async () => {
    const result = await evaluateScenarioWithAgentChecks(
      'Not available',
      [],
      {
        agent_assertions: [{ label: 'Logical range', prompt: 'Confirm there is a logical range.' }]
      },
      {
        judgeAgentAssertions: async () => [
          { label: 'Logical range', pass: false, reason: 'No valid range present.' }
        ]
      }
    );

    expect(result.pass).toBe(false);
    expect(result.failures).toContain('No valid range present.');
    expect(result.check_results[0]?.status).toBe('failed');
  });

  it('invokes the batched judge once for multiple checks and preserves per-check results', async () => {
    const judgeAgentAssertions = vi.fn().mockResolvedValue([
      {
        label: 'Logical range',
        pass: true,
        reason: 'Range present and logical.',
        metadata: { check_id: 'agent-check-1' }
      },
      {
        label: 'Mentions source',
        pass: false,
        reason: 'The answer does not mention the source.',
        metadata: { check_id: 'agent-check-2' }
      }
    ]);

    const result = await evaluateScenarioWithAgentChecks(
      'Final answer text',
      [],
      {
        agent_assertions: [
          { label: 'Logical range', prompt: 'Confirm there is a logical range.' },
          { label: 'Mentions source', prompt: 'Confirm the answer mentions its source.' }
        ]
      },
      { judgeAgentAssertions }
    );

    expect(judgeAgentAssertions).toHaveBeenCalledTimes(1);
    expect(judgeAgentAssertions).toHaveBeenCalledWith({
      assertions: [
        { label: 'Logical range', prompt: 'Confirm there is a logical range.' },
        { label: 'Mentions source', prompt: 'Confirm the answer mentions its source.' }
      ]
    });
    expect(result.pass).toBe(false);
    expect(result.check_results).toEqual([
      {
        type: 'agent_check',
        label: 'Logical range',
        status: 'passed',
        reason: 'Range present and logical.',
        metadata: { check_id: 'agent-check-1' }
      },
      {
        type: 'agent_check',
        label: 'Mentions source',
        status: 'failed',
        reason: 'The answer does not mention the source.',
        metadata: { check_id: 'agent-check-2' }
      }
    ]);
  });

  it('fails only the missing check result returned by the batched judge', async () => {
    const result = await evaluateScenarioWithAgentChecks(
      'Final answer text',
      [],
      {
        agent_assertions: [
          { label: 'Logical range', prompt: 'Confirm there is a logical range.' },
          { label: 'Mentions source', prompt: 'Confirm the answer mentions its source.' }
        ]
      },
      {
        judgeAgentAssertions: async () => [
          { label: 'Logical range', pass: true, reason: 'Range present and logical.' }
        ]
      }
    );

    expect(result.pass).toBe(false);
    expect(result.check_results).toEqual([
      {
        type: 'agent_check',
        label: 'Logical range',
        status: 'passed',
        reason: 'Range present and logical.'
      },
      {
        type: 'agent_check',
        label: 'Mentions source',
        status: 'failed',
        reason: 'Judge did not return a result for "Mentions source"'
      }
    ]);
  });

  it('fails agent checks when no judge is configured', async () => {
    const result = await evaluateScenarioWithAgentChecks('anything', [], {
      agent_assertions: [
        { label: 'Semantic', prompt: 'Check semantics.' },
        { label: 'Logical range', prompt: 'Check range.' }
      ]
    });

    expect(result.pass).toBe(false);
    expect(result.failures[0]).toContain('Agent check could not run');
    expect(result.check_results).toEqual([
      {
        type: 'agent_check',
        label: 'Semantic',
        status: 'failed',
        reason: 'Agent check could not run: no judge configured for "Semantic"'
      },
      {
        type: 'agent_check',
        label: 'Logical range',
        status: 'failed',
        reason: 'Agent check could not run: no judge configured for "Logical range"'
      }
    ]);
  });

  it('fails all agent checks when the batched judge throws once', async () => {
    const judgeAgentAssertions = vi
      .fn()
      .mockRejectedValue(new Error('judge "critic" returned invalid JSON'));

    const result = await evaluateScenarioWithAgentChecks(
      'anything',
      [],
      {
        agent_assertions: [
          { label: 'Semantic', prompt: 'Check semantics.' },
          { label: 'Logical range', prompt: 'Check range.' }
        ]
      },
      { judgeAgentAssertions }
    );

    expect(judgeAgentAssertions).toHaveBeenCalledTimes(1);
    expect(result.pass).toBe(false);
    expect(result.check_results).toEqual([
      {
        type: 'agent_check',
        label: 'Semantic',
        status: 'failed',
        reason: 'Agent check failed: judge "critic" returned invalid JSON'
      },
      {
        type: 'agent_check',
        label: 'Logical range',
        status: 'failed',
        reason: 'Agent check failed: judge "critic" returned invalid JSON'
      }
    ]);
  });

  it('rethrows abort errors from batched judge calls', async () => {
    await expect(
      evaluateScenarioWithAgentChecks(
        'anything',
        [],
        {
          agent_assertions: [{ label: 'Semantic', prompt: 'Check semantics.' }]
        },
        {
          judgeAgentAssertions: async () => {
            throw createAbortError();
          }
        }
      )
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('passes no context when agent_context is omitted', async () => {
    const judgeAgentAssertions = vi
      .fn()
      .mockResolvedValue([{ label: 'Check', pass: true, reason: 'ok' }]);

    await evaluateScenarioWithAgentChecks(
      'answer',
      ['tool_a'],
      { agent_assertions: [{ label: 'Check', prompt: 'Verify.' }] },
      { judgeAgentAssertions }
    );

    expect(judgeAgentAssertions).toHaveBeenCalledWith({ assertions: expect.any(Array) });
    expect(judgeAgentAssertions.mock.calls[0][0].context).toBeUndefined();
  });

  it('includes scenario_prompt in context when include_prompt is true', async () => {
    const judgeAgentAssertions = vi
      .fn()
      .mockResolvedValue([{ label: 'Check', pass: true, reason: 'ok' }]);

    await evaluateScenarioWithAgentChecks(
      'answer',
      [],
      {
        agent_assertions: [{ label: 'Check', prompt: 'Verify.' }],
        agent_context: { include_prompt: true }
      },
      { judgeAgentAssertions, scenarioPrompt: 'What is the tag profile?' }
    );

    expect(judgeAgentAssertions.mock.calls[0][0].context).toEqual({
      scenario_prompt: 'What is the tag profile?'
    });
  });

  it('includes tool_sequence in context when include_tool_sequence is true', async () => {
    const judgeAgentAssertions = vi
      .fn()
      .mockResolvedValue([{ label: 'Check', pass: true, reason: 'ok' }]);

    await evaluateScenarioWithAgentChecks(
      'answer',
      ['get_tag_profile', 'search_tags'],
      {
        agent_assertions: [{ label: 'Check', prompt: 'Verify.' }],
        agent_context: { include_tool_sequence: true }
      },
      { judgeAgentAssertions }
    );

    expect(judgeAgentAssertions.mock.calls[0][0].context).toEqual({
      tool_sequence: ['get_tag_profile', 'search_tags']
    });
  });

  it('includes tool inputs in context when include_tool_inputs is true', async () => {
    const judgeAgentAssertions = vi
      .fn()
      .mockResolvedValue([{ label: 'Check', pass: true, reason: 'ok' }]);

    await evaluateScenarioWithAgentChecks(
      'answer',
      ['search_tags'],
      {
        agent_assertions: [{ label: 'Check', prompt: 'Verify.' }],
        agent_context: { include_tool_inputs: true }
      },
      {
        judgeAgentAssertions,
        toolCalls: [
          { name: 'search_tags', arguments: { query: 'TM5-BP2' }, duration: 1, timestamp: 'now' }
        ]
      }
    );

    expect(judgeAgentAssertions.mock.calls[0][0].context).toEqual({
      tool_inputs: [{ tool: 'search_tags', arguments: { query: 'TM5-BP2' } }]
    });
  });

  it('truncates each selected result and marks the evidence incomplete', async () => {
    const judgeAgentAssertions = vi
      .fn()
      .mockResolvedValue([{ label: 'Check', pass: true, reason: 'ok' }]);
    await evaluateScenarioWithAgentChecks(
      'answer',
      ['save'],
      {
        agent_assertions: [{ label: 'Check', prompt: 'Check result.' }],
        agent_context: {
          include_tool_outputs: true,
          tool_output_options: { tools: ['save'], max_chars_per_output: 10 }
        }
      },
      {
        judgeAgentAssertions,
        toolCalls: [{ name: 'save', arguments: {}, result: { value: '0123456789abcdef' } }]
      }
    );
    const context = judgeAgentAssertions.mock.calls[0][0].context;
    expect(context.tool_outputs[0]).toMatchObject({
      truncated: true,
      original_chars: expect.any(Number)
    });
    expect(context.tool_outputs_incomplete).toBe(true);
  });

  it('includes all tools by default and supports an exclude list', async () => {
    const judgeAgentAssertions = vi
      .fn()
      .mockResolvedValue([{ label: 'Check', pass: true, reason: 'ok' }]);
    await evaluateScenarioWithAgentChecks(
      'answer',
      ['save', 'read'],
      {
        agent_assertions: [{ label: 'Check', prompt: 'Check result.' }],
        agent_context: {
          include_tool_outputs: true,
          tool_output_options: { exclude_tools: ['read'] }
        }
      },
      {
        judgeAgentAssertions,
        toolCalls: [
          { name: 'save', arguments: {}, result: { id: 'one' } },
          { name: 'read', arguments: {}, result: { secret: true } }
        ]
      }
    );
    expect(
      judgeAgentAssertions.mock.calls[0][0].context.tool_outputs.map((entry) => entry.tool)
    ).toEqual(['save']);
  });

  it('keeps error results first within the total output budget', async () => {
    const judgeAgentAssertions = vi
      .fn()
      .mockResolvedValue([{ label: 'Check', pass: true, reason: 'ok' }]);
    await evaluateScenarioWithAgentChecks(
      'answer',
      ['read', 'save'],
      {
        agent_assertions: [{ label: 'Check', prompt: 'Check result.' }],
        agent_context: {
          include_tool_outputs: true,
          tool_output_options: { max_chars_total: 160, max_chars_per_output: 100 }
        }
      },
      {
        judgeAgentAssertions,
        toolCalls: [
          { name: 'read', arguments: {}, result: 'x'.repeat(60) },
          { name: 'save', arguments: {}, result: { error: 'failed' }, is_error: true }
        ]
      }
    );
    const outputs = judgeAgentAssertions.mock.calls[0][0].context.tool_outputs;
    expect(outputs.map((entry) => entry.tool)).toContain('save');
    expect(outputs.map((entry) => entry.tool)).not.toContain('read');
    expect(judgeAgentAssertions.mock.calls[0][0].context.tool_outputs_omitted).toEqual([1]);
  });

  it('does not send outputs when scenario-wide outputs are disabled', async () => {
    const judgeAgentAssertions = vi
      .fn()
      .mockResolvedValue([{ label: 'Check', pass: true, reason: 'ok' }]);
    await evaluateScenarioWithAgentChecks(
      'answer',
      ['save'],
      {
        agent_assertions: [{ label: 'Check', prompt: 'Check save.' }],
        agent_context: { tool_output_options: { tools: ['save'] } }
      },
      {
        judgeAgentAssertions,
        toolCalls: [{ name: 'save', arguments: {}, result: { id: 'one' } }]
      }
    );
    expect(judgeAgentAssertions.mock.calls[0][0].context).toBeUndefined();
  });

  it('keeps the whole output section within both character limits', async () => {
    const judgeAgentAssertions = vi
      .fn()
      .mockResolvedValue([{ label: 'Check', pass: true, reason: 'ok' }]);
    const run = async (limits: { max_chars_per_output?: number; max_chars_total?: number }) => {
      judgeAgentAssertions.mockClear();
      await evaluateScenarioWithAgentChecks(
        'answer',
        ['save'],
        {
          agent_assertions: [{ label: 'Check', prompt: 'Check result.' }],
          agent_context: { include_tool_outputs: true, tool_output_options: limits }
        },
        {
          judgeAgentAssertions,
          toolCalls: Array.from({ length: 12 }, () => ({
            name: 'save',
            arguments: {},
            result: { value: 'y'.repeat(200) }
          }))
        }
      );
      return judgeAgentAssertions.mock.calls[0][0].context;
    };
    const perOutput = await run({ max_chars_per_output: 10 });
    expect(perOutput.tool_outputs.every((entry) => entry.output.length <= 10)).toBe(true);
    const total = await run({ max_chars_total: 128 });
    const sectionLength = (context: Record<string, unknown>) =>
      JSON.stringify({
        tool_outputs: context.tool_outputs,
        tool_outputs_omitted: context.tool_outputs_omitted,
        tool_outputs_incomplete: context.tool_outputs_incomplete
      }).length;
    expect(sectionLength(total)).toBeLessThanOrEqual(128);
    expect(total.tool_outputs_incomplete).toBe(true);
    const smallest = await run({
      max_chars_total: DEFAULT_AGENT_TOOL_OUTPUT_LIMITS.minCharsTotal
    });
    expect(sectionLength(smallest)).toBeLessThanOrEqual(
      DEFAULT_AGENT_TOOL_OUTPUT_LIMITS.minCharsTotal
    );
  });

  describe('judge-visible tool output extraction', () => {
    const contextFor = async (
      result: unknown,
      tool_output_options?: { prefer?: 'structured' | 'text' }
    ) => {
      const judgeAgentAssertions = vi
        .fn()
        .mockResolvedValue([{ label: 'Check', pass: true, reason: 'ok' }]);
      await evaluateScenarioWithAgentChecks(
        'answer',
        ['save'],
        {
          agent_assertions: [{ label: 'Check', prompt: 'Check result.' }],
          agent_context: { include_tool_outputs: true, tool_output_options }
        },
        { judgeAgentAssertions, toolCalls: [{ name: 'save', arguments: {}, result }] }
      );
      return judgeAgentAssertions.mock.calls[0][0].context;
    };

    it('sends only the text of an MCP result, not its envelope metadata', async () => {
      const context = await contextFor({
        content: [{ type: 'text', text: 'saved' }],
        isError: false,
        _meta: { trace: 'internal' }
      });
      expect(context.tool_outputs[0].output).toBe('"saved"');
      expect(JSON.stringify(context)).not.toContain('internal');
    });

    it('never sends image data and reports an image-only result as unavailable', async () => {
      const context = await contextFor({
        content: [{ type: 'image', data: 'QUJD'.repeat(50), mimeType: 'image/png' }]
      });
      expect(context.tool_outputs[0]).toMatchObject({ unavailable: true });
      expect(context.tool_outputs[0].output).toBeUndefined();
      expect(JSON.stringify(context)).not.toContain('QUJD');
      expect(context.tool_outputs_incomplete).toBe(true);
    });

    it('drops non-text blocks next to text', async () => {
      const context = await contextFor({
        content: [
          { type: 'image', data: 'QUJD', mimeType: 'image/png' },
          { type: 'text', text: 'chart saved' }
        ]
      });
      expect(context.tool_outputs[0].output).toBe('"chart saved"');
    });

    it('falls back to the other format when the preferred one is empty', async () => {
      const structuredOnly = { structuredContent: { id: 'one' }, content: [] };
      const textOnly = { content: [{ type: 'text', text: 'plain' }] };
      expect((await contextFor(structuredOnly, { prefer: 'text' })).tool_outputs[0].output).toBe(
        '{"id":"one"}'
      );
      expect((await contextFor(textOnly, { prefer: 'structured' })).tool_outputs[0].output).toBe(
        '"plain"'
      );
    });

    it('keeps results that are not MCP envelopes', async () => {
      expect((await contextFor({ error: 'boom' })).tool_outputs[0].output).toBe('{"error":"boom"}');
    });
  });

  it('marks a judge check inconclusive when it cannot verify missing output', async () => {
    const judgeAgentAssertions = vi
      .fn()
      .mockResolvedValue([
        { label: 'Check', pass: false, inconclusive: true, reason: 'Tool output was unavailable.' }
      ]);
    const result = await evaluateScenarioWithAgentChecks(
      'answer',
      [],
      {
        agent_assertions: [{ label: 'Check', prompt: 'Verify result.' }],
        agent_context: { include_tool_outputs: true }
      },
      { judgeAgentAssertions, toolTelemetryAvailable: false }
    );
    expect(result.check_results[0]).toMatchObject({
      status: 'not_evaluated',
      metadata: { insufficient_tool_evidence: true }
    });
    expect(result.failures).toEqual([]);
  });

  it('includes both context fields when both flags are true', async () => {
    const judgeAgentAssertions = vi
      .fn()
      .mockResolvedValue([{ label: 'Check', pass: true, reason: 'ok' }]);

    await evaluateScenarioWithAgentChecks(
      'answer',
      ['get_tag_profile'],
      {
        agent_assertions: [{ label: 'Check', prompt: 'Verify.' }],
        agent_context: { include_prompt: true, include_tool_sequence: true }
      },
      { judgeAgentAssertions, scenarioPrompt: 'What is the tag profile?' }
    );

    expect(judgeAgentAssertions.mock.calls[0][0].context).toEqual({
      scenario_prompt: 'What is the tag profile?',
      tool_sequence: ['get_tag_profile']
    });
  });

  it('omits scenario_prompt from context when scenarioPrompt option not provided', async () => {
    const judgeAgentAssertions = vi
      .fn()
      .mockResolvedValue([{ label: 'Check', pass: true, reason: 'ok' }]);

    await evaluateScenarioWithAgentChecks(
      'answer',
      [],
      {
        agent_assertions: [{ label: 'Check', prompt: 'Verify.' }],
        agent_context: { include_prompt: true }
      },
      { judgeAgentAssertions }
    );

    expect(judgeAgentAssertions.mock.calls[0][0].context).toBeUndefined();
  });
});

describe('buildNotExecutedCheckResults', () => {
  it('includes deterministic and agent checks when a run aborts before evaluation completes', () => {
    const results = buildNotExecutedCheckResults({
      tool_constraints: { required_tools: ['search'], forbidden_tools: ['delete'] },
      tool_sequence: ['search', 'fetch'],
      response_assertions: [
        { type: 'contains', value: 'ok' },
        { type: 'jsonpath_exists', path: '$.data.id' }
      ],
      agent_assertions: [{ label: 'semantic', prompt: 'Check semantics.' }]
    });

    expect(results.map((result) => result.type)).toEqual([
      'forbidden_tool',
      'required_tool',
      'tool_sequence',
      'response_contains',
      'response_jsonpath_exists',
      'agent_check'
    ]);
    expect(results.every((result) => result.status === 'not_executed')).toBe(true);
  });

  it('preserves tool-constraint labels without evaluating against an empty tool sequence', () => {
    const results = buildNotExecutedCheckResults({
      tool_constraints: { forbidden_tools: ['delete'], required_tools: ['search'] }
    });

    expect(results).toEqual([
      {
        type: 'forbidden_tool',
        label: 'Forbidden tool · delete',
        status: 'not_executed',
        reason: undefined
      },
      {
        type: 'required_tool',
        label: 'Required tool · search',
        status: 'not_executed',
        reason: undefined
      }
    ]);
  });
});

describe('extractValues', () => {
  it('returns empty object when no rules are given', () => {
    expect(extractValues('some text')).toEqual({});
  });

  it('coerces a numeric capture group to a number', () => {
    const result = extractValues('price is 42 dollars', [
      { name: 'price', regex: 'price is (\\d+)' }
    ]);
    expect(result.price).toBe(42);
  });

  it('keeps a non-numeric capture group as a string', () => {
    const result = extractValues('status: active', [{ name: 'status', regex: 'status: (\\w+)' }]);
    expect(result.status).toBe('active');
  });

  it('coerces "true" to boolean true', () => {
    const result = extractValues('flag: true', [{ name: 'flag', regex: 'flag: (true|false)' }]);
    expect(result.flag).toBe(true);
  });

  it('coerces "false" to boolean false', () => {
    const result = extractValues('enabled: false', [
      { name: 'enabled', regex: 'enabled: (true|false)' }
    ]);
    expect(result.enabled).toBe(false);
  });

  it('returns null when the pattern does not match', () => {
    const result = extractValues('no match here', [{ name: 'price', regex: 'price: (\\d+)' }]);
    expect(result.price).toBeNull();
  });

  it('returns null for an invalid regex', () => {
    const result = extractValues('some text', [{ name: 'bad', regex: '[invalid(' }]);
    expect(result.bad).toBeNull();
  });

  it('prefers the named capture group "value" over positional', () => {
    const result = extractValues('result=99', [{ name: 'num', regex: 'result=(?<value>\\d+)' }]);
    expect(result.num).toBe(99);
  });

  it('handles multiple rules independently', () => {
    const text = 'count: 5, status: done';
    const result = extractValues(text, [
      { name: 'count', regex: 'count: (\\d+)' },
      { name: 'status', regex: 'status: (\\w+)' }
    ]);
    expect(result.count).toBe(5);
    expect(result.status).toBe('done');
  });
});

describe('judge error results', () => {
  const assertions = [{ label: 'Check', prompt: 'Verify' }];
  it('normalizes non-Error failures for shared semantic evaluation', () => {
    expect(toJudgeErrorResults(assertions, 'Unavailable')).toEqual([
      { label: 'Check', pass: false, reason: 'Agent check failed: Unavailable' }
    ]);
  });
  it('propagates cancellation instead of converting it to failed checks', () => {
    const error = createAbortError();
    expect(() => toJudgeErrorResults(assertions, error)).toThrow(error);
  });
});

describe('evaluateScenario — tool alternatives', () => {
  const rules = {
    tool_constraints: { required_tools: ['search | lookup'] },
    tool_sequence: ['auth', 'search | lookup']
  };

  it('passes when any alternative is used, in order', () => {
    const result = evaluateScenario('', ['auth', 'lookup'], rules);
    expect(result.pass).toBe(true);
    expect(result.check_results.map((check) => check.label)).toEqual([
      'Required tool · (search OR lookup)',
      'Tool sequence · auth -> (search OR lookup)'
    ]);
  });

  it('reports the alternative group when none is used', () => {
    const result = evaluateScenario('', ['auth'], rules);
    expect(result.failures).toEqual([
      'Required tool not used: (search OR lookup)',
      'Required tool in sequence not used: (search OR lookup)'
    ]);
  });

  it('reports order failures when an alternative appears too early', () => {
    const result = evaluateScenario('', ['search', 'auth'], rules);
    expect(result.failures).toContain(
      'Tool sequence order was not satisfied: auth -> (search OR lookup)'
    );
  });

  it('resolves aliases per alternative and drops duplicates', () => {
    expect(
      normalizeToolConstraintAliases(
        { tool_constraints: { required_tools: ['srv:search | search'] } },
        ['search']
      )?.tool_constraints?.required_tools
    ).toEqual(['search']);
  });

  it('labels skipped alternative checks the same way', () => {
    expect(buildNotExecutedCheckResults(rules).map((check) => check.label)).toEqual([
      'Required tool · (search OR lookup)',
      'Tool sequence · auth -> (search OR lookup)'
    ]);
  });
});

describe('evaluateScenarioWithAgentChecks — aliases', () => {
  it('evaluates resolved names but keeps authored names in check identities', async () => {
    const result = await evaluateScenarioWithAgentChecks(
      '',
      ['search'],
      {
        tool_constraints: { required_tools: ['MCPLab:search | lookup'] },
        tool_sequence: ['MCPLab:search'],
        tool_input_assertions: [{ type: 'contains', tool: 'MCPLab:search', value: 'paris' }]
      },
      {
        availableToolNames: ['search', 'lookup'],
        toolCalls: [{ name: 'search', arguments: { q: 'Paris' } }]
      }
    );
    expect(result.pass).toBe(true);
    expect(result.check_results.map((check) => check.label)).toEqual([
      'Required tool · (MCPLab:search OR lookup)',
      'Tool sequence · MCPLab:search',
      expect.stringContaining('MCPLab:search')
    ]);
    expect(result.check_results[2]?.metadata?.tool).toBe('MCPLab:search');
  });
});

describe('tool_output_assertions', () => {
  const output = {
    content: [{ type: 'text', text: 'Paris' }],
    structuredContent: { total: 5, ok: false }
  };
  const calls: ToolCall[] = [{ name: 'search', arguments: { query: 'London' }, result: output }];

  it('checks the full MCP response with all three assertion types', () => {
    const result = evaluateScenario(
      'ok',
      ['search'],
      {
        tool_output_assertions: [
          { type: 'contains', tool: 'search', value: 'PARIS' },
          { type: 'regex', tool: 'search', pattern: 'Par.s' },
          { type: 'jsonpath', tool: 'search', path: '$.structuredContent.total', equals: 5 },
          { type: 'jsonpath', tool: 'search', path: '$.structuredContent.ok', equals: false },
          { type: 'jsonpath', tool: 'search', path: '$.content[0].text' }
        ]
      },
      calls
    );
    expect(result.pass).toBe(true);
    expect(result.check_results).toHaveLength(5);
    expect(result.check_results[0]).toMatchObject({
      type: 'tool_output_contains',
      label: 'Tool output · search contains PARIS',
      status: 'passed',
      metadata: { matched_call_count: 1, observed_call_count: 1 }
    });
  });

  it('fails missing tools, missing outputs, and mismatches without checking input arguments', () => {
    const result = evaluateScenario(
      'ok',
      [],
      {
        tool_output_assertions: [
          { type: 'contains', tool: 'missing', value: 'Paris' },
          { type: 'jsonpath', tool: 'legacy', path: '$' },
          { type: 'contains', tool: 'search', value: 'London' }
        ]
      },
      [...calls, { name: 'legacy', arguments: {} }]
    );
    expect(result.failures).toEqual([
      'Tool output assertion failed: tool not used: missing',
      'Tool output assertion failed: output not available for legacy',
      'Tool output assertion failed: search output did not match (expected: contains London)'
    ]);
  });

  it('passes when a repeated call matches despite missing or unserializable earlier outputs', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    const result = evaluateScenario(
      'ok',
      [],
      { tool_output_assertions: [{ type: 'contains', tool: 'search', value: 'Paris' }] },
      [
        { name: 'search', arguments: {} },
        { name: 'search', arguments: {}, result: cyclic },
        ...calls
      ]
    );
    expect(result.pass).toBe(true);
    expect(result.check_results[0].metadata).toMatchObject({
      matched_call_count: 1,
      observed_call_count: 3
    });
  });

  it.each([
    [{ type: 'regex', tool: 'search', pattern: '[invalid(' }, 'invalid regex [invalid('],
    [{ type: 'jsonpath', tool: 'search', path: '$[?(@.x === )]' }, 'invalid JSONPath']
  ])('reports malformed expressions as failed checks', (assertion, message) => {
    const result = evaluateScenario(
      'ok',
      [],
      { tool_output_assertions: [assertion as never] },
      calls
    );
    expect(result.pass).toBe(false);
    expect(result.failures[0]).toContain(message);
  });

  it('preserves JSON null outputs and reports serialization errors', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(
      evaluateScenario(
        '',
        [],
        { tool_output_assertions: [{ type: 'contains', tool: 'search', value: 'null' }] },
        [{ name: 'search', arguments: {}, result: null }]
      ).pass
    ).toBe(true);
    expect(
      evaluateScenario(
        '',
        [],
        { tool_output_assertions: [{ type: 'regex', tool: 'search', pattern: 'Paris' }] },
        [{ name: 'search', arguments: {}, result: cyclic }]
      ).failures[0]
    ).toContain('could not serialize tool output');
  });

  it('resolves aliases while retaining authored names in result labels', async () => {
    const result = await evaluateScenarioWithAgentChecks(
      '',
      ['search'],
      { tool_output_assertions: [{ type: 'contains', tool: 'MCPLab:search', value: 'Paris' }] },
      { toolCalls: calls, availableToolNames: ['search'] }
    );
    expect(result.pass).toBe(true);
    expect(result.check_results[0]).toMatchObject({
      label: 'Tool output · MCPLab:search contains Paris',
      metadata: { tool: 'MCPLab:search' }
    });
  });

  it('includes output assertions in checks that were not executed', () => {
    expect(
      buildNotExecutedCheckResults({
        tool_output_assertions: [{ type: 'contains', tool: 'search', value: 'Paris' }]
      })
    ).toEqual([expect.objectContaining({ type: 'tool_output_contains', status: 'not_executed' })]);
  });
});
