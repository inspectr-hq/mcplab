import { describe, expect, it } from 'vitest';
import {
  collectResourceSuggestions,
  isAddableResourceUri,
  isResourceRuleType
} from './resource-rules';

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

describe('collectResourceSuggestions', () => {
  const resource = (uri: string) => ({ uri, name: uri });
  const catalog = (uris: string[]) => ({
    resources: { status: 'ready' as const, items: uris.map(resource) },
    resourceTemplates: { status: 'ready' as const, items: [] },
    prompts: { status: 'unsupported' as const }
  });

  it('lists resources without manifests and skills by their SKILL.md URI', () => {
    expect(
      collectResourceSuggestions([
        catalog([
          'skill://issue-triage/SKILL.md',
          'skill://issue-triage/_manifest',
          'skill://issue-triage/routing.md'
        ]),
        catalog(['docs://guide.md', 'skill://issue-triage/routing.md']),
        undefined
      ])
    ).toEqual({
      resources: [
        'docs://guide.md',
        'skill://issue-triage/routing.md',
        'skill://issue-triage/SKILL.md'
      ],
      skills: ['skill://issue-triage/SKILL.md']
    });
  });

  it('ignores catalogs whose resource listing is unavailable', () => {
    expect(
      collectResourceSuggestions([
        {
          resources: { status: 'error', message: 'down' },
          resourceTemplates: { status: 'unsupported' },
          prompts: { status: 'unsupported' }
        }
      ])
    ).toEqual({ resources: [], skills: [] });
  });
});
