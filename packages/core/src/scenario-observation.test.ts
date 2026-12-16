import { describe, expect, it } from 'vitest';
import { deriveRunOutcome, evaluateScenarioObservation } from './scenario-observation.js';
import { buildNotExecutedCheckResults } from './eval.js';

describe('evaluateScenarioObservation', () => {
  it('marks tool checks not evaluated when telemetry is absent for a normal run', async () => {
    const result = await evaluateScenarioObservation({
      scenario: {
        id: 'external-search',
        servers: ['search'],
        prompt: 'Find Antwerp',
        eval: {
          tool_constraints: { required_tools: ['search'] },
          response_assertions: [{ type: 'contains', value: 'Antwerp' }]
        }
      },
      observation: {
        finalText: 'Antwerp is in Belgium.',
        startedAt: '2026-09-08T10:00:00.000Z',
        completedAt: '2026-09-08T10:00:01.000Z',
        executionSource: 'mcplab',
        client: 'claude'
      }
    });

    expect(result.outcome).toBe('incomplete');
    expect(result.pass).toBe(false);
    expect(result.check_results).toEqual([
      expect.objectContaining({ type: 'response_contains', status: 'passed' }),
      expect.objectContaining({ type: 'required_tool', status: 'not_executed' })
    ]);
  });

  it('marks unsupported Rover tool checks not evaluated and still passes', async () => {
    const result = await evaluateScenarioObservation({
      scenario: {
        id: 'browser-search',
        servers: ['search'],
        prompt: 'Find Antwerp',
        eval: {
          tool_constraints: { required_tools: ['search'] },
          response_assertions: [{ type: 'contains', value: 'Antwerp' }]
        }
      },
      observation: {
        finalText: 'Antwerp is in Belgium.',
        startedAt: '2026-09-08T10:00:00.000Z',
        completedAt: '2026-09-08T10:00:01.000Z',
        executionSource: 'rover',
        client: 'trendminer'
      }
    });

    expect(result.outcome).toBe('passed');
    expect(result.pass).toBe(true);
    expect(result.check_results).toEqual([
      expect.objectContaining({ type: 'response_contains', status: 'passed' }),
      expect.objectContaining({
        type: 'required_tool',
        status: 'not_evaluated',
        reason: expect.stringContaining('Tool telemetry')
      })
    ]);
  });

  it('marks agent checks with insufficient tool evidence inconclusive and the run incomplete', async () => {
    const result = await evaluateScenarioObservation({
      scenario: {
        id: 'tool-output-evidence',
        servers: ['workspace'],
        prompt: 'Save an item and report its identifier.',
        eval: {
          agent_assertions: [
            { label: 'Reports identifier', prompt: 'Does the answer report the ID?' }
          ],
          agent_context: { include_tool_outputs: true }
        }
      },
      observation: {
        finalText: 'Saved successfully.',
        toolCalls: [],
        startedAt: '2026-09-08T10:00:00.000Z',
        completedAt: '2026-09-08T10:00:01.000Z',
        executionSource: 'mcplab'
      },
      judgeAgentAssertions: async () => [
        {
          label: 'Reports identifier',
          pass: false,
          inconclusive: true,
          reason: 'No tool result was available.',
          metadata: { insufficient_tool_evidence: true }
        }
      ]
    });

    expect(result.outcome).toBe('incomplete');
    expect(result.pass).toBe(false);
    expect(result.check_results).toEqual([
      expect.objectContaining({ type: 'agent_check', status: 'not_evaluated' })
    ]);
  });

  it('evaluates an observed empty tool sequence as a failure', async () => {
    const result = await evaluateScenarioObservation({
      scenario: {
        id: 'observed-search',
        servers: ['search'],
        prompt: 'Find Antwerp',
        eval: { tool_constraints: { required_tools: ['search'] } }
      },
      observation: {
        finalText: 'No tools used.',
        toolCalls: [],
        startedAt: '2026-09-08T10:00:00.000Z',
        completedAt: '2026-09-08T10:00:01.000Z',
        executionSource: 'mcplab'
      }
    });

    expect(result.outcome).toBe('failed');
    expect(result.check_results?.[0]?.status).toBe('failed');
  });

  describe('resource and skill checks', () => {
    const SKILL = 'skill://issue-triage/SKILL.md';
    const scenario = {
      id: 'triage',
      servers: ['tracker'],
      prompt: 'Triage the issue',
      eval: {
        skill_constraints: { required_skills: [SKILL] },
        response_assertions: [{ type: 'contains' as const, value: 'routed' }]
      }
    };
    const timing = {
      startedAt: '2026-09-08T10:00:00.000Z',
      completedAt: '2026-09-08T10:00:01.000Z'
    };
    const skillRead = {
      server: 'tracker',
      method: 'resources/read' as const,
      uri: SKILL,
      ok: true,
      contents: 1,
      has_text: true
    };

    it('passes when the observed run read the skill instructions', async () => {
      const result = await evaluateScenarioObservation({
        scenario,
        observation: {
          finalText: 'Issue routed.',
          toolCalls: [],
          resourceAccesses: [skillRead],
          executionSource: 'mcplab',
          ...timing
        }
      });
      expect(result.outcome).toBe('passed');
      expect(result.check_results).toContainEqual(
        expect.objectContaining({ type: 'required_skill', status: 'passed' })
      );
    });

    it('fails an observed run that never read the skill', async () => {
      const result = await evaluateScenarioObservation({
        scenario,
        observation: {
          finalText: 'Issue routed.',
          toolCalls: [],
          resourceAccesses: [],
          executionSource: 'mcplab',
          ...timing
        }
      });
      expect(result.outcome).toBe('failed');
      expect(result.failures).toEqual([`Required skill not read: ${SKILL}`]);
    });

    it('leaves an unobservable read not evaluated without affecting the outcome', async () => {
      const result = await evaluateScenarioObservation({
        scenario: {
          ...scenario,
          eval: {
            ...scenario.eval,
            skill_constraints: {
              required_skills: [SKILL],
              forbidden_skills: ['skill://billing/SKILL.md']
            }
          }
        },
        observation: { finalText: 'Issue routed.', executionSource: 'rover', ...timing }
      });
      expect(result.outcome).toBe('passed');
      expect(result.pass).toBe(true);
      expect(result.check_results).toContainEqual(
        expect.objectContaining({ type: 'forbidden_skill', status: 'not_evaluated' })
      );
      expect(result.check_results).toContainEqual(
        expect.objectContaining({
          type: 'required_skill',
          status: 'not_evaluated',
          reason: expect.stringContaining('Resource read telemetry')
        })
      );
    });

    it('reports another failing check over an unavailable read', async () => {
      const result = await evaluateScenarioObservation({
        scenario,
        observation: { finalText: 'Nothing done.', executionSource: 'rover', ...timing }
      });
      expect(result.outcome).toBe('failed');
    });

    it('keeps a passing read isolated to its own run', async () => {
      const [withRead, withoutRead] = await Promise.all([
        evaluateScenarioObservation({
          scenario,
          observation: {
            finalText: 'Issue routed.',
            resourceAccesses: [skillRead],
            executionSource: 'mcplab',
            ...timing
          }
        }),
        evaluateScenarioObservation({
          scenario,
          runIndex: 1,
          observation: {
            finalText: 'Issue routed.',
            resourceAccesses: [],
            executionSource: 'mcplab',
            ...timing
          }
        })
      ]);
      expect([withRead.outcome, withoutRead.outcome]).toEqual(['passed', 'failed']);
    });

    it('lists the checks as not executed when the run ends before evaluation', () => {
      const checks = buildNotExecutedCheckResults(scenario.eval);
      expect(checks).toContainEqual(
        expect.objectContaining({ type: 'required_skill', status: 'not_executed' })
      );
      expect(deriveRunOutcome({ pass: false, check_results: checks })).toBe('incomplete');
    });

    it('derives persisted outcomes without special-casing unavailable reads', () => {
      expect(
        deriveRunOutcome({
          pass: true,
          check_results: [
            { type: 'response_contains', label: 'x', status: 'passed' },
            { type: 'required_resource', label: 'y', status: 'not_evaluated' }
          ]
        })
      ).toBe('passed');
      expect(
        deriveRunOutcome({
          pass: true,
          check_results: [{ type: 'required_tool', label: 'z', status: 'not_evaluated' }]
        })
      ).toBe('passed');
    });
  });
});
