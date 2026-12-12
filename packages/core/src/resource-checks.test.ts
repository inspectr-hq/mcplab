import { describe, expect, it } from 'vitest';
import {
  buildResourceCheckResults,
  evaluateResourceChecks,
  formatResourceCheckLabel
} from './resource-checks.js';
import type { EvalRules, ResourceAccess } from './types.js';

const SKILL = 'skill://issue-triage/SKILL.md';
const NAMESPACED_SKILL = 'skill://acme/issue-triage/SKILL.md';
const ROUTING = 'skill://issue-triage/routing.md';

const read = (overrides: Partial<ResourceAccess> = {}): ResourceAccess => ({
  server: 'tracker',
  method: 'resources/read',
  uri: SKILL,
  ok: true,
  contents: 1,
  has_text: true,
  ...overrides
});

const skillRules = (ref: any = SKILL): EvalRules => ({
  skill_constraints: { required_skills: [ref] }
});
const resourceRules = (ref: any = ROUTING): EvalRules => ({
  resource_constraints: { required_resources: [ref] }
});

describe('formatResourceCheckLabel', () => {
  it('names the kind, URI and optional server', () => {
    expect(formatResourceCheckLabel('required_resource', ROUTING)).toBe(
      `Required resource · ${ROUTING}`
    );
    expect(formatResourceCheckLabel('required_skill', { uri: SKILL, server: 'tracker' })).toBe(
      `Required skill · ${SKILL} (tracker)`
    );
  });
});

describe('buildResourceCheckResults', () => {
  it('reports every requirement with the requested status', () => {
    const rules: EvalRules = {
      ...resourceRules(),
      ...skillRules({ uri: SKILL, server: 'tracker' })
    };
    expect(buildResourceCheckResults(rules, 'not_executed')).toEqual([
      {
        type: 'required_resource',
        label: `Required resource · ${ROUTING}`,
        status: 'not_executed',
        metadata: { uri: ROUTING }
      },
      {
        type: 'required_skill',
        label: `Required skill · ${SKILL} (tracker)`,
        status: 'not_executed',
        metadata: { uri: SKILL, server: 'tracker' }
      }
    ]);
    expect(buildResourceCheckResults(undefined, 'not_executed')).toEqual([]);
  });
});

describe('evaluateResourceChecks', () => {
  const servers = ['tracker', 'docs'];

  it('reports requirements as not evaluated without telemetry', () => {
    const { failures, check_results } = evaluateResourceChecks(skillRules(), undefined, servers);
    expect(failures).toEqual([]);
    expect(check_results).toEqual([
      expect.objectContaining({ type: 'required_skill', status: 'not_evaluated' })
    ]);
  });

  it('fails an observed run without reads', () => {
    const { failures, check_results } = evaluateResourceChecks(skillRules(), [], servers);
    expect(failures).toEqual([`Required skill not read: ${SKILL}`]);
    expect(check_results[0]).toMatchObject({
      status: 'failed',
      metadata: { uri: SKILL, attempts: 0 }
    });
  });

  it('does not count discovery as a read', () => {
    const accesses: ResourceAccess[] = [
      { server: 'tracker', method: 'resources/list', ok: true },
      { server: 'tracker', method: 'resources/list', via: 'tool', ok: true }
    ];
    expect(evaluateResourceChecks(skillRules(), accesses, servers).check_results[0].status).toBe(
      'failed'
    );
  });

  it('passes after a failed read is retried successfully', () => {
    const accesses = [read({ ok: false, error: 'timeout', contents: undefined }), read()];
    expect(evaluateResourceChecks(skillRules(), accesses, servers).check_results[0]).toEqual({
      type: 'required_skill',
      label: `Required skill · ${SKILL}`,
      status: 'passed',
      metadata: {
        uri: SKILL,
        evidence: { server: 'tracker', method: 'resources/read' }
      }
    });
  });

  it('explains a read that only failed', () => {
    const accesses = [read({ ok: false, error: 'not found', contents: undefined })];
    expect(evaluateResourceChecks(skillRules(), accesses, servers).failures).toEqual([
      `Required skill read failed: ${SKILL} (not found)`
    ]);
  });

  it('requires nonempty text for skills but any content for resources', () => {
    const binary = [read({ uri: ROUTING, has_text: false }), read({ has_text: false })];
    const rules = { ...resourceRules(), ...skillRules() };
    const { check_results, failures } = evaluateResourceChecks(rules, binary, servers);
    expect(check_results.map((check) => check.status)).toEqual(['passed', 'failed']);
    expect(failures).toEqual([`Required skill instructions had no text: ${SKILL}`]);
    expect(
      evaluateResourceChecks(resourceRules(), [read({ uri: ROUTING, contents: 0 })], servers)
        .failures
    ).toEqual([`Required resource returned no content: ${ROUTING}`]);
  });

  it('matches exact URIs, including namespaced skills', () => {
    expect(
      evaluateResourceChecks(skillRules(NAMESPACED_SKILL), [read()], servers).check_results[0]
        .status
    ).toBe('failed');
    expect(
      evaluateResourceChecks(
        skillRules(NAMESPACED_SKILL),
        [read({ uri: NAMESPACED_SKILL })],
        servers
      ).check_results[0].status
    ).toBe('passed');
  });

  it('keeps identical URIs on different servers apart when qualified', () => {
    const fromDocs = [read({ server: 'docs' })];
    expect(
      evaluateResourceChecks(skillRules({ uri: SKILL, server: 'tracker' }), fromDocs, servers)
        .check_results[0].status
    ).toBe('failed');
    expect(
      evaluateResourceChecks(skillRules({ uri: SKILL, server: 'docs' }), fromDocs, servers)
        .check_results[0].status
    ).toBe('passed');
  });

  it('lets an unqualified URI match only servers selected for the scenario', () => {
    expect(
      evaluateResourceChecks(skillRules(), [read({ server: 'docs' })], servers).failures
    ).toEqual([]);
    expect(
      evaluateResourceChecks(skillRules(), [read({ server: 'other' })], servers).check_results[0]
        .status
    ).toBe('failed');
  });

  it('records server resource tool reads as evidence', () => {
    expect(
      evaluateResourceChecks(skillRules(), [read({ via: 'tool' })], servers).check_results[0]
        .metadata
    ).toEqual({
      uri: SKILL,
      evidence: { server: 'tracker', method: 'resources/read', via: 'tool' }
    });
  });

  describe('forbidden entries', () => {
    const OTHER_SKILL = 'skill://billing/SKILL.md';
    const forbidden: EvalRules = {
      resource_constraints: { forbidden_resources: [ROUTING] },
      skill_constraints: { forbidden_skills: [{ uri: OTHER_SKILL, server: 'tracker' }] }
    };

    it('passes when the forbidden entries were never read, even if listed', () => {
      const accesses: ResourceAccess[] = [
        { server: 'tracker', method: 'resources/list', ok: true },
        read()
      ];
      const { failures, check_results } = evaluateResourceChecks(forbidden, accesses, servers);
      expect(failures).toEqual([]);
      expect(check_results).toEqual([
        {
          type: 'forbidden_resource',
          label: `Forbidden resource · ${ROUTING}`,
          status: 'passed',
          metadata: { uri: ROUTING }
        },
        {
          type: 'forbidden_skill',
          label: `Forbidden skill · ${OTHER_SKILL} (tracker)`,
          status: 'passed',
          metadata: { uri: OTHER_SKILL, server: 'tracker' }
        }
      ]);
    });

    it('fails on any read request, including a failed one, with evidence', () => {
      const accesses = [
        read({ uri: OTHER_SKILL, ok: false, error: 'denied', contents: undefined, via: 'tool' }),
        read({ uri: OTHER_SKILL })
      ];
      const { failures, check_results } = evaluateResourceChecks(forbidden, accesses, servers);
      expect(failures).toEqual([`Forbidden skill read: ${OTHER_SKILL}`]);
      expect(check_results[1]).toMatchObject({
        type: 'forbidden_skill',
        status: 'failed',
        metadata: {
          uri: OTHER_SKILL,
          attempts: 2,
          evidence: { server: 'tracker', method: 'resources/read', via: 'tool' }
        }
      });
    });

    it('respects the server qualifier', () => {
      const fromDocs = [read({ uri: OTHER_SKILL, server: 'docs' })];
      expect(evaluateResourceChecks(forbidden, fromDocs, servers).failures).toEqual([]);
    });

    it('orders forbidden before required checks, like tool constraints', () => {
      const rules: EvalRules = {
        skill_constraints: { required_skills: [SKILL], forbidden_skills: [OTHER_SKILL] }
      };
      expect(buildResourceCheckResults(rules, 'not_executed').map((check) => check.type)).toEqual([
        'forbidden_skill',
        'required_skill'
      ]);
    });

    it('reports forbidden entries as unavailable without telemetry', () => {
      const [check] = evaluateResourceChecks(forbidden, undefined, servers).check_results;
      expect(check).toMatchObject({
        status: 'not_evaluated',
        reason: 'Resource read telemetry is not available for this execution source.'
      });
    });
  });
});
