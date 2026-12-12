import { describe, expect, it, vi } from 'vitest';
import {
  createScenarioResourceActions,
  executeScenarioResourceAction,
  failedScenarioResourceAccesses,
  observeServerResourceTool,
  scenarioDeclaresResourceChecks,
  scenarioResourceActionServers
} from './scenario-resource-actions.js';

const SKILL = 'skill://issue-triage/SKILL.md';

function mcpWith(overrides: Record<string, unknown> = {}) {
  return {
    listResources: vi.fn().mockResolvedValue([{ uri: SKILL, name: 'SKILL.md' }]),
    listResourceTemplates: vi.fn().mockResolvedValue([]),
    readResource: vi.fn().mockResolvedValue([{ uri: SKILL, text: '# Triage' }]),
    ...overrides
  } as any;
}

describe('scenarioDeclaresResourceChecks', () => {
  it('requires a nonempty resource or skill list', () => {
    expect(scenarioDeclaresResourceChecks(undefined)).toBe(false);
    expect(scenarioDeclaresResourceChecks({ tool_constraints: { required_tools: ['a'] } })).toBe(
      false
    );
    expect(
      scenarioDeclaresResourceChecks({ resource_constraints: { required_resources: [] } })
    ).toBe(false);
    expect(
      scenarioDeclaresResourceChecks({ resource_constraints: { required_resources: ['docs://a'] } })
    ).toBe(true);
    expect(
      scenarioDeclaresResourceChecks({
        skill_constraints: { required_skills: [{ uri: SKILL, server: 'tracker' }] }
      })
    ).toBe(true);
    expect(
      scenarioDeclaresResourceChecks({
        resource_constraints: { forbidden_resources: ['docs://a'] }
      })
    ).toBe(true);
    expect(
      scenarioDeclaresResourceChecks({ skill_constraints: { forbidden_skills: [SKILL] } })
    ).toBe(true);
  });
});

describe('createScenarioResourceActions', () => {
  it('offers nothing without resource servers', () => {
    expect(createScenarioResourceActions([])).toEqual([]);
  });

  it('builds read-only list and read actions limited to the given servers', () => {
    const [list, read] = createScenarioResourceActions(['a', 'b']);
    expect(list).toMatchObject({
      name: 'list_mcp_resources',
      annotations: { readOnlyHint: true },
      inputSchema: { properties: { server: { enum: ['a', 'b'] } } }
    });
    expect(read).toMatchObject({
      name: 'read_mcp_resource',
      inputSchema: { required: ['server', 'uri'] }
    });
  });

  it('resolves the servers an action call touches', () => {
    expect(scenarioResourceActionServers({ server: 'b' }, ['a', 'b'])).toEqual(['b']);
    expect(scenarioResourceActionServers({}, ['a', 'b'])).toEqual(['a', 'b']);
  });
});

describe('executeScenarioResourceAction', () => {
  const signal = new AbortController().signal;
  const requestHeadersFor = (server: string) => ({ 'x-request-id': `req-${server}` });

  it('lists every resource server with its own headers and signal', async () => {
    const mcp = mcpWith();
    const outcome = await executeScenarioResourceAction(
      'list_mcp_resources',
      {},
      { mcp, servers: ['a', 'b'], requestHeadersFor, signal }
    );
    expect(mcp.listResources).toHaveBeenCalledWith('a', signal, { 'x-request-id': 'req-a' });
    expect(mcp.listResourceTemplates).toHaveBeenCalledWith('b', signal, {
      'x-request-id': 'req-b'
    });
    expect(outcome.ok).toBe(true);
    expect(outcome.result).toMatchObject({
      resources: [
        { server: 'a', uri: SKILL },
        { server: 'b', uri: SKILL }
      ],
      total: 2
    });
    expect(outcome.accesses).toEqual([
      { server: 'a', method: 'resources/list', ok: true },
      { server: 'b', method: 'resources/list', ok: true }
    ]);
  });

  it('records a failed read and a successful retry separately', async () => {
    const mcp = mcpWith({
      readResource: vi
        .fn()
        .mockRejectedValueOnce(new Error('not found'))
        .mockResolvedValueOnce([{ uri: SKILL, text: '# Triage' }])
    });
    const context = { mcp, servers: ['a'], requestHeadersFor, signal };
    const failed = await executeScenarioResourceAction(
      'read_mcp_resource',
      { server: 'a', uri: SKILL },
      context
    );
    const retried = await executeScenarioResourceAction(
      'read_mcp_resource',
      { server: 'a', uri: SKILL },
      context
    );
    expect(mcp.readResource).toHaveBeenCalledWith('a', SKILL, signal, { 'x-request-id': 'req-a' });
    expect(failed).toMatchObject({ ok: false, result: { error: 'not found' } });
    expect(failed.accesses).toEqual([
      { server: 'a', method: 'resources/read', uri: SKILL, ok: false, error: 'not found' }
    ]);
    expect(retried.ok).toBe(true);
    expect(retried.accesses).toEqual([
      { server: 'a', method: 'resources/read', uri: SKILL, ok: true, contents: 1, has_text: true }
    ]);
  });

  it('keeps identical URIs apart by server', async () => {
    const mcp = mcpWith();
    const context = { mcp, servers: ['a', 'b'], requestHeadersFor };
    const fromA = await executeScenarioResourceAction(
      'read_mcp_resource',
      { server: 'a', uri: SKILL },
      context
    );
    const fromB = await executeScenarioResourceAction(
      'read_mcp_resource',
      { server: 'b', uri: SKILL },
      context
    );
    expect(fromA.accesses[0].server).toBe('a');
    expect(fromB.accesses[0].server).toBe('b');
  });

  it('reports empty and binary-only reads without text', async () => {
    const mcp = mcpWith({ readResource: vi.fn().mockResolvedValue([{ uri: 'x', blobBytes: 4 }]) });
    const outcome = await executeScenarioResourceAction(
      'read_mcp_resource',
      { server: 'a', uri: 'x' },
      { mcp, servers: ['a'], requestHeadersFor }
    );
    expect(outcome.accesses[0]).toMatchObject({ ok: true, contents: 1, has_text: false });
  });

  it('rejects servers outside the selection without contacting them', async () => {
    const mcp = mcpWith();
    const outcome = await executeScenarioResourceAction(
      'read_mcp_resource',
      { server: 'other', uri: SKILL },
      { mcp, servers: ['a'], requestHeadersFor }
    );
    expect(outcome).toMatchObject({ ok: false, accesses: [] });
    expect(mcp.readResource).not.toHaveBeenCalled();
  });

  it('propagates cancellation instead of recording a failure', async () => {
    const controller = new AbortController();
    controller.abort();
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
    const mcp = mcpWith({ readResource: vi.fn().mockRejectedValue(abort) });
    await expect(
      executeScenarioResourceAction(
        'read_mcp_resource',
        { server: 'a', uri: SKILL },
        { mcp, servers: ['a'], requestHeadersFor, signal: controller.signal }
      )
    ).rejects.toBe(abort);
  });
});

describe('failedScenarioResourceAccesses', () => {
  it('records requested reads and lists that could not run', () => {
    expect(
      failedScenarioResourceAccesses('read_mcp_resource', { server: 'a', uri: SKILL }, ['a'], 'x')
    ).toEqual([{ server: 'a', method: 'resources/read', uri: SKILL, ok: false, error: 'x' }]);
    expect(failedScenarioResourceAccesses('list_mcp_resources', {}, ['a', 'b'], 'x')).toEqual([
      { server: 'a', method: 'resources/list', ok: false, error: 'x' },
      { server: 'b', method: 'resources/list', ok: false, error: 'x' }
    ]);
  });

  it('records nothing for invalid arguments, as a normal call would', () => {
    expect(
      failedScenarioResourceAccesses('read_mcp_resource', { server: 'z', uri: SKILL }, ['a'], 'x')
    ).toEqual([]);
    expect(
      failedScenarioResourceAccesses('read_mcp_resource', { server: 'a' }, ['a'], 'x')
    ).toEqual([]);
  });
});

describe('observeServerResourceTool', () => {
  const readTool = (argument: string) => ({
    name: 'read_resource',
    inputSchema: {
      type: 'object',
      properties: { [argument]: { type: 'string' } },
      required: [argument]
    }
  });
  const listTool = { name: 'list_resources', inputSchema: { type: 'object' } };

  it.each(['uri', 'resource_uri'])('records read_resource calls using %s', (argument) => {
    expect(
      observeServerResourceTool(
        'tracker',
        [readTool(argument)],
        { name: 'read_resource', arguments: { [argument]: SKILL } },
        { ok: true, result: { content: [{ type: 'text', text: '# Triage' }] } }
      )
    ).toEqual({
      server: 'tracker',
      method: 'resources/read',
      uri: SKILL,
      via: 'tool',
      ok: true,
      contents: 1,
      has_text: true
    });
  });

  it('records an isError result and a failed call as unsuccessful reads', () => {
    const call = { name: 'read_resource', arguments: { uri: SKILL } };
    expect(
      observeServerResourceTool('tracker', [readTool('uri')], call, {
        ok: true,
        result: { isError: true, content: [{ type: 'text', text: 'missing' }] }
      })
    ).toMatchObject({ ok: false, error: 'missing', via: 'tool' });
    expect(
      observeServerResourceTool('tracker', [readTool('uri')], call, { ok: false, error: 'down' })
    ).toMatchObject({ ok: false, error: 'down' });
  });

  it('records compatible list_resources calls as discovery', () => {
    expect(
      observeServerResourceTool(
        'tracker',
        [listTool],
        { name: 'list_resources', arguments: {} },
        { ok: true, result: {} }
      )
    ).toEqual({ server: 'tracker', method: 'resources/list', via: 'tool', ok: true });
  });

  it('ignores other tools and incompatible resource tool schemas', () => {
    const result = { ok: true as const, result: {} };
    expect(
      observeServerResourceTool('tracker', [], { name: 'search', arguments: {} }, result)
    ).toBeUndefined();
    expect(
      observeServerResourceTool(
        'tracker',
        [{ name: 'read_resource', inputSchema: { type: 'object', required: ['id'] } }],
        { name: 'read_resource', arguments: { id: '1' } },
        result
      )
    ).toBeUndefined();
  });
});
