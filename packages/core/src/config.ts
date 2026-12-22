import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parse } from 'yaml';
import {
  NO_EVALUATION_AGENTS_MESSAGE,
  findUndeclaredDefaultAgents
} from './run-agent-selection.js';
import { validateEvalToolRules } from './tool-rule-expressions.js';
import { validateEvalResourceRules } from './resource-checks.js';
import {
  ATTACHMENT_MEDIA_TYPE_BY_EXTENSION,
  attachmentExtensionFromPath,
  attachmentTypeFromMediaType,
  inferAttachmentMediaType,
  validateRuntimeAttachmentContract
} from './attachments.js';
import type {
  AgentInlineEntry,
  AgentListEntry,
  AgentRefEntry,
  EvalConfig,
  ExecutableEvalConfig,
  ScenarioAttachment,
  SourceScenarioAttachment,
  Scenario,
  ScenarioListEntry,
  ScenarioRefEntry,
  SourceScenario,
  ServerConfig,
  ServerInlineEntry,
  ServerListEntry,
  ServerRefEntry,
  SourceEvalConfig
} from './types.js';

/** Runtime fields every server projection carries; add new server settings here. */
function serverConfigFields(
  server: Pick<ServerConfig, 'transport' | 'url' | 'auth' | 'inspectr'>
): ServerConfig {
  return {
    transport: server.transport,
    url: server.url,
    auth: server.auth,
    ...(server.inspectr ? { inspectr: server.inspectr } : {})
  };
}

const TEST_CASES_DIR = 'test-cases';
const LEGACY_SCENARIOS_DIR = 'scenarios';

function resolveAttachmentPaths(scenarios: SourceScenario[], bundleRoot: string): void {
  for (const scenario of scenarios) {
    if (!scenario.attachments?.length) continue;
    scenario.attachments = scenario.attachments.map(
      (att: SourceScenarioAttachment): ScenarioAttachment => {
        if (!att.path && !att.data && !att.url) {
          throw new Error(
            `Attachment in scenario "${scenario.id}" has no path, data, or url — at least one is required`
          );
        }
        const ext = attachmentExtensionFromPath(att.path);
        if (att.path && !att.media_type && (!ext || !(ext in ATTACHMENT_MEDIA_TYPE_BY_EXTENSION))) {
          const detail = ext ? `unsupported file extension ".${ext}"` : 'no file extension';
          throw new Error(
            `Attachment in scenario "${scenario.id}" has ${detail}. ` +
              `Supported extensions: ${Object.keys(ATTACHMENT_MEDIA_TYPE_BY_EXTENSION)
                .map((e) => `.${e}`)
                .join(', ')}`
          );
        }
        const media_type = inferAttachmentMediaType(att) ?? 'application/octet-stream';
        const type = attachmentTypeFromMediaType(media_type);
        if (att.url && !att.path && !att.data) {
          validateRuntimeAttachmentContract(
            { type, media_type, url: att.url, data: att.data },
            `URL-only attachment in scenario "${scenario.id}"`
          );
        }
        if (att.path) {
          const fileData = readFileSync(resolve(bundleRoot, att.path));
          return {
            type,
            media_type,
            data: fileData.toString('base64'),
            url: att.url,
            name: att.name
          };
        }
        return {
          type,
          media_type,
          data: att.data ?? '',
          url: att.url || undefined,
          name: att.name
        };
      }
    );
  }
}

export function loadConfig(
  path: string,
  options?: { bundleRoot?: string; agentOverrides?: EvalConfig['agents'] }
): {
  config: EvalConfig;
  declaredAgentNames: string[];
  sourceConfig: SourceEvalConfig;
  hash: string;
  raw: string;
  bundleRoot: string;
  warnings: string[];
} {
  const raw = readFileSync(path, 'utf8');
  const sourceConfig = parse(raw) as SourceEvalConfig;

  if (!sourceConfig || typeof sourceConfig !== 'object') {
    throw new Error('Invalid config: expected object');
  }
  const { config: normalizedSource, warnings: normalizeWarnings } =
    normalizeSourceConfig(sourceConfig);
  const bundleRoot = options?.bundleRoot ? resolve(options.bundleRoot) : detectBundleRoot(path);
  const { config, warnings: resolveWarnings } = resolveReferences(
    normalizedSource,
    path,
    options?.bundleRoot,
    options?.agentOverrides
  );
  const hash = createHash('sha256').update(stableStringify(config)).digest('hex');
  return {
    config,
    declaredAgentNames: Object.keys(config.agents),
    sourceConfig: normalizedSource,
    hash,
    raw,
    bundleRoot,
    warnings: [...normalizeWarnings, ...resolveWarnings]
  };
}

export function selectScenarios<T extends { scenarios: Array<{ id: string }> }>(
  config: T,
  scenarioId?: string
): T {
  if (!scenarioId) return config;
  const scenarios = config.scenarios.filter((s) => s.id === scenarioId);
  if (scenarios.length === 0) {
    throw new Error(`Scenario not found: ${scenarioId}`);
  }
  return { ...config, scenarios } as T;
}

function resolveReferences(
  sourceConfig: SourceEvalConfig,
  configPath: string,
  bundleRootOverride?: string,
  agentOverrides?: EvalConfig['agents']
): { config: EvalConfig; warnings: string[] } {
  const bundleRoot = bundleRootOverride
    ? resolve(bundleRootOverride)
    : detectBundleRoot(configPath);
  const warnings: string[] = [];
  const { servers: libraryServers, agents: storedLibraryAgents } =
    readLibraryAgentsAndServers(bundleRoot);
  const libraryAgents = { ...storedLibraryAgents, ...agentOverrides };
  const resolvedScenarioLibrary = resolveScenarioLibraryDir(bundleRoot);
  if (resolvedScenarioLibrary.usedLegacy) {
    warnings.push("Using legacy library folder 'scenarios'; migrate to 'test-cases'.");
  }
  const libraryScenarios = readScenarioLibrary(resolvedScenarioLibrary.path);

  const missingServerRefs: string[] = [];
  const resolvedServers: Record<string, EvalConfig['servers'][string]> = {};
  const seenServerNames = new Set<string>();
  for (const entry of sourceConfig.servers ?? []) {
    if (isServerRefEntry(entry)) {
      const ref = String(entry.ref || '').trim();
      if (!ref) {
        missingServerRefs.push('(empty-ref)');
        continue;
      }
      const server = libraryServers[ref];
      if (!server) {
        missingServerRefs.push(ref);
        continue;
      }
      if (seenServerNames.has(ref)) {
        throw new Error(`Duplicate server name detected while resolving refs: ${ref}`);
      }
      seenServerNames.add(ref);
      resolvedServers[ref] = server;
      continue;
    }
    const inlineId = String((entry as { id?: unknown; name?: unknown }).id ?? '').trim();
    const legacyName = String((entry as { name?: unknown }).name ?? '').trim();
    const resolvedId = inlineId || legacyName;
    if (!resolvedId) {
      throw new Error('Invalid config: inline server is missing required id');
    }
    if (seenServerNames.has(resolvedId)) {
      throw new Error(`Duplicate server id detected: ${resolvedId}`);
    }
    seenServerNames.add(resolvedId);
    resolvedServers[resolvedId] = {
      ...serverConfigFields(entry)
    };
  }

  const missingAgentRefs: string[] = [];
  const resolvedAgents: Record<string, EvalConfig['agents'][string]> = {};
  const seenAgentNames = new Set<string>();
  for (const entry of sourceConfig.agents ?? []) {
    if (isAgentRefEntry(entry)) {
      const ref = String(entry.ref || '').trim();
      if (!ref) {
        missingAgentRefs.push('(empty-ref)');
        continue;
      }
      const agent = libraryAgents[ref];
      if (!agent) {
        missingAgentRefs.push(ref);
        continue;
      }
      if (seenAgentNames.has(ref)) {
        throw new Error(`Duplicate agent name detected while resolving refs: ${ref}`);
      }
      seenAgentNames.add(ref);
      resolvedAgents[ref] = agent;
      continue;
    }
    const inlineId = String((entry as { id?: unknown; name?: unknown }).id ?? '').trim();
    const legacyName = String((entry as { name?: unknown }).name ?? '').trim();
    const resolvedId = inlineId || legacyName;
    if (!resolvedId) {
      throw new Error('Invalid config: inline agent is missing required id');
    }
    if (seenAgentNames.has(resolvedId)) {
      throw new Error(`Duplicate agent id detected: ${resolvedId}`);
    }
    seenAgentNames.add(resolvedId);
    resolvedAgents[resolvedId] = normalizeAgentDefinition(
      entry as unknown as Record<string, unknown>,
      resolvedId
    );
  }

  type ResolvedScenarioDraft = SourceScenario & { servers?: string[] };
  const resolvedScenarios: ResolvedScenarioDraft[] = [];
  const seenScenarioIds = new Set<string>();
  const missingScenarioRefs: string[] = [];

  for (const entry of sourceConfig.scenarios ?? []) {
    if (isScenarioRefEntry(entry)) {
      const ref = String(entry.ref || '').trim();
      if (!ref) {
        missingScenarioRefs.push('(empty-ref)');
        continue;
      }
      const scenario = libraryScenarios[ref];
      if (!scenario) {
        missingScenarioRefs.push(ref);
        continue;
      }
      const scenarioCopy: ResolvedScenarioDraft = {
        ...scenario,
        ...(scenario.mcp_servers ? { mcp_servers: [...scenario.mcp_servers] } : {})
      };
      const rawOverlayMcpServers = (entry as { mcp_servers?: unknown }).mcp_servers;
      if (Array.isArray(rawOverlayMcpServers)) {
        scenarioCopy.mcp_servers = rawOverlayMcpServers as ServerListEntry[];
        if (rawOverlayMcpServers.length === 0) {
          // Explicit empty overlay clears inherited runtime server bindings.
          scenarioCopy.servers = [];
        }
      }
      if (seenScenarioIds.has(scenarioCopy.id)) {
        throw new Error(`Duplicate scenario id detected while resolving refs: ${scenarioCopy.id}`);
      }
      seenScenarioIds.add(scenarioCopy.id);
      resolvedScenarios.push(scenarioCopy);
      continue;
    }

    const inline = entry as SourceScenario;
    const inlineId = String(inline.id || '').trim();
    if (!inlineId) {
      throw new Error('Invalid config: inline scenario is missing required id');
    }
    if (seenScenarioIds.has(inlineId)) {
      throw new Error(`Duplicate scenario id detected: ${inlineId}`);
    }
    seenScenarioIds.add(inlineId);
    resolvedScenarios.push(
      inline.mcp_servers ? { ...inline, mcp_servers: [...inline.mcp_servers] } : { ...inline }
    );
  }

  for (const scenario of resolvedScenarios) {
    validateEvalToolRules(scenario.eval, `Scenario "${scenario.id}"`);
    validateEvalResourceRules(scenario.eval, `Scenario "${scenario.id}"`);
  }
  resolveAttachmentPaths(resolvedScenarios, bundleRoot);

  // --- Resolve mcp_servers from scenarios and build server union ---
  const scenarioServerUnion: Record<string, EvalConfig['servers'][string]> = {};

  for (const scenario of resolvedScenarios) {
    if (!scenario.mcp_servers || scenario.mcp_servers.length === 0) {
      scenario.servers = Array.isArray(scenario.servers) ? [...scenario.servers] : [];
      continue;
    }
    const resolvedIds: string[] = [];
    for (const entry of scenario.mcp_servers) {
      if (isServerRefEntry(entry)) {
        const ref = String((entry as ServerRefEntry).ref || '').trim();
        const server = libraryServers[ref];
        if (!server) {
          throw new Error(`Unresolved mcp_servers ref "${ref}" in scenario "${scenario.id}"`);
        }
        if (scenarioServerUnion[ref]) {
          if (stableStringify(scenarioServerUnion[ref]) !== stableStringify(server)) {
            throw new Error(
              `Conflicting mcp_servers definition for id: ${ref} (first seen in a prior scenario, differs in scenario "${scenario.id}")`
            );
          }
        } else {
          scenarioServerUnion[ref] = server;
        }
        resolvedIds.push(ref);
      } else {
        const inlineEntry = entry as ServerInlineEntry;
        const id = inlineEntry.id;
        const inlineConfig: EvalConfig['servers'][string] = {
          ...serverConfigFields(inlineEntry)
        };
        if (scenarioServerUnion[id]) {
          if (stableStringify(scenarioServerUnion[id]) !== stableStringify(inlineConfig)) {
            throw new Error(
              `Conflicting mcp_servers definition for id: ${id} (differs in scenario "${scenario.id}")`
            );
          }
        } else {
          scenarioServerUnion[id] = inlineConfig;
        }
        resolvedIds.push(id);
      }
    }
    scenario.servers = resolvedIds;
  }

  // Merge scenario server union into resolvedServers (conflict check against legacy top-level pool)
  for (const [id, cfg] of Object.entries(scenarioServerUnion)) {
    if (resolvedServers[id] && stableStringify(resolvedServers[id]) !== stableStringify(cfg)) {
      throw new Error(
        `Conflicting server definition for id "${id}": top-level servers and mcp_servers define it differently`
      );
    }
    resolvedServers[id] = cfg;
  }

  // Legacy: validate that scenarios still using servers: string[] have all IDs resolvable
  for (const scenario of resolvedScenarios) {
    if (!scenario.mcp_servers) {
      for (const id of scenario.servers ?? []) {
        if (!resolvedServers[id]) {
          throw new Error(
            `Scenario "${scenario.id}" references server "${id}" which is not defined in servers or mcp_servers`
          );
        }
      }
    }
  }

  const missingMessages: string[] = [];
  if (missingServerRefs.length > 0) {
    missingMessages.push(`servers refs: ${missingServerRefs.join(', ')}`);
  }
  if (missingAgentRefs.length > 0) {
    missingMessages.push(`agents refs: ${missingAgentRefs.join(', ')}`);
  }
  if (missingScenarioRefs.length > 0) {
    missingMessages.push(`scenarios refs: ${missingScenarioRefs.join(', ')}`);
  }
  const defaultAgents = sourceConfig.run_defaults?.selected_agents ?? [];
  const missingDefaultAgents = findUndeclaredDefaultAgents(
    Object.keys(resolvedAgents),
    defaultAgents
  );
  if (missingDefaultAgents.length > 0) {
    missingMessages.push(`run_defaults.selected_agents: ${missingDefaultAgents.join(', ')}`);
  }
  if (
    sourceConfig.run_defaults?.selected_agents &&
    sourceConfig.run_defaults.selected_agents.length === 0
  ) {
    missingMessages.push('run_defaults.selected_agents must include at least one valid agent');
  }
  if (missingMessages.length > 0) {
    throw new Error(`Unresolved config references (${bundleRoot}): ${missingMessages.join(' | ')}`);
  }

  return {
    config: {
      ...sourceConfig,
      servers: resolvedServers,
      agents: resolvedAgents,
      scenarios: resolvedScenarios as Scenario[]
    },
    warnings
  };
}

export function readLibraryAgentsAndServers(bundleRoot: string): {
  servers: EvalConfig['servers'];
  agents: EvalConfig['agents'];
} {
  const root = resolve(bundleRoot);
  return {
    servers: normalizeLibraryServers(readYaml<unknown>(join(root, 'servers.yaml'), {})),
    agents: normalizeLibraryAgents(readYaml<unknown>(join(root, 'agents.yaml'), {}))
  };
}

export function normalizeSourceConfig(
  sourceConfig: SourceEvalConfig,
  options?: { forWrite?: boolean }
): {
  config: SourceEvalConfig;
  warnings: string[];
} {
  const warnings: string[] = [];
  const sourceConfigRecord = sourceConfig as unknown as Record<string, unknown>;
  if ('server_refs' in sourceConfigRecord) {
    throw new Error('Invalid config: server_refs is not supported; use servers[{ ref: "<id>" }]');
  }
  if ('agent_refs' in sourceConfigRecord) {
    throw new Error('Invalid config: agent_refs is not supported; use agents[{ ref: "<id>" }]');
  }
  if ('scenario_refs' in sourceConfigRecord) {
    throw new Error(
      'Invalid config: scenario_refs is not supported; use scenarios[{ ref: "<id>" }]'
    );
  }
  const legacyPinnedAgents = new Set<string>();
  const rawServers = (sourceConfig as { servers?: unknown }).servers;
  const serversInput = Array.isArray(rawServers) ? rawServers : [];
  const normalizedServers: ServerListEntry[] = [];
  if (Array.isArray(rawServers)) {
    for (const rawServer of serversInput) {
      const server = rawServer as ServerListEntry;
      if (isServerRefEntry(server)) {
        const ref = String(server.ref ?? '').trim();
        if (!ref) throw new Error('Invalid config: server ref must be a non-empty id');
        normalizedServers.push({ ref });
        continue;
      }
      const inlineId = String((server as ServerInlineEntry).id ?? '').trim();
      const legacyName = String((server as ServerInlineEntry).name ?? '').trim();
      const resolvedId = inlineId || legacyName;
      if (!resolvedId) throw new Error('Invalid config: inline server is missing required id');
      if (!inlineId && legacyName) {
        warnings.push(`Legacy inline server.name migrated to server.id: ${legacyName}`);
      }
      const inlineServer = server as ServerInlineEntry;
      normalizedServers.push({
        id: resolvedId,
        name: legacyName || undefined,
        ...serverConfigFields(inlineServer)
      });
    }
  } else {
    const legacyInlineServers =
      rawServers && typeof rawServers === 'object' && !Array.isArray(rawServers)
        ? (rawServers as Record<string, EvalConfig['servers'][string]>)
        : {};
    for (const [name, server] of Object.entries(legacyInlineServers)) {
      normalizedServers.push({
        id: name,
        name:
          typeof (server as { name?: unknown }).name === 'string'
            ? String((server as { name?: unknown }).name)
            : undefined,
        ...serverConfigFields(server)
      });
    }
    if (Object.keys(legacyInlineServers).length > 0) {
      warnings.push('Legacy servers object map was migrated into servers[] entries.');
    }
  }
  if (normalizedServers.length > 0) {
    warnings.push(
      'top-level servers is deprecated; move server definitions to scenario mcp_servers entries.'
    );
  }
  const scenariosInput = Array.isArray(sourceConfig.scenarios) ? sourceConfig.scenarios : [];
  const rawAgents = (sourceConfig as { agents?: unknown }).agents;
  const agentsInput = Array.isArray(rawAgents) ? rawAgents : [];
  const normalizedAgents: AgentListEntry[] = [];
  if (Array.isArray(rawAgents)) {
    for (const rawAgent of agentsInput) {
      const agent = rawAgent as AgentListEntry;
      if (isAgentRefEntry(agent)) {
        const ref = String(agent.ref ?? '').trim();
        if (!ref) throw new Error('Invalid config: agent ref must be a non-empty id');
        normalizedAgents.push({ ref });
        continue;
      }
      const inlineId = String((agent as AgentInlineEntry).id ?? '').trim();
      const legacyName = String((agent as AgentInlineEntry).name ?? '').trim();
      const resolvedId = inlineId || legacyName;
      if (!resolvedId) throw new Error('Invalid config: inline agent is missing required id');
      if (!inlineId && legacyName) {
        warnings.push(`Legacy inline agent.name migrated to agent.id: ${legacyName}`);
      }
      normalizedAgents.push({
        id: resolvedId,
        ...normalizeAgentDefinition(agent as unknown as Record<string, unknown>, resolvedId)
      });
    }
  } else {
    const legacyInlineAgents =
      rawAgents && typeof rawAgents === 'object' && !Array.isArray(rawAgents)
        ? (rawAgents as Record<string, EvalConfig['agents'][string]>)
        : {};
    for (const [name, agent] of Object.entries(legacyInlineAgents)) {
      normalizedAgents.push({
        id: name,
        ...normalizeAgentDefinition(agent as unknown as Record<string, unknown>, name)
      });
    }
    if (Object.keys(legacyInlineAgents).length > 0) {
      warnings.push('Legacy agents object map was migrated into agents[] entries.');
    }
  }
  const normalizedScenarios: ScenarioListEntry[] = [];
  for (const scenario of scenariosInput) {
    if (isScenarioRefEntry(scenario)) {
      const rawRefScenario = scenario as unknown as Record<string, unknown>;
      const ref = String((scenario as ScenarioRefEntry).ref ?? '').trim();
      if (!ref) throw new Error('Invalid config: scenario ref must be a non-empty id');
      const invalidKeys = Object.keys(rawRefScenario).filter(
        (key) => key !== 'ref' && key !== 'mcp_servers'
      );
      if (invalidKeys.length > 0) {
        throw new Error(
          `Invalid config: referenced scenario "${ref}" contains unsupported fields: ${invalidKeys.join(
            ', '
          )}`
        );
      }
      const rawMcpServers = (scenario as { mcp_servers?: unknown }).mcp_servers;
      const normalizedRefScenario: ScenarioRefEntry = { ref };
      if (Array.isArray(rawMcpServers)) {
        normalizedRefScenario.mcp_servers = normalizeMcpServerEntries(rawMcpServers);
      }
      normalizedScenarios.push(normalizedRefScenario);
      continue;
    }
    const rawScenario = scenario as SourceScenario & { agent?: unknown };
    if (options?.forWrite) {
      validateEvalToolRules(rawScenario.eval, `Scenario "${rawScenario.id}"`);
      validateEvalResourceRules(rawScenario.eval, `Scenario "${rawScenario.id}"`);
    }
    const legacyServers = Array.isArray(rawScenario.servers) ? rawScenario.servers : [];
    const rawMcpServers = (rawScenario as { mcp_servers?: unknown }).mcp_servers;
    if (legacyServers.length > 0 && Array.isArray(rawMcpServers) && rawMcpServers.length > 0) {
      throw new Error(
        `Invalid config: inline scenario "${rawScenario.id}" cannot define both servers and mcp_servers`
      );
    }
    const nextScenario: SourceScenario = {
      id: rawScenario.id,
      name: rawScenario.name,
      prompt: rawScenario.prompt,
      attachments: rawScenario.attachments,
      eval: rawScenario.eval,
      extract: rawScenario.extract
    };
    if (legacyServers.length > 0) {
      nextScenario.servers = legacyServers;
    }
    const legacyAgent = typeof rawScenario.agent === 'string' ? rawScenario.agent.trim() : '';
    if (legacyAgent) legacyPinnedAgents.add(legacyAgent);
    // Propagate mcp_servers if present in raw YAML
    if (Array.isArray(rawMcpServers)) {
      nextScenario.mcp_servers = normalizeMcpServerEntries(rawMcpServers);
    }
    normalizedScenarios.push(nextScenario);
  }

  const normalized: SourceEvalConfig = {
    ...sourceConfig,
    name:
      typeof (sourceConfig as { name?: unknown }).name === 'string'
        ? String((sourceConfig as { name?: unknown }).name).trim() || undefined
        : undefined,
    description:
      typeof (sourceConfig as { description?: unknown }).description === 'string'
        ? String((sourceConfig as { description?: unknown }).description).trim() || undefined
        : undefined,
    servers: normalizedServers,
    agents: normalizedAgents,
    scenarios: normalizedScenarios
  };

  if (!Array.isArray(normalized.servers)) {
    throw new Error('Invalid config: servers must be an array');
  }
  if (!Array.isArray(normalized.agents)) {
    throw new Error('Invalid config: agents must be an array');
  }
  if (!Array.isArray(normalized.scenarios)) {
    throw new Error('Invalid config: scenarios must be an array');
  }
  if (
    normalized.run_defaults &&
    (typeof normalized.run_defaults !== 'object' || Array.isArray(normalized.run_defaults))
  ) {
    throw new Error('Invalid config: run_defaults must be an object');
  }
  if (
    normalized.run_defaults?.selected_agents !== undefined &&
    !Array.isArray(normalized.run_defaults.selected_agents)
  ) {
    throw new Error('Invalid config: run_defaults.selected_agents must be an array');
  }

  if (legacyPinnedAgents.size > 0) {
    const migrated = new Set<string>(normalized.run_defaults?.selected_agents ?? []);
    for (const agent of legacyPinnedAgents) migrated.add(agent);
    normalized.run_defaults = {
      ...(normalized.run_defaults ?? {}),
      selected_agents: Array.from(migrated)
    };
    warnings.push(
      `Legacy scenario.agent was migrated to run_defaults.selected_agents (union): ${Array.from(
        legacyPinnedAgents
      ).join(', ')}`
    );
  }
  if (normalized.run_defaults?.selected_agents) {
    normalized.run_defaults.selected_agents = normalized.run_defaults.selected_agents
      .map((v) => String(v).trim())
      .filter(Boolean);
  }

  return { config: normalized, warnings };
}

function readYaml<T>(path: string, fallback: T): T {
  if (!existsSync(path)) return fallback;
  try {
    const raw = readFileSync(path, 'utf8');
    return (parse(raw) as T) ?? fallback;
  } catch {
    return fallback;
  }
}

export function normalizeLibraryServers(
  raw: unknown
): Record<string, EvalConfig['servers'][string]> {
  const out: Record<string, EvalConfig['servers'][string]> = {};
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (!entry || typeof entry !== 'object') continue;
      const server = entry as {
        id?: unknown;
        name?: unknown;
        transport?: EvalConfig['servers'][string]['transport'];
        url?: string;
        auth?: EvalConfig['servers'][string]['auth'];
        inspectr?: EvalConfig['servers'][string]['inspectr'];
      };
      const id = String(server.id ?? server.name ?? '').trim();
      if (!id || !server.transport || !server.url) continue;
      out[id] = {
        name: typeof server.name === 'string' ? server.name : undefined,
        ...serverConfigFields({ ...server, transport: server.transport, url: server.url })
      };
    }
    return out;
  }
  if (!raw || typeof raw !== 'object') return out;
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue;
    const server = value as EvalConfig['servers'][string];
    if (!server.transport || !server.url) continue;
    out[id] = {
      name: typeof server.name === 'string' ? server.name : undefined,
      ...serverConfigFields(server)
    };
  }
  return out;
}

function normalizeAgentDefinition(
  raw: Record<string, unknown>,
  id: string
): EvalConfig['agents'][string] {
  if (raw.type === 'browser') {
    const betweenScenarios =
      raw.new_conversation_between_scenarios ?? raw.newConversationBetweenScenarios;
    if (!raw.url) throw new Error(`Browser agent ${id} requires a url`);
    if (typeof raw.provider !== 'string' || !raw.provider.trim()) {
      throw new Error(`Browser agent ${id} requires a provider`);
    }
    return {
      type: 'browser',
      name: typeof raw.name === 'string' ? raw.name : undefined,
      provider: raw.provider,
      url: String(raw.url),
      ...(typeof betweenScenarios === 'boolean'
        ? { newConversationBetweenScenarios: betweenScenarios }
        : {})
    };
  }
  if (!raw.provider || !raw.model) throw new Error(`LLM agent ${id} requires a provider and model`);
  if (raw.provider === 'azure_foundry' && (typeof raw.model !== 'string' || !raw.model.trim())) {
    throw new Error(`Azure Foundry agent ${id} requires a deployment name`);
  }
  if (
    raw.provider !== 'openai' &&
    raw.provider !== 'anthropic' &&
    raw.provider !== 'azure_openai' &&
    raw.provider !== 'azure_foundry'
  ) {
    throw new Error(`LLM agent ${id} has unsupported provider: ${String(raw.provider)}`);
  }
  const promptCache = normalizePromptCache(raw.prompt_cache, raw.provider, id);
  return {
    name: typeof raw.name === 'string' ? raw.name : undefined,
    provider: raw.provider,
    model: raw.provider === 'azure_foundry' ? String(raw.model).trim() : String(raw.model),
    ...(typeof raw.temperature === 'number' ? { temperature: raw.temperature } : {}),
    ...(typeof raw.max_tokens === 'number' ? { max_tokens: raw.max_tokens } : {}),
    ...(typeof raw.max_turns === 'number' ? { max_turns: raw.max_turns } : {}),
    ...(typeof raw.system === 'string' ? { system: raw.system } : {}),
    ...(promptCache ? { prompt_cache: promptCache } : {})
  };
}

function normalizePromptCache(
  value: unknown,
  provider: unknown,
  id: string
): { enabled: boolean; ttl?: '5m' | '1h' } | undefined {
  if (value === undefined) return undefined;
  if (provider !== 'anthropic' || !value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`Agent ${id}: prompt_cache requires an Anthropic agent and an object`);
  }
  const { enabled, ttl } = value as Record<string, unknown>;
  if (
    Object.keys(value).some((key) => key !== 'enabled' && key !== 'ttl') ||
    typeof enabled !== 'boolean' ||
    (ttl !== undefined && ttl !== '5m' && ttl !== '1h')
  ) {
    throw new Error(`Agent ${id}: prompt_cache requires enabled and an optional 5m or 1h ttl`);
  }
  return { enabled, ...(ttl ? { ttl } : {}) };
}

export function normalizeLibraryAgents(raw: unknown): Record<string, EvalConfig['agents'][string]> {
  const out: Record<string, EvalConfig['agents'][string]> = {};
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (!entry || typeof entry !== 'object') continue;
      const agent = entry as Record<string, unknown>;
      const id = String(agent.id ?? agent.name ?? '').trim();
      if (!id) continue;
      if (agent.type === 'browser' || (agent.provider && agent.model)) {
        out[id] = normalizeAgentDefinition(agent, id);
      }
    }
    return out;
  }
  if (!raw || typeof raw !== 'object') return out;
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue;
    const agent = value as Record<string, unknown>;
    if (agent.type === 'browser') {
      out[id] = normalizeAgentDefinition(agent, id);
    } else if (agent.provider && agent.model) {
      out[id] = normalizeAgentDefinition(agent, id);
    }
  }
  return out;
}

function readScenarioLibrary(scenariosDir: string): Record<string, SourceScenario> {
  if (!existsSync(scenariosDir)) return {};
  const out: Record<string, SourceScenario> = {};
  const files = readdirSync(scenariosDir).filter(
    (name) => name.endsWith('.yaml') || name.endsWith('.yml')
  );
  for (const file of files) {
    const scenario = readYaml<SourceScenario | null>(join(scenariosDir, file), null);
    if (!scenario || !scenario.id) continue;
    out[scenario.id] = scenario;
  }
  return out;
}

export function resolveScenarioLibraryDir(bundleRoot: string): {
  path: string;
  usedLegacy: boolean;
} {
  const testCasesPath = join(bundleRoot, TEST_CASES_DIR);
  if (existsSync(testCasesPath)) {
    return { path: testCasesPath, usedLegacy: false };
  }
  const legacyScenariosPath = join(bundleRoot, LEGACY_SCENARIOS_DIR);
  return { path: legacyScenariosPath, usedLegacy: existsSync(legacyScenariosPath) };
}

function detectBundleRoot(configPath: string): string {
  const abs = resolve(configPath);
  const configDir = dirname(abs);
  if (
    configDir.endsWith('/configs') ||
    configDir.endsWith('\\configs') ||
    configDir.endsWith('/evals') ||
    configDir.endsWith('\\evals')
  ) {
    return dirname(configDir);
  }
  return configDir;
}

function stableStringify(value: unknown): string {
  return JSON.stringify(sortDeep(value));
}

export function hashConfig(config: EvalConfig): string {
  return createHash('sha256').update(stableStringify(config)).digest('hex');
}

function sortDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => sortDeep(item)) as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = sortDeep((value as Record<string, unknown>)[key]);
    }
    return out as T;
  }
  return value;
}

export function expandConfigForAgents(
  config: EvalConfig,
  requestedAgents?: string[]
): ExecutableEvalConfig {
  const selectedAgents = requestedAgents ?? Object.keys(config.agents);
  if (selectedAgents.length === 0) {
    throw new Error(NO_EVALUATION_AGENTS_MESSAGE);
  }
  const missing = selectedAgents.filter((agent) => !config.agents[agent]);
  if (missing.length > 0) {
    throw new Error(
      `Unknown agents: ${missing.join(', ')}. Available: ${Object.keys(config.agents).join(', ')}`
    );
  }
  const inlineScenarios = config.scenarios.filter(
    (scenario): scenario is Scenario => !isScenarioRefEntry(scenario)
  );
  if (inlineScenarios.length !== config.scenarios.length) {
    throw new Error('Config contains unresolved scenario refs; resolve config before expansion');
  }
  const scenarios = inlineScenarios.flatMap((scenario) =>
    selectedAgents.map((agent) => ({
      ...scenario,
      agent,
      scenario_exec_id: `${scenario.id}-${agent}`
    }))
  );
  return { ...config, scenarios };
}

function isScenarioRefEntry(entry: ScenarioListEntry): entry is ScenarioRefEntry {
  return Boolean(entry && typeof entry === 'object' && 'ref' in entry);
}

function isAgentRefEntry(entry: AgentListEntry): entry is AgentRefEntry {
  return Boolean(entry && typeof entry === 'object' && 'ref' in entry);
}

function isServerRefEntry(entry: ServerListEntry): entry is ServerRefEntry {
  return Boolean(entry && typeof entry === 'object' && 'ref' in entry);
}

function normalizeMcpServerEntries(rawMcpServers: unknown[]): ServerListEntry[] {
  const normalizedMcpServers: ServerListEntry[] = [];
  for (const entry of rawMcpServers) {
    if (isServerRefEntry(entry as ServerListEntry)) {
      const ref = String((entry as ServerRefEntry).ref ?? '').trim();
      if (!ref) throw new Error('Invalid config: mcp_servers ref must be a non-empty id');
      normalizedMcpServers.push({ ref });
    } else {
      const inlineEntry = entry as ServerInlineEntry;
      const id = String(inlineEntry.id ?? '').trim();
      if (!id) {
        throw new Error('Invalid config: inline mcp_servers entry is missing required id');
      }
      if (!inlineEntry.transport) {
        throw new Error(`Invalid config: mcp_servers entry "${id}" is missing transport`);
      }
      if (!inlineEntry.url) {
        throw new Error(`Invalid config: mcp_servers entry "${id}" is missing url`);
      }
      normalizedMcpServers.push({
        id,
        ...serverConfigFields(inlineEntry)
      });
    }
  }
  return normalizedMcpServers;
}
