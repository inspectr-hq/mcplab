import type { ConversationItem } from '@/types/eval';

const READ_RESOURCE_TOOL = 'read_mcp_resource';
const LIST_RESOURCES_TOOL = 'list_mcp_resources';

export interface ResourceRowInfo {
  kind: 'skill' | 'resource' | 'resource_list';
  /** What the agent loaded: the skill name, the resource URI, or the server being listed. */
  label: string;
  server?: string;
}

export function resourceKindLabel(kind: ResourceRowInfo['kind']): string {
  if (kind === 'skill') return 'Skill';
  return kind === 'resource_list' ? 'Resource list' : 'Resource';
}

function parseArguments(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function describeCall(toolName: string, args: Record<string, unknown>): ResourceRowInfo | null {
  const server = typeof args.server === 'string' ? args.server : undefined;
  if (toolName === LIST_RESOURCES_TOOL) {
    return { kind: 'resource_list', label: server ?? 'All servers', server };
  }
  if (toolName !== READ_RESOURCE_TOOL) return null;
  const uri = typeof args.uri === 'string' ? args.uri : '';
  const skillName = /([^/]+)\/SKILL\.md$/i.exec(uri)?.[1];
  if (skillName) return { kind: 'skill', label: skillName, server };
  return { kind: 'resource', label: uri || READ_RESOURCE_TOOL, server };
}

/**
 * Finds the conversation rows that are resource or skill reads, keyed by item id. A result row
 * has no arguments of its own, so it takes its description from the call before it.
 */
export function resourceRowInfoByItemId(
  conversation: ConversationItem[]
): Map<string, ResourceRowInfo> {
  const byId = new Map<string, ResourceRowInfo>();
  const lastCallByTool = new Map<string, ResourceRowInfo>();
  for (const item of conversation) {
    if (!item.toolName) continue;
    if (item.kind === 'tool_call') {
      const info = describeCall(item.toolName, parseArguments(item.text));
      if (!info) continue;
      byId.set(item.id, info);
      lastCallByTool.set(item.toolName, info);
    } else if (item.kind === 'tool_result') {
      const info =
        lastCallByTool.get(item.toolName) ?? describeCall(item.toolName, {}) ?? undefined;
      if (info) byId.set(item.id, info);
    }
  }
  return byId;
}
