import { describe, expect, it } from 'vitest';
import { isAddableResourceUri, isResourceRuleType } from './resource-rules';

describe('resource rules', () => {
  it('recognizes the four resource and skill rule types', () => {
    expect(isResourceRuleType('required_resource')).toBe(true);
    expect(isResourceRuleType('forbidden_skill')).toBe(true);
    expect(isResourceRuleType('required_tool')).toBe(false);
  });

  it('accepts one URI and requires SKILL.md for skills', () => {
    expect(isAddableResourceUri('required_resource', ' docs://guide.md ')).toBe(true);
    expect(isAddableResourceUri('required_resource', 'docs://a b')).toBe(false);
    expect(isAddableResourceUri('forbidden_resource', '  ')).toBe(false);
    expect(isAddableResourceUri('required_skill', 'skill://acme/triage/SKILL.md')).toBe(true);
    expect(isAddableResourceUri('forbidden_skill', 'skill://triage/routing.md')).toBe(false);
  });
});
