import { describe, expect, it } from 'vitest';
import { buildJudgeBatchPayload } from './judge.js';

describe('buildJudgeBatchPayload tool output context', () => {
  it('limits tool outputs to the names requested by each assertion', () => {
    const payload = buildJudgeBatchPayload(
      'done',
      [
        { label: 'Save', prompt: 'Check the save.', context: { tool_outputs: ['save'] } },
        { label: 'Identity', prompt: 'Check identity.', context: { tool_outputs: ['whoami'] } }
      ],
      {
        tool_outputs: [
          { index: 1, tool: 'save', is_error: false, output: '{"id":"a"}' },
          { index: 2, tool: 'whoami', is_error: false, output: '{"name":"Ada"}' }
        ]
      }
    );

    expect(payload.checks[0].context?.tool_outputs.map((entry) => entry.tool)).toEqual(['save']);
    expect(payload.checks[1].context?.tool_outputs.map((entry) => entry.tool)).toEqual(['whoami']);
  });
});
