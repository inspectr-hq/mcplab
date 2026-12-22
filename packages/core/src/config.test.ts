import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  normalizeSourceConfig,
  expandConfigForAgents,
  loadConfig,
  normalizeLibraryAgents,
  readLibraryAgentsAndServers
} from './config.js';
import type { EvalConfig } from './types.js';

const BASE_CONFIG: EvalConfig = {
  servers: {},
  agents: {
    'gpt-4': { provider: 'openai', model: 'gpt-4' },
    claude: { provider: 'anthropic', model: 'claude-opus-4-6' }
  },
  scenarios: [
    { id: 'scenario-1', servers: [], prompt: 'test prompt 1' },
    { id: 'scenario-2', servers: [], prompt: 'test prompt 2' }
  ]
};

it('normalizes and validates Anthropic prompt cache settings in agent libraries', () => {
  expect(
    normalizeLibraryAgents({
      claude: { provider: 'anthropic', model: 'test', prompt_cache: { enabled: true, ttl: '1h' } }
    }).claude
  ).toMatchObject({ prompt_cache: { enabled: true, ttl: '1h' } });
  expect(() =>
    normalizeLibraryAgents({
      gpt: { provider: 'openai', model: 'test', prompt_cache: { enabled: true } }
    })
  ).toThrow('prompt_cache');
  expect(() =>
    normalizeLibraryAgents({
      claude: { provider: 'anthropic', model: 'test', prompt_cache: { enabled: true, ttl: '2h' } }
    })
  ).toThrow('prompt_cache');
});

describe('expandConfigForAgents', () => {
  it('preserves declared names separately from the mutable runtime agent pool', () => {
    const root = mkdtempSync(join(tmpdir(), 'mcplab-declared-agents-'));
    try {
      writeFileSync(
        join(root, 'eval.yaml'),
        'agents:\n  - id: declared\n    provider: openai\n    model: test\nscenarios: []\n'
      );
      const loaded = loadConfig(join(root, 'eval.yaml'), { bundleRoot: root });
      loaded.config.agents.library = { provider: 'openai', model: 'library' };
      expect(loaded.declaredAgentNames).toEqual(['declared']);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it('expands each scenario for every agent when no agents requested', () => {
    const result = expandConfigForAgents(BASE_CONFIG);
    expect(result.scenarios).toHaveLength(4); // 2 scenarios × 2 agents
  });

  it('assigns agent and scenario_exec_id to each expanded scenario', () => {
    const result = expandConfigForAgents(BASE_CONFIG, ['gpt-4']);
    expect(result.scenarios[0].agent).toBe('gpt-4');
    expect(result.scenarios[0].scenario_exec_id).toBe('scenario-1-gpt-4');
    expect(result.scenarios[1].agent).toBe('gpt-4');
    expect(result.scenarios[1].scenario_exec_id).toBe('scenario-2-gpt-4');
  });

  it('expands only for the requested agents when provided', () => {
    const result = expandConfigForAgents(BASE_CONFIG, ['claude']);
    expect(result.scenarios).toHaveLength(2);
    expect(result.scenarios.every((s) => s.agent === 'claude')).toBe(true);
  });

  it('preserves all other config fields', () => {
    const result = expandConfigForAgents(BASE_CONFIG, ['gpt-4']);
    expect(result.agents).toEqual(BASE_CONFIG.agents);
    expect(result.servers).toEqual(BASE_CONFIG.servers);
  });

  it('throws for an unknown agent name', () => {
    expect(() => expandConfigForAgents(BASE_CONFIG, ['unknown-agent'])).toThrow(
      'Unknown agents: unknown-agent'
    );
  });

  it('throws listing all available agents when agent is unknown', () => {
    expect(() => expandConfigForAgents(BASE_CONFIG, ['bad'])).toThrow('Available: gpt-4, claude');
  });
});

describe('browser agent normalization', () => {
  it.each([' ', 123])('rejects an invalid Foundry deployment %j', (model) => {
    expect(() => normalizeLibraryAgents({ foundry: { provider: 'azure_foundry', model } })).toThrow(
      'deployment'
    );
  });
  it('loads Foundry deployments alongside legacy Azure configurations', () => {
    expect(
      normalizeLibraryAgents({
        foundry: { provider: 'azure_foundry', model: 'my-deployment' },
        legacy: { provider: 'azure_openai', model: 'gpt-model' }
      })
    ).toMatchObject({
      foundry: { provider: 'azure_foundry', model: 'my-deployment' },
      legacy: { provider: 'azure_openai', model: 'gpt-model' }
    });
  });
  it('loads browser agents alongside legacy LLM agents', () => {
    const agents = normalizeLibraryAgents({
      claude: { provider: 'anthropic', model: 'claude-sonnet-4-6' },
      trendminer: {
        type: 'browser',
        provider: 'trendminer',
        url: 'https://trendminer.example/agent'
      }
    });
    expect(agents.claude).toMatchObject({ provider: 'anthropic', model: 'claude-sonnet-4-6' });
    expect(agents.trendminer).toEqual({
      type: 'browser',
      provider: 'trendminer',
      url: 'https://trendminer.example/agent'
    });
  });

  it('rejects incomplete browser agents', () => {
    expect(() =>
      normalizeLibraryAgents({ trendminer: { type: 'browser', provider: 'trendminer' } })
    ).toThrow('Browser agent trendminer requires a url');
  });

  it('preserves the browser agent conversation default', () => {
    const agents = normalizeLibraryAgents({
      separate: {
        type: 'browser',
        provider: 'chatgpt-com',
        url: 'https://chatgpt.com',
        new_conversation_between_scenarios: false
      },
      legacy: {
        type: 'browser',
        provider: 'claude',
        url: 'https://claude.ai'
      }
    });

    expect(agents.separate).toMatchObject({
      type: 'browser',
      newConversationBetweenScenarios: false
    });
    expect(agents.legacy).not.toHaveProperty('newConversationBetweenScenarios');
  });
});

describe('loadConfig normalization', () => {
  it('preserves inline browser conversation settings through source and runtime normalization', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-browser-config-'));
    try {
      const path = join(dir, 'config.yaml');
      writeFileSync(
        path,
        'servers: []\nagents:\n  - id: browser\n    type: browser\n    provider: polo\n    url: https://polo.example\n    new_conversation_between_scenarios: false\nscenarios: []\n'
      );
      expect(loadConfig(path).config.agents.browser).toMatchObject({
        newConversationBetweenScenarios: false
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it('preserves the per-server Inspectr setting for inline and scenario servers', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-inspectr-config-'));
    try {
      const configPath = join(dir, 'config.yaml');
      writeFileSync(
        configPath,
        [
          'servers:',
          '  - id: inspected',
          '    transport: http',
          '    url: http://a.test/mcp',
          '    inspectr:',
          '      enabled: true',
          'agents: []',
          'scenarios:',
          '  - id: scn-1',
          '    prompt: test',
          '    mcp_servers:',
          '      - id: scoped',
          '        transport: http',
          '        url: http://b.test/mcp',
          '        inspectr:',
          '          enabled: true'
        ].join('\n'),
        'utf8'
      );

      const { config } = loadConfig(configPath);
      expect(config.servers.inspected?.inspectr).toEqual({ enabled: true });
      expect(config.servers.scoped?.inspectr).toEqual({ enabled: true });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('preserves optional top-level config name from source config', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-config-'));
    try {
      const configPath = join(dir, 'config.yaml');
      writeFileSync(
        configPath,
        ['name: Weather checks baseline', 'servers: []', 'agents: []', 'scenarios: []'].join('\n'),
        'utf8'
      );

      const { sourceConfig } = loadConfig(configPath);
      expect(sourceConfig.name).toBe('Weather checks baseline');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('preserves scenario name from source config', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-config-'));
    try {
      const configPath = join(dir, 'config.yaml');
      writeFileSync(
        configPath,
        [
          'servers: {}',
          'agents: {}',
          'scenarios:',
          '  - id: scn-1',
          '    name: Check Weather',
          '    servers: []',
          '    prompt: test'
        ].join('\n'),
        'utf8'
      );

      const { sourceConfig } = loadConfig(configPath);
      expect(sourceConfig.scenarios[0]?.name).toBe('Check Weather');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('drops empty legacy scenario servers from normalized source config', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-config-'));
    try {
      const configPath = join(dir, 'config.yaml');
      writeFileSync(
        configPath,
        [
          'servers: {}',
          'agents: {}',
          'scenarios:',
          '  - id: scn-1',
          '    name: Check Weather',
          '    servers: []',
          '    prompt: test'
        ].join('\n'),
        'utf8'
      );

      const { sourceConfig } = loadConfig(configPath);
      const scenario = sourceConfig.scenarios[0] as Record<string, unknown> | undefined;
      expect(scenario).toBeTruthy();
      expect('servers' in (scenario ?? {})).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects inline scenarios that define both legacy servers and mcp_servers', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-config-'));
    try {
      const configPath = join(dir, 'config.yaml');
      writeFileSync(
        configPath,
        [
          'servers: {}',
          'agents: {}',
          'scenarios:',
          '  - id: scn-1',
          '    servers:',
          '      - old-server',
          '    mcp_servers:',
          '      - ref: new-server',
          '    prompt: test'
        ].join('\n'),
        'utf8'
      );

      expect(() => loadConfig(configPath)).toThrow(
        'Invalid config: inline scenario "scn-1" cannot define both servers and mcp_servers'
      );
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  it('supports mixed scenarios entries with ref + inline', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-config-'));
    try {
      const scenariosDir = join(dir, 'scenarios');
      mkdirSync(scenariosDir, { recursive: true });
      writeFileSync(
        join(dir, 'servers.yaml'),
        ['tm:', '  transport: http', '  url: http://localhost:3001/mcp'].join('\n'),
        'utf8'
      );
      writeFileSync(
        join(dir, 'agents.yaml'),
        ['agent-a:', '  provider: openai', '  model: gpt-4o-mini'].join('\n'),
        'utf8'
      );
      writeFileSync(
        join(scenariosDir, 'check-weather.yaml'),
        ['id: scn-weather', 'name: Check Weather', 'servers: []', 'prompt: "lookup"'].join('\n'),
        'utf8'
      );
      const configPath = join(dir, 'mixed.yaml');
      writeFileSync(
        configPath,
        [
          'servers: {}',
          'agents: {}',
          'scenarios:',
          '  - ref: scn-weather',
          '  - id: scn-inline',
          '    name: Inline Scenario',
          '    servers: []',
          '    prompt: do-inline'
        ].join('\n'),
        'utf8'
      );

      const { config, sourceConfig } = loadConfig(configPath);
      expect(sourceConfig.scenarios).toHaveLength(2);
      expect(config.scenarios).toHaveLength(2);
      expect((config.scenarios[0] as any).id).toBe('scn-weather');
      expect((config.scenarios[1] as any).id).toBe('scn-inline');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects url-only text attachments because runtime cannot load their content', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-config-'));
    try {
      const configPath = join(dir, 'config.yaml');
      writeFileSync(
        configPath,
        [
          'servers: {}',
          'agents: {}',
          'scenarios:',
          '  - id: scn-1',
          '    prompt: test',
          '    attachments:',
          '      - media_type: text/plain',
          '        url: https://example.com/file.txt'
        ].join('\n'),
        'utf8'
      );

      expect(() => loadConfig(configPath)).toThrow(
        'URL-only attachment in scenario "scn-1" must be image/* or application/pdf'
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects legacy scenario_refs field', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-config-'));
    try {
      const scenariosDir = join(dir, 'scenarios');
      mkdirSync(scenariosDir, { recursive: true });
      writeFileSync(
        join(scenariosDir, 'check-weather.yaml'),
        ['id: scn-weather', 'name: Check Weather', 'servers: []', 'prompt: "lookup"'].join('\n'),
        'utf8'
      );
      const configPath = join(dir, 'legacy.yaml');
      writeFileSync(
        configPath,
        ['servers: {}', 'agents: {}', 'scenarios: []', 'scenario_refs:', '  - scn-weather'].join(
          '\n'
        ),
        'utf8'
      );

      expect(() => loadConfig(configPath)).toThrow('scenario_refs is not supported');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('throws when inline and referenced scenario ids collide', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-config-'));
    try {
      const scenariosDir = join(dir, 'scenarios');
      mkdirSync(scenariosDir, { recursive: true });
      writeFileSync(
        join(scenariosDir, 'check-weather.yaml'),
        ['id: scn-weather', 'name: Check Weather', 'servers: []', 'prompt: "lookup"'].join('\n'),
        'utf8'
      );
      const configPath = join(dir, 'duplicate.yaml');
      writeFileSync(
        configPath,
        [
          'servers: {}',
          'agents: {}',
          'scenarios:',
          '  - ref: scn-weather',
          '  - id: scn-weather',
          '    name: Inline duplicate',
          '    servers: []',
          '    prompt: test'
        ].join('\n'),
        'utf8'
      );

      expect(() => loadConfig(configPath)).toThrow('Duplicate scenario id detected');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects legacy agent_refs field', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-config-'));
    try {
      writeFileSync(
        join(dir, 'agents.yaml'),
        ['claude-sonnet-46:', '  provider: anthropic', '  model: claude-sonnet-4-6'].join('\n'),
        'utf8'
      );
      const configPath = join(dir, 'legacy-agents.yaml');
      writeFileSync(
        configPath,
        ['servers: {}', 'agents: {}', 'agent_refs:', '  - claude-sonnet-46', 'scenarios: []'].join(
          '\n'
        ),
        'utf8'
      );

      expect(() => loadConfig(configPath)).toThrow('agent_refs is not supported');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects legacy server_refs field', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-config-'));
    try {
      writeFileSync(
        join(dir, 'servers.yaml'),
        ['Weather MCP:', '  transport: http', '  url: http://localhost:3011/mcp'].join('\n'),
        'utf8'
      );
      const configPath = join(dir, 'legacy-servers.yaml');
      writeFileSync(
        configPath,
        ['servers: {}', 'server_refs:', '  - Weather MCP', 'agents: []', 'scenarios: []'].join(
          '\n'
        ),
        'utf8'
      );

      expect(() => loadConfig(configPath)).toThrow('server_refs is not supported');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('resolves server/agent refs from list-based libraries', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-config-'));
    try {
      writeFileSync(
        join(dir, 'servers.yaml'),
        ['- id: weather-mcp', '  transport: http', '  url: http://localhost:3300/mcp'].join('\n'),
        'utf8'
      );
      writeFileSync(
        join(dir, 'agents.yaml'),
        ['- id: claude-sonnet-46', '  provider: anthropic', '  model: claude-sonnet-4-6'].join(
          '\n'
        ),
        'utf8'
      );
      const configPath = join(dir, 'refs.yaml');
      writeFileSync(
        configPath,
        [
          'servers:',
          '  - ref: weather-mcp',
          'agents:',
          '  - ref: claude-sonnet-46',
          'scenarios:',
          '  - id: scn-1',
          '    servers:',
          '      - weather-mcp',
          '    prompt: test',
          'run_defaults:',
          '  selected_agents:',
          '    - claude-sonnet-46'
        ].join('\n'),
        'utf8'
      );

      const { config } = loadConfig(configPath);
      expect(config.servers['weather-mcp']).toBeTruthy();
      expect(config.agents['claude-sonnet-46']).toBeTruthy();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('loads scenario ref from test-cases folder', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-config-'));
    try {
      const testCasesDir = join(dir, 'test-cases');
      mkdirSync(testCasesDir, { recursive: true });
      writeFileSync(
        join(testCasesDir, 'check-weather.yaml'),
        ['id: check-weather', 'name: Check Weather', 'servers: []', 'prompt: "lookup"'].join('\n'),
        'utf8'
      );
      const configPath = join(dir, 'refs.yaml');
      writeFileSync(
        configPath,
        ['servers: []', 'agents: []', 'scenarios:', '  - ref: check-weather'].join('\n'),
        'utf8'
      );

      const { config, warnings } = loadConfig(configPath);
      expect(config.scenarios).toHaveLength(1);
      expect(config.scenarios[0]?.id).toBe('check-weather');
      expect(warnings).not.toContain(
        "Using legacy library folder 'scenarios'; migrate to 'test-cases'."
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('supports referenced scenario mcp_servers override via eval config', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-config-'));
    try {
      const testCasesDir = join(dir, 'test-cases');
      mkdirSync(testCasesDir, { recursive: true });
      writeFileSync(
        join(dir, 'servers.yaml'),
        [
          'kpi-api-dev:',
          '  transport: http',
          '  url: http://localhost:3001/mcp',
          'kpi-api-stage:',
          '  transport: http',
          '  url: http://localhost:3002/mcp'
        ].join('\n'),
        'utf8'
      );
      writeFileSync(
        join(testCasesDir, 'add-calculations.yaml'),
        [
          'id: add-calculations',
          'name: Add calculations',
          'mcp_servers:',
          '  - ref: kpi-api-dev',
          'prompt: add calculations'
        ].join('\n'),
        'utf8'
      );
      const configPath = join(dir, 'eval.yaml');
      writeFileSync(
        configPath,
        [
          'agents: []',
          'scenarios:',
          '  - ref: add-calculations',
          '    mcp_servers:',
          '      - ref: kpi-api-stage'
        ].join('\n'),
        'utf8'
      );

      const { config, sourceConfig } = loadConfig(configPath);
      expect(config.scenarios[0]?.id).toBe('add-calculations');
      expect(config.scenarios[0]?.servers).toEqual(['kpi-api-stage']);
      expect(config.servers['kpi-api-stage']).toBeTruthy();
      expect(config.servers['kpi-api-dev']).toBeUndefined();
      expect((sourceConfig.scenarios[0] as { mcp_servers?: unknown })?.mcp_servers).toEqual([
        { ref: 'kpi-api-stage' }
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('allows referenced scenario mcp_servers override when base scenario has no mcp_servers', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-config-'));
    try {
      const testCasesDir = join(dir, 'test-cases');
      mkdirSync(testCasesDir, { recursive: true });
      writeFileSync(
        join(dir, 'servers.yaml'),
        ['kpi-api-stage:', '  transport: http', '  url: http://localhost:3002/mcp'].join('\n'),
        'utf8'
      );
      writeFileSync(
        join(testCasesDir, 'add-calculations.yaml'),
        ['id: add-calculations', 'name: Add calculations', 'prompt: add calculations'].join('\n'),
        'utf8'
      );
      const configPath = join(dir, 'eval.yaml');
      writeFileSync(
        configPath,
        [
          'agents: []',
          'scenarios:',
          '  - ref: add-calculations',
          '    mcp_servers:',
          '      - ref: kpi-api-stage'
        ].join('\n'),
        'utf8'
      );

      const { config } = loadConfig(configPath);
      expect(config.scenarios[0]?.servers).toEqual(['kpi-api-stage']);
      expect(config.servers['kpi-api-stage']).toBeTruthy();
      expect(config.servers['kpi-api-dev']).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('treats referenced scenario mcp_servers: [] as clear override (no bound servers)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-config-'));
    try {
      const testCasesDir = join(dir, 'test-cases');
      mkdirSync(testCasesDir, { recursive: true });
      writeFileSync(
        join(dir, 'servers.yaml'),
        [
          'kpi-api-dev:',
          '  transport: http',
          '  url: http://localhost:3001/mcp',
          'kpi-api-stage:',
          '  transport: http',
          '  url: http://localhost:3002/mcp'
        ].join('\n'),
        'utf8'
      );
      writeFileSync(
        join(testCasesDir, 'add-calculations.yaml'),
        [
          'id: add-calculations',
          'name: Add calculations',
          'mcp_servers:',
          '  - ref: kpi-api-dev',
          'prompt: add calculations'
        ].join('\n'),
        'utf8'
      );
      const configPath = join(dir, 'eval.yaml');
      writeFileSync(
        configPath,
        ['agents: []', 'scenarios:', '  - ref: add-calculations', '    mcp_servers: []'].join('\n'),
        'utf8'
      );

      const { config } = loadConfig(configPath);
      expect(config.scenarios[0]?.servers).toEqual([]);
      expect(config.servers['kpi-api-dev']).toBeUndefined();
      expect(config.servers['kpi-api-stage']).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails when referenced scenario overlay mcp_servers ref cannot be resolved', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-config-'));
    try {
      const testCasesDir = join(dir, 'test-cases');
      mkdirSync(testCasesDir, { recursive: true });
      writeFileSync(
        join(testCasesDir, 'add-calculations.yaml'),
        ['id: add-calculations', 'name: Add calculations', 'prompt: add calculations'].join('\n'),
        'utf8'
      );
      const configPath = join(dir, 'eval.yaml');
      writeFileSync(
        configPath,
        [
          'agents: []',
          'scenarios:',
          '  - ref: add-calculations',
          '    mcp_servers:',
          '      - ref: missing-server'
        ].join('\n'),
        'utf8'
      );

      expect(() => loadConfig(configPath)).toThrow(
        'Unresolved mcp_servers ref "missing-server" in scenario "add-calculations"'
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects unsupported overlay fields on referenced scenarios', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-config-'));
    try {
      const testCasesDir = join(dir, 'test-cases');
      mkdirSync(testCasesDir, { recursive: true });
      writeFileSync(
        join(testCasesDir, 'add-calculations.yaml'),
        ['id: add-calculations', 'name: Add calculations', 'prompt: add calculations'].join('\n'),
        'utf8'
      );
      const configPath = join(dir, 'eval.yaml');
      writeFileSync(
        configPath,
        ['agents: []', 'scenarios:', '  - ref: add-calculations', '    prompt: should-fail'].join(
          '\n'
        ),
        'utf8'
      );

      expect(() => loadConfig(configPath)).toThrow(
        'Invalid config: referenced scenario "add-calculations" contains unsupported fields: prompt'
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('allows overlay mcp_servers ref to reuse identical inline server defined elsewhere', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-config-'));
    try {
      const testCasesDir = join(dir, 'test-cases');
      mkdirSync(testCasesDir, { recursive: true });
      writeFileSync(
        join(testCasesDir, 'add-calculations.yaml'),
        ['id: add-calculations', 'name: Add calculations', 'prompt: add calculations'].join('\n'),
        'utf8'
      );
      const configPath = join(dir, 'eval.yaml');
      writeFileSync(
        configPath,
        [
          'agents: []',
          'scenarios:',
          '  - id: seed-inline',
          '    mcp_servers:',
          '      - id: shared',
          '        transport: http',
          '        url: http://localhost:3100/mcp',
          '    prompt: seed',
          '  - ref: add-calculations',
          '    mcp_servers:',
          '      - id: shared',
          '        transport: http',
          '        url: http://localhost:3100/mcp'
        ].join('\n'),
        'utf8'
      );

      const { config } = loadConfig(configPath);
      expect(config.scenarios.find((s) => s.id === 'add-calculations')?.servers).toEqual([
        'shared'
      ]);
      expect(config.servers['shared']).toBeTruthy();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails when overlay mcp_servers conflicts with server definition from another scenario', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-config-'));
    try {
      const testCasesDir = join(dir, 'test-cases');
      mkdirSync(testCasesDir, { recursive: true });
      writeFileSync(
        join(testCasesDir, 'add-calculations.yaml'),
        ['id: add-calculations', 'name: Add calculations', 'prompt: add calculations'].join('\n'),
        'utf8'
      );
      const configPath = join(dir, 'eval.yaml');
      writeFileSync(
        configPath,
        [
          'agents: []',
          'scenarios:',
          '  - id: seed-inline',
          '    mcp_servers:',
          '      - id: shared',
          '        transport: http',
          '        url: http://localhost:3100/mcp',
          '    prompt: seed',
          '  - ref: add-calculations',
          '    mcp_servers:',
          '      - id: shared',
          '        transport: http',
          '        url: http://localhost:3200/mcp'
        ].join('\n'),
        'utf8'
      );

      expect(() => loadConfig(configPath)).toThrow(
        'Conflicting mcp_servers definition for id: shared'
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('defaults referenced scenario servers to empty array when omitted', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-config-'));
    try {
      const testCasesDir = join(dir, 'test-cases');
      mkdirSync(testCasesDir, { recursive: true });
      writeFileSync(
        join(testCasesDir, 'llm-only.yaml'),
        ['id: llm-only', 'name: LLM Only', 'prompt: "Which version are you?"'].join('\n'),
        'utf8'
      );
      const configPath = join(dir, 'refs.yaml');
      writeFileSync(
        configPath,
        ['servers: []', 'agents: []', 'scenarios:', '  - ref: llm-only'].join('\n'),
        'utf8'
      );

      const { config } = loadConfig(configPath);
      expect(config.scenarios).toHaveLength(1);
      expect(config.scenarios[0]?.id).toBe('llm-only');
      expect(config.scenarios[0]?.servers).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('falls back to scenarios folder when test-cases is absent and warns', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-config-'));
    try {
      const scenariosDir = join(dir, 'scenarios');
      mkdirSync(scenariosDir, { recursive: true });
      writeFileSync(
        join(scenariosDir, 'check-weather.yaml'),
        ['id: check-weather', 'name: Check Weather', 'servers: []', 'prompt: "lookup"'].join('\n'),
        'utf8'
      );
      const configPath = join(dir, 'refs.yaml');
      writeFileSync(
        configPath,
        ['servers: []', 'agents: []', 'scenarios:', '  - ref: check-weather'].join('\n'),
        'utf8'
      );

      const { config, warnings } = loadConfig(configPath);
      expect(config.scenarios).toHaveLength(1);
      expect(config.scenarios[0]?.id).toBe('check-weather');
      expect(warnings).toContain(
        "Using legacy library folder 'scenarios'; migrate to 'test-cases'."
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('prefers test-cases over scenarios when both folders exist', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-config-'));
    try {
      const testCasesDir = join(dir, 'test-cases');
      const legacyScenariosDir = join(dir, 'scenarios');
      mkdirSync(testCasesDir, { recursive: true });
      mkdirSync(legacyScenariosDir, { recursive: true });
      writeFileSync(
        join(testCasesDir, 'check-weather.yaml'),
        ['id: check-weather', 'name: Canonical', 'servers: []', 'prompt: "canonical"'].join('\n'),
        'utf8'
      );
      writeFileSync(
        join(legacyScenariosDir, 'check-weather.yaml'),
        ['id: check-weather', 'name: Legacy', 'servers: []', 'prompt: "legacy"'].join('\n'),
        'utf8'
      );
      const configPath = join(dir, 'refs.yaml');
      writeFileSync(
        configPath,
        ['servers: []', 'agents: []', 'scenarios:', '  - ref: check-weather'].join('\n'),
        'utf8'
      );

      const { config, warnings } = loadConfig(configPath);
      expect(config.scenarios).toHaveLength(1);
      expect(config.scenarios[0]?.prompt).toBe('canonical');
      expect(warnings).not.toContain(
        "Using legacy library folder 'scenarios'; migrate to 'test-cases'."
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('detects bundle root from evals directory and resolves refs from parent library files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-config-'));
    try {
      const evalsDir = join(dir, 'evals');
      const testCasesDir = join(dir, 'test-cases');
      mkdirSync(evalsDir, { recursive: true });
      mkdirSync(testCasesDir, { recursive: true });

      writeFileSync(
        join(dir, 'agents.yaml'),
        ['claude-sonnet-46:', '  provider: anthropic', '  model: claude-sonnet-4-6'].join('\n'),
        'utf8'
      );
      writeFileSync(
        join(dir, 'servers.yaml'),
        ['weather-mcp:', '  transport: http', '  url: http://localhost:3300/mcp'].join('\n'),
        'utf8'
      );
      writeFileSync(
        join(testCasesDir, 'search-tags.yaml'),
        [
          'id: search-tags',
          'name: Search tags',
          'mcp_servers:',
          '  - ref: weather-mcp',
          'prompt: Search tags'
        ].join('\n'),
        'utf8'
      );
      const configPath = join(evalsDir, 'llm-evaluation.yaml');
      writeFileSync(
        configPath,
        [
          'agents:',
          '  - ref: claude-sonnet-46',
          'scenarios:',
          '  - ref: search-tags',
          'run_defaults:',
          '  selected_agents:',
          '    - claude-sonnet-46'
        ].join('\n'),
        'utf8'
      );

      const { config } = loadConfig(configPath);
      expect(config.agents['claude-sonnet-46']).toBeTruthy();
      expect(config.scenarios[0]?.id).toBe('search-tags');
      expect(config.servers['weather-mcp']).toBeTruthy();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('resolves scenario mcp_servers ref from library servers.yaml', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-config-'));
    try {
      writeFileSync(
        join(dir, 'servers.yaml'),
        ['weather-mcp:', '  transport: http', '  url: http://localhost:3300/mcp'].join('\n'),
        'utf8'
      );
      writeFileSync(
        join(dir, 'agents.yaml'),
        ['agent-a:', '  provider: openai', '  model: gpt-4o-mini'].join('\n'),
        'utf8'
      );
      const configPath = join(dir, 'config.yaml');
      writeFileSync(
        configPath,
        [
          'agents:',
          '  - ref: agent-a',
          'scenarios:',
          '  - id: scn-1',
          '    mcp_servers:',
          '      - ref: weather-mcp',
          '    prompt: test',
          'run_defaults:',
          '  selected_agents:',
          '    - agent-a'
        ].join('\n'),
        'utf8'
      );

      const { config } = loadConfig(configPath);
      expect(config.servers['weather-mcp']).toMatchObject({
        transport: 'http',
        url: 'http://localhost:3300/mcp'
      });
      expect(config.scenarios[0]?.servers).toContain('weather-mcp');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('resolves scenario mcp_servers inline entry', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-config-'));
    try {
      writeFileSync(
        join(dir, 'agents.yaml'),
        ['agent-a:', '  provider: openai', '  model: gpt-4o-mini'].join('\n'),
        'utf8'
      );
      const configPath = join(dir, 'config.yaml');
      writeFileSync(
        configPath,
        [
          'agents:',
          '  - ref: agent-a',
          'scenarios:',
          '  - id: scn-1',
          '    mcp_servers:',
          '      - id: local-server',
          '        transport: http',
          '        url: http://localhost:9999/mcp',
          '    prompt: test',
          'run_defaults:',
          '  selected_agents:',
          '    - agent-a'
        ].join('\n'),
        'utf8'
      );

      const { config } = loadConfig(configPath);
      expect(config.servers['local-server']).toMatchObject({
        transport: 'http',
        url: 'http://localhost:9999/mcp'
      });
      expect(config.scenarios[0]?.servers).toContain('local-server');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('resolves scenario with no mcp_servers to empty servers array', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-config-'));
    try {
      writeFileSync(
        join(dir, 'agents.yaml'),
        ['agent-a:', '  provider: openai', '  model: gpt-4o-mini'].join('\n'),
        'utf8'
      );
      const configPath = join(dir, 'config.yaml');
      writeFileSync(
        configPath,
        [
          'agents:',
          '  - ref: agent-a',
          'scenarios:',
          '  - id: scn-1',
          '    prompt: pure LLM test',
          'run_defaults:',
          '  selected_agents:',
          '    - agent-a'
        ].join('\n'),
        'utf8'
      );

      const { config } = loadConfig(configPath);
      expect(config.scenarios[0]?.servers).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('throws on conflicting mcp_servers definitions across scenarios', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-config-'));
    try {
      writeFileSync(
        join(dir, 'agents.yaml'),
        ['agent-a:', '  provider: openai', '  model: gpt-4o-mini'].join('\n'),
        'utf8'
      );
      const configPath = join(dir, 'config.yaml');
      writeFileSync(
        configPath,
        [
          'agents:',
          '  - ref: agent-a',
          'scenarios:',
          '  - id: scn-1',
          '    mcp_servers:',
          '      - id: my-server',
          '        transport: http',
          '        url: http://localhost:3001/mcp',
          '    prompt: test 1',
          '  - id: scn-2',
          '    mcp_servers:',
          '      - id: my-server',
          '        transport: http',
          '        url: http://localhost:3002/mcp',
          '    prompt: test 2',
          'run_defaults:',
          '  selected_agents:',
          '    - agent-a'
        ].join('\n'),
        'utf8'
      );

      expect(() => loadConfig(configPath)).toThrow(
        'Conflicting mcp_servers definition for id: my-server'
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('allows identical mcp_servers definitions across scenarios (deduped silently)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-config-'));
    try {
      writeFileSync(
        join(dir, 'agents.yaml'),
        ['agent-a:', '  provider: openai', '  model: gpt-4o-mini'].join('\n'),
        'utf8'
      );
      const configPath = join(dir, 'config.yaml');
      writeFileSync(
        configPath,
        [
          'agents:',
          '  - ref: agent-a',
          'scenarios:',
          '  - id: scn-1',
          '    mcp_servers:',
          '      - id: shared',
          '        transport: http',
          '        url: http://localhost:3001/mcp',
          '    prompt: test 1',
          '  - id: scn-2',
          '    mcp_servers:',
          '      - id: shared',
          '        transport: http',
          '        url: http://localhost:3001/mcp',
          '    prompt: test 2',
          'run_defaults:',
          '  selected_agents:',
          '    - agent-a'
        ].join('\n'),
        'utf8'
      );

      const { config } = loadConfig(configPath);
      expect(Object.keys(config.servers)).toHaveLength(1);
      expect(config.servers['shared']).toMatchObject({ url: 'http://localhost:3001/mcp' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('loads legacy format (top-level servers + scenario servers string[]) with deprecation warnings', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-config-'));
    try {
      writeFileSync(
        join(dir, 'agents.yaml'),
        ['agent-a:', '  provider: openai', '  model: gpt-4o-mini'].join('\n'),
        'utf8'
      );
      const configPath = join(dir, 'config.yaml');
      writeFileSync(
        configPath,
        [
          'servers:',
          '  - id: legacy-server',
          '    transport: http',
          '    url: http://localhost:3001/mcp',
          'agents:',
          '  - ref: agent-a',
          'scenarios:',
          '  - id: scn-1',
          '    servers:',
          '      - legacy-server',
          '    prompt: test',
          'run_defaults:',
          '  selected_agents:',
          '    - agent-a'
        ].join('\n'),
        'utf8'
      );

      const { config, warnings } = loadConfig(configPath);
      expect(config.servers['legacy-server']).toBeTruthy();
      expect(config.scenarios[0]?.servers).toContain('legacy-server');
      expect(warnings.some((w) => w.includes('top-level servers is deprecated'))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('preserves all supported response_assertions types when loading config', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-config-'));
    try {
      const configPath = join(dir, 'config.yaml');
      writeFileSync(
        configPath,
        [
          'agents: []',
          'scenarios:',
          '  - id: scn-assertions',
          '    servers: []',
          '    prompt: test',
          '    eval:',
          '      response_assertions:',
          '        - type: contains',
          '          value: hello',
          '        - type: not_contains',
          '          value: error',
          '        - type: starts_with',
          '          value: hi',
          '        - type: ends_with',
          '          value: bye',
          '        - type: equals',
          '          value: exact',
          '        - type: regex',
          '          pattern: "foo|bar"',
          '        - type: jsonpath',
          '          path: $.status',
          '          equals: active',
          '        - type: jsonpath_exists',
          '          path: $.data.id',
          '        - type: jsonpath_not_exists',
          '          path: $.error'
        ].join('\n'),
        'utf8'
      );

      const { sourceConfig } = loadConfig(configPath);
      expect(sourceConfig.scenarios[0] && !('ref' in sourceConfig.scenarios[0])).toBe(true);
      const inlineScenario = sourceConfig.scenarios[0] as Exclude<
        (typeof sourceConfig.scenarios)[number],
        { ref: string }
      >;
      expect(inlineScenario.eval?.response_assertions).toEqual([
        { type: 'contains', value: 'hello' },
        { type: 'not_contains', value: 'error' },
        { type: 'starts_with', value: 'hi' },
        { type: 'ends_with', value: 'bye' },
        { type: 'equals', value: 'exact' },
        { type: 'regex', pattern: 'foo|bar' },
        { type: 'jsonpath', path: '$.status', equals: 'active' },
        { type: 'jsonpath_exists', path: '$.data.id' },
        { type: 'jsonpath_not_exists', path: '$.error' }
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('preserves agent_assertions when loading config', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-config-'));
    try {
      const configPath = join(dir, 'config.yaml');
      writeFileSync(
        configPath,
        [
          'agents: []',
          'scenarios:',
          '  - id: scn-agent-check',
          '    servers: []',
          '    prompt: test',
          '    eval:',
          '      agent_assertions:',
          '        - label: Logical range',
          '          prompt: Confirm the answer includes a valid logical time range.'
        ].join('\n'),
        'utf8'
      );

      const { sourceConfig } = loadConfig(configPath);
      expect(sourceConfig.scenarios[0] && !('ref' in sourceConfig.scenarios[0])).toBe(true);
      const inlineScenario = sourceConfig.scenarios[0] as Exclude<
        (typeof sourceConfig.scenarios)[number],
        { ref: string }
      >;
      expect(inlineScenario.eval?.agent_assertions).toEqual([
        {
          label: 'Logical range',
          prompt: 'Confirm the answer includes a valid logical time range.'
        }
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('readLibraryAgentsAndServers', () => {
  it('reads and normalizes library agents/servers from bundle root', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-libs-'));
    try {
      writeFileSync(
        join(dir, 'servers.yaml'),
        ['weather:', '  transport: http', '  url: http://localhost:3300/mcp'].join('\n'),
        'utf8'
      );
      writeFileSync(
        join(dir, 'agents.yaml'),
        ['mini:', '  provider: openai', '  model: gpt-5-mini'].join('\n'),
        'utf8'
      );

      const loaded = readLibraryAgentsAndServers(dir);
      expect(loaded.servers.weather?.url).toBe('http://localhost:3300/mcp');
      expect(loaded.agents.mini?.model).toBe('gpt-5-mini');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('returns empty maps when library files are missing or malformed', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-libs-'));
    try {
      writeFileSync(join(dir, 'servers.yaml'), '{not: [valid', 'utf8');
      const loaded = readLibraryAgentsAndServers(dir);
      expect(loaded.servers).toEqual({});
      expect(loaded.agents).toEqual({});
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('resource and skill constraints in configs', () => {
  const yamlLines = (skill: string) => [
    'servers:',
    '  tracker: { transport: http, url: "http://localhost:1" }',
    'agents: {}',
    'scenarios:',
    '  - id: triage',
    '    servers: [tracker]',
    '    prompt: Triage',
    '    eval:',
    '      resource_constraints:',
    '        required_resources: ["skill://issue-triage/routing.md"]',
    '        forbidden_resources: [{ uri: "docs://internal", server: tracker }]',
    '      skill_constraints:',
    `        required_skills: [{ uri: "${skill}", server: tracker }]`
  ];

  it('loads both rule groups from YAML unchanged', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-config-'));
    try {
      const configPath = join(dir, 'config.yaml');
      writeFileSync(configPath, yamlLines('skill://issue-triage/SKILL.md').join('\n'), 'utf8');
      expect(loadConfig(configPath).config.scenarios[0].eval).toEqual({
        resource_constraints: {
          required_resources: ['skill://issue-triage/routing.md'],
          forbidden_resources: [{ uri: 'docs://internal', server: 'tracker' }]
        },
        skill_constraints: {
          required_skills: [{ uri: 'skill://issue-triage/SKILL.md', server: 'tracker' }]
        }
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects a skill entry that is not a SKILL.md URI on load and on write', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcplab-config-'));
    try {
      const configPath = join(dir, 'config.yaml');
      writeFileSync(configPath, yamlLines('skill://issue-triage/routing.md').join('\n'), 'utf8');
      expect(() => loadConfig(configPath)).toThrow('SKILL.md URI');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(() =>
      normalizeSourceConfig(
        {
          scenarios: [
            {
              id: 'triage',
              prompt: 'Triage',
              eval: { skill_constraints: { required_skills: ['skill://x/routing.md'] } }
            }
          ]
        } as any,
        { forWrite: true }
      )
    ).toThrow('SKILL.md URI');
  });
});
