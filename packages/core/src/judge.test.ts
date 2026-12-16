import { describe, expect, it } from 'vitest';
import { buildJudgeBatchPayload } from './judge.js';

describe('buildJudgeBatchPayload tool output context', () => {
  it('shares scenario tool outputs across checks', () => {
    const outputs = [
      { index: 1, tool: 'save', is_error: false, output: '{"id":"a"}' },
      { index: 2, tool: 'whoami', is_error: false, output: '{"name":"Ada"}' }
    ];
    const payload = buildJudgeBatchPayload(
      'done',
      [
        { label: 'Save', prompt: 'Check the save.' },
        { label: 'Identity', prompt: 'Check identity.' }
      ],
      { tool_outputs: outputs }
    );

    expect(payload.context?.tool_outputs).toEqual(outputs);
    expect(payload.checks).toEqual([
      { id: 'agent-check-1', label: 'Save', prompt: 'Check the save.' },
      { id: 'agent-check-2', label: 'Identity', prompt: 'Check identity.' }
    ]);
  });
});
