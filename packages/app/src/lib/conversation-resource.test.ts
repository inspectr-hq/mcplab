import { describe, expect, it } from 'vitest';
import type { ConversationItem } from '@/types/eval';
import { resourceKindLabel, resourceRowInfoByItemId } from './conversation-resource';

const conversation: ConversationItem[] = [
  {
    id: 'c1',
    kind: 'tool_call',
    toolName: 'read_mcp_resource',
    text: '{"server":"tm","uri":"skill://tm/tag-search/SKILL.md"}'
  },
  { id: 'r1', kind: 'tool_result', toolName: 'read_mcp_resource', ok: true, text: '# Tag search' },
  {
    id: 'c2',
    kind: 'tool_call',
    toolName: 'read_mcp_resource',
    text: '{"server":"tm","uri":"docs://guide"}'
  },
  { id: 'c3', kind: 'tool_call', toolName: 'list_mcp_resources', text: '{}' },
  { id: 'c4', kind: 'tool_call', toolName: 'search_tags', text: '{"query":"a"}' }
];

describe('resourceRowInfoByItemId', () => {
  const info = resourceRowInfoByItemId(conversation);

  it('names a skill read after the skill and pairs the result with its call', () => {
    expect(info.get('c1')).toEqual({ kind: 'skill', label: 'tag-search', server: 'tm' });
    expect(info.get('r1')).toEqual(info.get('c1'));
  });

  it('labels other reads by URI and list calls by server', () => {
    expect(info.get('c2')).toMatchObject({ kind: 'resource', label: 'docs://guide' });
    expect(info.get('c3')).toEqual({
      kind: 'resource_list',
      label: 'All servers',
      server: undefined
    });
  });

  it('ignores regular tool calls', () => {
    expect(info.has('c4')).toBe(false);
  });

  it('falls back when the arguments cannot be parsed', () => {
    const fallback = resourceRowInfoByItemId([
      { id: 'x', kind: 'tool_call', toolName: 'read_mcp_resource', text: 'not json' }
    ]);
    expect(fallback.get('x')).toMatchObject({ kind: 'resource', label: 'read_mcp_resource' });
  });
});

describe('resourceKindLabel', () => {
  it('returns a readable label per kind', () => {
    expect(resourceKindLabel('skill')).toBe('Skill');
    expect(resourceKindLabel('resource_list')).toBe('Resource list');
  });
});
