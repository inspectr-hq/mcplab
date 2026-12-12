import { describe, expect, it } from 'vitest';
import {
  resourceConstraintsFromRuleEntries,
  resourceRuleEntriesFromEval,
  validateEvalResourceRules
} from './resource-checks.js';
import type { EvalRules } from './types.js';

const SKILL = 'skill://acme/issue-triage/SKILL.md';

describe('validateEvalResourceRules', () => {
  it('accepts valid rules and absent groups', () => {
    expect(() => validateEvalResourceRules(undefined)).not.toThrow();
    expect(() =>
      validateEvalResourceRules({
        resource_constraints: {
          required_resources: ['docs://a', { uri: 'docs://b', server: 's' }]
        },
        skill_constraints: { required_skills: [SKILL], forbidden_skills: [{ uri: SKILL }] }
      })
    ).not.toThrow();
  });

  it.each([
    [{ resource_constraints: [] }, 'resource_constraints must be an object'],
    [{ resource_constraints: { required: [] } }, 'unknown field(s): required'],
    [{ resource_constraints: { required_resources: 'docs://a' } }, 'must be an array'],
    [
      { resource_constraints: { required_resources: [' '] } },
      'required_resources[0] must be a URI'
    ],
    [
      { resource_constraints: { forbidden_resources: [{ uri: 'a', tool: 'x' }] } },
      'unknown field(s): tool'
    ],
    [
      { resource_constraints: { required_resources: [{ uri: 'a', server: '' }] } },
      '.server must be'
    ],
    [{ skill_constraints: { required_skills: ['skill://acme/routing.md'] } }, 'SKILL.md URI']
  ])('rejects %j', (rules, message) => {
    expect(() => validateEvalResourceRules(rules as unknown as EvalRules, 'Scenario "x"')).toThrow(
      message
    );
  });
});

describe('resource rule entries', () => {
  it('round-trips between eval rules and flat editor rules', () => {
    const rules: EvalRules = {
      resource_constraints: { required_resources: ['docs://a'], forbidden_resources: ['docs://b'] },
      skill_constraints: { required_skills: [{ uri: SKILL, server: 'tracker' }] }
    };
    const entries = resourceRuleEntriesFromEval(rules);
    expect(entries).toEqual([
      { type: 'forbidden_resource', value: 'docs://b' },
      { type: 'required_resource', value: 'docs://a' },
      { type: 'required_skill', value: SKILL, server: 'tracker' }
    ]);
    expect(resourceConstraintsFromRuleEntries(entries)).toEqual(rules);
  });

  it('ignores other rule types and blank URIs', () => {
    expect(
      resourceConstraintsFromRuleEntries([
        { type: 'required_tool', value: 'search' },
        { type: 'required_resource', value: '  ' },
        { type: 'forbidden_skill', value: ` ${SKILL} `, server: ' ' }
      ])
    ).toEqual({ skill_constraints: { forbidden_skills: [SKILL] } });
  });
});
