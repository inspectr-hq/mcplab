import { isAbortError } from './abort.js';
import type { McpClientManager, McpResourceContent } from './mcp.js';
import {
  getMcpResourceToolAccess,
  MCP_LIST_RESOURCES_TOOL,
  MCP_READ_RESOURCE_TOOL,
  parseMcpResourceToolRead
} from './mcp-resource-tools.js';
import type { EvalRules, ResourceAccess, ToolDef } from './types.js';

export const SCENARIO_LIST_RESOURCES_ACTION = 'list_mcp_resources';
export const SCENARIO_READ_RESOURCE_ACTION = 'read_mcp_resource';
/** Trace and progress label for actions MCPLab serves itself rather than an MCP server. */
export const SCENARIO_RESOURCE_ACTION_SERVER = 'mcplab';

const MAX_LISTED_ITEMS = 200;

/** Resource actions are offered only to scenarios that check resource or skill reads. */
export function scenarioDeclaresResourceChecks(rules: EvalRules | undefined): boolean {
  return Boolean(
    rules?.resource_constraints?.required_resources?.length ||
    rules?.resource_constraints?.forbidden_resources?.length ||
    rules?.skill_constraints?.required_skills?.length ||
    rules?.skill_constraints?.forbidden_skills?.length
  );
}

export function isScenarioResourceAction(name: string): boolean {
  return name === SCENARIO_LIST_RESOURCES_ACTION || name === SCENARIO_READ_RESOURCE_ACTION;
}

/** Read-only list and read actions for the selected servers that advertise MCP resources. */
export function createScenarioResourceActions(servers: string[]): ToolDef[] {
  if (!servers.length) return [];
  const server = { type: 'string', enum: servers, description: 'MCP server name' };
  const annotations = { readOnlyHint: true };
  return [
    {
      name: SCENARIO_LIST_RESOURCES_ACTION,
      description:
        'List the resources (documents, instructions, reference data) and resource templates the MCP servers expose.',
      inputSchema: {
        type: 'object',
        properties: { server },
        additionalProperties: false
      },
      annotations
    },
    {
      name: SCENARIO_READ_RESOURCE_ACTION,
      description:
        'Read one MCP resource by URI. Binary content is reported by type and size only.',
      inputSchema: {
        type: 'object',
        properties: { server, uri: { type: 'string' } },
        required: ['server', 'uri'],
        additionalProperties: false
      },
      annotations
    }
  ];
}

/** Servers an action call touches, so their request headers can be resolved up front. */
export function scenarioResourceActionServers(args: unknown, servers: string[]): string[] {
  const requested = argument(args, 'server');
  return typeof requested === 'string' && servers.includes(requested) ? [requested] : servers;
}

export interface ScenarioResourceActionContext {
  mcp: McpClientManager;
  servers: string[];
  requestHeadersFor: (server: string) => Record<string, string> | undefined;
  signal?: AbortSignal;
}

export interface ScenarioResourceActionOutcome {
  ok: boolean;
  result: unknown;
  accesses: ResourceAccess[];
}

export async function executeScenarioResourceAction(
  name: string,
  args: unknown,
  context: ScenarioResourceActionContext
): Promise<ScenarioResourceActionOutcome> {
  const { mcp, servers, requestHeadersFor, signal } = context;
  const requested = argument(args, 'server');
  if (requested !== undefined && (typeof requested !== 'string' || !servers.includes(requested))) {
    return {
      ok: false,
      result: {
        error: `Unknown server '${String(requested)}'. Choose one of: ${servers.join(', ')}`
      },
      accesses: []
    };
  }

  if (name === SCENARIO_LIST_RESOURCES_ACTION) {
    const accesses: ResourceAccess[] = [];
    const resources = [];
    const resourceTemplates = [];
    for (const server of requested ? [requested] : servers) {
      const headers = requestHeadersFor(server);
      try {
        const [listed, templates] = await Promise.all([
          mcp.listResources(server, signal, headers),
          mcp.listResourceTemplates(server, signal, headers)
        ]);
        resources.push(...listed.map((resource) => ({ server, ...resource })));
        resourceTemplates.push(...templates.map((template) => ({ server, ...template })));
        accesses.push({ server, method: 'resources/list', ok: true });
      } catch (error) {
        if (signal?.aborted || isAbortError(error)) throw error;
        accesses.push({ server, method: 'resources/list', ok: false, error: message(error) });
      }
    }
    const failed = accesses.filter((access) => !access.ok);
    return {
      ok: failed.length < accesses.length,
      result: {
        resources: resources.slice(0, MAX_LISTED_ITEMS),
        resourceTemplates: resourceTemplates.slice(0, MAX_LISTED_ITEMS),
        total: resources.length + resourceTemplates.length,
        ...(failed.length ? { errors: failed.map(({ server, error }) => ({ server, error })) } : {})
      },
      accesses
    };
  }

  if (name !== SCENARIO_READ_RESOURCE_ACTION) {
    return { ok: false, result: { error: `Unknown resource action: ${name}` }, accesses: [] };
  }
  const uri = argument(args, 'uri');
  if (typeof requested !== 'string')
    return { ok: false, result: { error: 'server is required' }, accesses: [] };
  if (typeof uri !== 'string' || !uri)
    return { ok: false, result: { error: 'uri is required' }, accesses: [] };
  try {
    const contents = await mcp.readResource(requested, uri, signal, requestHeadersFor(requested));
    return {
      ok: true,
      result: { server: requested, contents },
      accesses: [readAccess(requested, uri, contents)]
    };
  } catch (error) {
    if (signal?.aborted || isAbortError(error)) throw error;
    const reason = message(error);
    return {
      ok: false,
      result: { error: reason },
      accesses: [{ server: requested, method: 'resources/read', uri, ok: false, error: reason }]
    };
  }
}

/**
 * Accesses for an action call that was requested but could not run (for example because its
 * request headers failed to resolve). Recording them keeps forbidden-read and required-read
 * checks honest: the request still happened. Calls with invalid arguments record nothing,
 * exactly as when they run.
 */
export function failedScenarioResourceAccesses(
  name: string,
  args: unknown,
  servers: string[],
  error: string
): ResourceAccess[] {
  const requested = argument(args, 'server');
  if (requested !== undefined && (typeof requested !== 'string' || !servers.includes(requested)))
    return [];
  if (name === SCENARIO_LIST_RESOURCES_ACTION)
    return scenarioResourceActionServers(args, servers).map((server) => ({
      server,
      method: 'resources/list',
      ok: false,
      error
    }));
  const uri = argument(args, 'uri');
  if (name !== SCENARIO_READ_RESOURCE_ACTION || typeof requested !== 'string') return [];
  if (typeof uri !== 'string' || !uri) return [];
  return [{ server: requested, method: 'resources/read', uri, ok: false, error }];
}

/**
 * Records a call to a compatible server-provided `list_resources` / `read_resource` tool as a
 * resource access. Returns undefined for any other tool.
 */
export function observeServerResourceTool(
  server: string,
  serverTools: ToolDef[],
  call: { name: string; arguments: unknown },
  outcome: { ok: true; result: unknown } | { ok: false; error: string }
): ResourceAccess | undefined {
  const { canList, readArgument } = getMcpResourceToolAccess(serverTools);
  if (call.name === MCP_LIST_RESOURCES_TOOL && canList) {
    return outcome.ok
      ? { server, method: 'resources/list', via: 'tool', ok: true }
      : { server, method: 'resources/list', via: 'tool', ok: false, error: outcome.error };
  }
  if (call.name !== MCP_READ_RESOURCE_TOOL || !readArgument) return undefined;
  const uri = argument(call.arguments, readArgument);
  if (typeof uri !== 'string' || !uri) return undefined;
  if (!outcome.ok)
    return { server, method: 'resources/read', uri, via: 'tool', ok: false, error: outcome.error };
  try {
    return {
      ...readAccess(server, uri, parseMcpResourceToolRead(uri, outcome.result)),
      via: 'tool'
    };
  } catch (error) {
    return { server, method: 'resources/read', uri, via: 'tool', ok: false, error: message(error) };
  }
}

function readAccess(server: string, uri: string, contents: McpResourceContent[]): ResourceAccess {
  return {
    server,
    method: 'resources/read',
    uri,
    ok: true,
    contents: contents.length,
    has_text: contents.some((content) => Boolean(content.text?.trim()))
  };
}

function argument(args: unknown, key: string): unknown {
  return args && typeof args === 'object' ? (args as Record<string, unknown>)[key] : undefined;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
