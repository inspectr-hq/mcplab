import OpenAI from 'openai';
import Anthropic from '@anthropic-ai/sdk';
import {
  DEFAULT_ANTHROPIC_MAX_TOKENS,
  DEFAULT_AZURE_OPENAI_API_VERSION
} from './server-constants.js';
import { resolveAzureFoundryConnection, resolveAzureOpenAIDeployment } from './azure-config.js';
import { AgentConnectionError } from './agent-errors.js';
import type {
  AgentConfig,
  LlmAgentConfig,
  ExecutableScenario,
  LlmMessage,
  LlmResponse,
  ScenarioAttachment,
  ToolCall,
  ResourceAccess,
  ToolDef,
  TraceMessage,
  TraceMessageContentBlock,
  TraceMessageUsage
} from './types.js';
import { isLlmAgent } from './types.js';
import type { McpClientManager } from './mcp.js';
import {
  createScenarioResourceActions,
  executeScenarioResourceAction,
  failedScenarioResourceAccesses,
  isScenarioResourceAction,
  observeServerResourceTool,
  scenarioDeclaresResourceChecks,
  scenarioResourceActionServers,
  SCENARIO_RESOURCE_ACTION_SERVER
} from './scenario-resource-actions.js';
import { isAbortError, throwIfAborted } from './abort.js';
import type { ScenarioTraceSpan } from './langsmith-tracing.js';
import { anthropicTokenUsage, openAiTokenUsage } from './llm-usage.js';

export interface AgentRunResult {
  finalText: string;
  toolSequence: string[];
  availableToolNames: string[];
  toolCalls: ToolCall[];
  toolDurationsMs: number[];
  llmDurationMs: number;
  /** Resource lists and reads, through MCPLab resource actions or server resource tools. */
  resourceAccesses: ResourceAccess[];
  traceMessages: TraceMessage[];
  traceStartedAt: string;
  traceEndedAt: string;
  traceProvider: string;
  traceModel: string;
}

export type AgentRunProgressEvent =
  | {
      type: 'llm_request_started';
      scenarioId: string;
      agentName: string;
      provider: string;
      model: string;
      turn: number;
    }
  | {
      type: 'llm_response_received';
      scenarioId: string;
      agentName: string;
      provider: string;
      model: string;
      turn: number;
      hasText: boolean;
      toolCallCount: number;
    }
  | {
      type: 'tool_call_started';
      scenarioId: string;
      agentName: string;
      server: string;
      tool: string;
      turn: number;
    }
  | {
      type: 'tool_call_finished';
      scenarioId: string;
      agentName: string;
      server: string;
      tool: string;
      turn: number;
      ok: boolean;
      durationMs: number;
    }
  | {
      type: 'final_answer';
      scenarioId: string;
      agentName: string;
      turn: number;
      hasText: boolean;
    };

interface LlmAdapter {
  chat(messages: LlmMessage[], tools: ToolDef[], options: AdapterOptions): Promise<LlmResponse>;
}

interface AdapterOptions {
  model: string;
  temperature?: number;
  max_tokens?: number;
  system?: string;
  signal?: AbortSignal;
  responseFormat?: JsonSchemaResponseFormat;
  promptCache?: LlmAgentConfig['prompt_cache'];
  cacheHistory?: boolean;
}

function toLangSmithMessage(message: LlmMessage) {
  const content: Array<Record<string, unknown>> = [];
  if (message.content) {
    content.push({ type: 'text', text: message.content });
  }
  for (const attachment of message.attachments ?? []) {
    content.push({
      type: attachment.type === 'image' ? 'image' : 'file',
      source_type: 'base64',
      data: attachment.data,
      mime_type: attachment.media_type,
      ...(attachment.name ? { name: attachment.name } : {})
    });
  }
  for (const [index, toolCall] of (message.tool_calls ?? []).entries()) {
    content.push({
      type: 'tool_call',
      id: toolCall.id ?? `tool_call_${index}`,
      name: toolCall.name,
      args: toolCall.arguments
    });
  }

  return {
    role: message.role,
    content,
    ...(message.tool_call_id ? { tool_call_id: message.tool_call_id } : {}),
    ...(message.name ? { name: message.name } : {})
  };
}

function toLangSmithResponseMessage(response: LlmResponse) {
  return {
    role: 'assistant',
    content: [
      ...(response.content ? [{ type: 'text', text: response.content }] : []),
      ...(response.tool_calls ?? []).map((toolCall, index) => ({
        type: 'tool_call',
        id: toolCall.id ?? `tool_call_${index}`,
        name: toolCall.name,
        args: toolCall.arguments
      }))
    ]
  };
}

export interface JsonSchemaResponseFormat {
  type: 'json_schema';
  json_schema: {
    name: string;
    strict: true;
    schema: Record<string, unknown>;
  };
}

export function buildSingleCheckJudgeResponseFormat(): JsonSchemaResponseFormat {
  return {
    type: 'json_schema',
    json_schema: {
      name: 'judge_result',
      strict: true,
      schema: buildJudgeResultSchema()
    }
  };
}

export function buildBatchJudgeResponseFormat(
  includeInconclusive = false
): JsonSchemaResponseFormat {
  return {
    type: 'json_schema',
    json_schema: {
      name: 'judge_batch_result',
      strict: true,
      schema: buildJudgeBatchResultSchema(includeInconclusive)
    }
  };
}

function buildJudgeResultSchema() {
  return {
    type: 'object',
    properties: {
      pass: { type: 'boolean' },
      reason: { type: 'string' }
    },
    required: ['pass', 'reason'],
    additionalProperties: false
  };
}

function buildJudgeBatchResultSchema(includeInconclusive: boolean) {
  const properties = {
    id: { type: 'string' },
    pass: { type: 'boolean' },
    ...(includeInconclusive ? { inconclusive: { type: 'boolean' } } : {}),
    reason: { type: 'string' }
  };
  return {
    type: 'object',
    properties: {
      results: {
        type: 'array',
        items: {
          type: 'object',
          properties,
          required: ['id', 'pass', ...(includeInconclusive ? ['inconclusive'] : []), 'reason'],
          additionalProperties: false
        }
      }
    },
    required: ['results'],
    additionalProperties: false
  };
}

export async function runAgentScenario(params: {
  scenario: ExecutableScenario;
  agent: AgentConfig;
  mcp: McpClientManager;
  requestId?: string;
  resolveServerRequestHeaders?: (
    serverNames: string[]
  ) => Promise<Record<string, Record<string, string>>>;
  maxTurns?: number;
  signal?: AbortSignal;
  onProgress?: (event: AgentRunProgressEvent) => void | Promise<void>;
  trace?: ScenarioTraceSpan;
}): Promise<AgentRunResult> {
  const { scenario, agent, mcp } = params;
  if (!isLlmAgent(agent))
    throw new Error(`Browser agent cannot run in the MCPLab LLM runner: ${scenario.agent}`);
  const serverRequestHeaders =
    typeof params.resolveServerRequestHeaders === 'function'
      ? ((await params.resolveServerRequestHeaders(scenario.servers)) ?? {})
      : {};
  const toolsByName = new Map<string, { server: string; tool: ToolDef }>();
  const serverTools = new Map<string, ToolDef[]>();
  for (const serverName of scenario.servers) {
    const listToolsHeaders = {
      ...(params.requestId ? { 'x-request-id': params.requestId } : {}),
      ...(serverRequestHeaders[serverName] ?? {})
    };
    const tools = await mcp.listTools(
      serverName,
      params.signal,
      Object.keys(listToolsHeaders).length > 0 ? listToolsHeaders : undefined
    );
    serverTools.set(serverName, tools);
    for (const tool of tools) {
      if (toolsByName.has(tool.name)) {
        throw new Error(`Duplicate tool name across servers: ${tool.name}`);
      }
      toolsByName.set(tool.name, { server: serverName, tool });
    }
  }
  const mcpTools = Array.from(toolsByName.values()).map((entry) => entry.tool);
  const resourceServers = scenarioDeclaresResourceChecks(scenario.eval)
    ? scenario.servers.filter((serverName) => mcp.getServerFeatures(serverName).resources)
    : [];
  const resourceActions = createScenarioResourceActions(resourceServers);
  for (const action of resourceActions) {
    if (toolsByName.has(action.name)) {
      throw new Error(`Duplicate tool name across servers: ${action.name}`);
    }
  }
  const tools = [...mcpTools, ...resourceActions];
  const isResourceAction = (name: string) =>
    resourceActions.length > 0 && isScenarioResourceAction(name);

  const adapter = createAdapter(agent);
  const messages: LlmMessage[] = [];
  if (agent.system) {
    messages.push({ role: 'system', content: agent.system });
  }
  messages.push({ role: 'user', content: scenario.prompt, attachments: scenario.attachments });
  const traceMessages: TraceMessage[] = [
    {
      role: 'user',
      ts: new Date().toISOString(),
      content: [
        { type: 'text', text: scenario.prompt },
        ...(scenario.attachments ?? []).map((a) =>
          a.type === 'image' || a.media_type === 'application/pdf'
            ? { type: a.type, media_type: a.media_type, data: a.data, name: a.name }
            : { type: 'text' as const, text: attachmentToText(a) }
        )
      ]
    }
  ];
  const traceStartedAt = new Date().toISOString();

  const toolSequence: string[] = [];
  const toolCalls: ToolCall[] = [];
  const toolDurationsMs: number[] = [];
  const resourceAccesses: ResourceAccess[] = [];
  let llmDurationMs = 0;
  let finalText = '';
  const maxTurns = params.maxTurns ?? 30;
  const emitProgress = async (event: AgentRunProgressEvent): Promise<void> => {
    if (!params.onProgress) return;
    await params.onProgress(event);
  };
  let finalAnswerTurn = 0;

  for (let turn = 0; turn < maxTurns; turn += 1) {
    await emitProgress({
      type: 'llm_request_started',
      scenarioId: scenario.id,
      agentName: scenario.agent,
      provider: agent.provider,
      model: agent.model,
      turn
    });
    const llmSpan = params.trace?.startLlm({
      turn,
      metadata: {
        ls_provider: agent.provider,
        ls_model_name: agent.model
      },
      inputs: {
        messages: messages.map(toLangSmithMessage),
        tools: tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          parameters: tool.inputSchema
        }))
      }
    });
    let response: LlmResponse;
    try {
      const requestStarted = performance.now();
      response = await adapter.chat(messages, tools, {
        model: agent.model,
        temperature: agent.temperature,
        max_tokens: agent.max_tokens,
        system: agent.system,
        promptCache: agent.prompt_cache,
        cacheHistory: turn > 0,
        signal: params.signal
      });
      llmDurationMs += performance.now() - requestStarted;
      await llmSpan?.end({
        outputs: {
          messages: [toLangSmithResponseMessage(response)],
          ...(response.usage ? { usage_metadata: response.usage } : {})
        }
      });
    } catch (error) {
      await llmSpan?.end({ error: String((error as any)?.message ?? error) });
      throw error;
    }

    const responseText = truncate((response.content ?? '').trim(), 4000);
    const toolCallNames = response.tool_calls?.map((call) => call.name) ?? [];
    await emitProgress({
      type: 'llm_response_received',
      scenarioId: scenario.id,
      agentName: scenario.agent,
      provider: agent.provider,
      model: agent.model,
      turn,
      hasText: responseText.length > 0,
      toolCallCount: toolCallNames.length
    });
    if (response.tool_calls && response.tool_calls.length > 0) {
      const assistantBlocks: TraceMessageContentBlock[] = [];
      if (responseText) assistantBlocks.push({ type: 'text', text: responseText });
      const resolvedToolCalls = response.tool_calls.map((toolCall, index) => {
        const resolved = isResourceAction(toolCall.name)
          ? { server: SCENARIO_RESOURCE_ACTION_SERVER }
          : toolsByName.get(toolCall.name);
        if (!resolved) {
          throw new Error(`Tool not found: ${toolCall.name}`);
        }
        const toolUseId = toolCall.id ?? `tool_use_${turn}_${index}`;
        assistantBlocks.push({
          type: 'tool_use',
          id: toolUseId,
          name: toolCall.name,
          input: toolCall.arguments,
          server: resolved.server
        });
        return { toolCall, resolved, toolUseId };
      });
      traceMessages.push({
        role: 'assistant',
        ts: new Date().toISOString(),
        usage: toTraceUsage(response.usage),
        content: assistantBlocks
      });
      messages.push({
        role: 'assistant',
        content: response.content ?? '',
        tool_calls: response.tool_calls
      });
      const toolResultBlocks: TraceMessageContentBlock[] = [];
      let perTurnServerHeaders: Record<string, Record<string, string>> = {};
      let perTurnHeaderResolveError: unknown;
      if (typeof params.resolveServerRequestHeaders === 'function') {
        const turnServers = Array.from(
          new Set(
            resolvedToolCalls.flatMap(({ toolCall, resolved }) =>
              isResourceAction(toolCall.name)
                ? scenarioResourceActionServers(toolCall.arguments, resourceServers)
                : [resolved.server]
            )
          )
        );
        try {
          throwIfAborted(params.signal);
          perTurnServerHeaders = (await params.resolveServerRequestHeaders(turnServers)) ?? {};
          throwIfAborted(params.signal);
        } catch (err) {
          if (isAbortError(err) || params.signal?.aborted) {
            throw err;
          }
          perTurnHeaderResolveError = err;
        }
      }
      const requestHeadersFor = (server: string) => {
        const headers = {
          ...(params.requestId ? { 'x-request-id': params.requestId } : {}),
          ...(perTurnServerHeaders[server] ?? {})
        };
        return Object.keys(headers).length > 0 ? headers : undefined;
      };
      for (const { toolCall, resolved, toolUseId } of resolvedToolCalls) {
        const resourceAction = isResourceAction(toolCall.name);
        const observedCall: ToolCall = { ...toolCall, server: resolved.server };
        // MCPLab resource actions stay out of the observed tool calls, so tool checks and
        // sequence metrics only see what the MCP servers provide.
        if (!resourceAction) toolCalls.push(observedCall);
        const toolSpan = params.trace?.startTool({
          server: resolved.server,
          tool: toolCall.name,
          inputs:
            toolCall.arguments && typeof toolCall.arguments === 'object'
              ? (toolCall.arguments as Record<string, unknown>)
              : { value: toolCall.arguments }
        });
        await emitProgress({
          type: 'tool_call_started',
          scenarioId: scenario.id,
          agentName: scenario.agent,
          server: resolved.server,
          tool: toolCall.name,
          turn
        });
        const tsStart = new Date();

        let ok = true;
        let result: any;
        if (perTurnHeaderResolveError) {
          ok = false;
          const error = `Failed to resolve MCP auth headers: ${String(
            (perTurnHeaderResolveError as any)?.message ?? perTurnHeaderResolveError
          )}`;
          result = { error };
          // The agent still requested these reads; record them so read checks see the attempt.
          if (resourceAction) {
            resourceAccesses.push(
              ...failedScenarioResourceAccesses(
                toolCall.name,
                toolCall.arguments,
                resourceServers,
                error
              )
            );
          } else {
            const access = observeServerResourceTool(
              resolved.server,
              serverTools.get(resolved.server) ?? [],
              toolCall,
              { ok: false, error }
            );
            if (access) resourceAccesses.push(access);
          }
        } else if (resourceAction) {
          const outcome = await executeScenarioResourceAction(toolCall.name, toolCall.arguments, {
            mcp,
            servers: resourceServers,
            requestHeadersFor,
            signal: params.signal
          });
          ok = outcome.ok;
          result = outcome.result;
          resourceAccesses.push(...outcome.accesses);
        } else {
          try {
            result = await mcp.callTool(resolved.server, toolCall.name, toolCall.arguments, {
              requestHeaders: requestHeadersFor(resolved.server)
            });
          } catch (err: any) {
            ok = false;
            result = { error: String(err?.message ?? err) };
          }
          const access = observeServerResourceTool(
            resolved.server,
            serverTools.get(resolved.server) ?? [],
            toolCall,
            ok ? { ok: true, result } : { ok: false, error: String(result.error) }
          );
          if (access) resourceAccesses.push(access);
        }

        recordObservedToolResult(observedCall, result, ok);
        // An MCP server reports a failed call as a normal result with isError, so `ok` alone
        // would show it as a success in the trace and progress events.
        const callFailed = observedCall.is_error === true;
        const tsEnd = new Date();
        const durationMs = tsEnd.getTime() - tsStart.getTime();
        toolResultBlocks.push({
          type: 'tool_result',
          tool_use_id: toolUseId,
          name: toolCall.name,
          server: resolved.server,
          is_error: callFailed,
          duration_ms: durationMs,
          ts_start: tsStart.toISOString(),
          ts_end: tsEnd.toISOString(),
          content: [
            {
              type: 'text',
              text: truncateToolResultContent(stringifySafe(result))
            }
          ]
        });
        await emitProgress({
          type: 'tool_call_finished',
          scenarioId: scenario.id,
          agentName: scenario.agent,
          server: resolved.server,
          tool: toolCall.name,
          turn,
          ok: !callFailed,
          durationMs
        });
        const toolOutputs =
          result && typeof result === 'object' && !Array.isArray(result)
            ? { ...(result as Record<string, unknown>), _mcplab: { ok: !callFailed, durationMs } }
            : { value: result, _mcplab: { ok: !callFailed, durationMs } };
        await toolSpan?.end({
          outputs: toolOutputs,
          ...(callFailed ? { error: String(result?.error ?? 'MCP tool call failed') } : {})
        });

        if (!resourceAction) {
          toolSequence.push(toolCall.name);
          toolDurationsMs.push(durationMs);
        }

        messages.push({
          role: 'tool',
          content: stringifySafe(result),
          tool_call_id: toolCall.id ?? toolUseId,
          name: toolCall.name
        });
      }
      if (toolResultBlocks.length > 0) {
        traceMessages.push({
          role: 'tool',
          ts: new Date().toISOString(),
          content: toolResultBlocks
        });
      }
      continue;
    }

    if (response.content || response.usage) {
      finalText = response.content ?? '';
      finalAnswerTurn = turn;
      traceMessages.push({
        role: 'assistant',
        ts: new Date().toISOString(),
        usage: toTraceUsage(response.usage),
        content: finalText ? [{ type: 'text', text: truncate(finalText, 4000) }] : []
      });
    }
    break;
  }

  await emitProgress({
    type: 'final_answer',
    scenarioId: scenario.id,
    agentName: scenario.agent,
    turn: finalAnswerTurn,
    hasText: finalText.trim().length > 0
  });

  return {
    finalText,
    toolSequence,
    availableToolNames: mcpTools.map((tool) => tool.name),
    toolCalls,
    toolDurationsMs,
    llmDurationMs: Math.round(llmDurationMs),
    resourceAccesses,
    traceMessages,
    traceStartedAt,
    traceEndedAt: new Date().toISOString(),
    traceProvider: agent.provider,
    traceModel: agent.model
  };
}

function recordObservedToolResult(call: ToolCall, result: unknown, succeeded: boolean): void {
  const isMcpError = Boolean(
    result && typeof result === 'object' && (result as { isError?: unknown }).isError === true
  );
  call.result = succeeded || isMcpError ? result : undefined;
  call.judge_output = result;
  call.is_error = !succeeded || isMcpError;
}

export async function chatWithAgent(params: {
  agent: AgentConfig;
  messages: LlmMessage[];
  tools?: ToolDef[];
  system?: string;
  signal?: AbortSignal;
  responseFormat?: JsonSchemaResponseFormat;
}): Promise<LlmResponse> {
  const { agent, messages } = params;
  if (!isLlmAgent(agent)) throw new Error('Browser agents cannot be used for LLM chat.');
  const tools = params.tools ?? [];
  const system = params.system ?? agent.system;
  const withSystem =
    system && !messages.some((message) => message.role === 'system')
      ? [{ role: 'system' as const, content: system }, ...messages]
      : messages;
  const adapter = createAdapter(agent);
  return adapter.chat(withSystem, tools, {
    model: agent.model,
    temperature: agent.temperature,
    max_tokens: agent.max_tokens,
    system,
    promptCache: agent.prompt_cache,
    signal: params.signal,
    responseFormat: params.responseFormat
  });
}

function createAdapter(agent: LlmAgentConfig): LlmAdapter {
  if (agent.provider === 'openai') {
    return new OpenAiAdapter(process.env.OPENAI_API_KEY);
  }
  if (agent.provider === 'anthropic') {
    return new AnthropicAdapter(process.env.ANTHROPIC_API_KEY);
  }
  if (agent.provider === 'azure_openai') {
    return new AzureChatAdapter({
      apiKey: process.env.AZURE_OPENAI_API_KEY,
      endpoint: process.env.AZURE_OPENAI_ENDPOINT,
      deployment: resolveAzureOpenAIDeployment(agent.model),
      apiVersion: process.env.AZURE_OPENAI_API_VERSION
    });
  }
  if (agent.provider === 'azure_foundry') {
    const deployment = agent.model.trim();
    if (!deployment) throw new Error('Azure Foundry requires a deployment name for this agent.');
    return new AzureChatAdapter({
      ...resolveAzureFoundryConnection(),
      deployment,
      v1: true
    });
  }
  throw new Error(`Unsupported provider: ${agent.provider}`);
}

class OpenAiAdapter implements LlmAdapter {
  private client: OpenAI;

  constructor(apiKey?: string) {
    if (!apiKey) throw new AgentConnectionError('missing_credentials', 'Missing OPENAI_API_KEY');
    this.client = new OpenAI({ apiKey });
  }

  async chat(
    messages: LlmMessage[],
    tools: ToolDef[],
    options: AdapterOptions
  ): Promise<LlmResponse> {
    const request = {
      model: options.model,
      messages: messages.map(toOpenAiMessage),
      tools: tools.length > 0 ? (tools.map(toOpenAiTool) as any) : undefined,
      temperature: options.temperature,
      max_tokens: options.max_tokens,
      ...(options.responseFormat ? { response_format: options.responseFormat as any } : {})
    };
    const response = await explainRejectedTemperature(options, () =>
      this.client.chat.completions.create(
        request,
        options.signal ? { signal: options.signal } : undefined
      )
    );
    const message = response.choices[0]?.message;
    const toolCalls = (message?.tool_calls ?? []).map((call: any) => ({
      id: call.id,
      name: call.function.name,
      arguments: safeJsonParse(call.function.arguments)
    }));
    return {
      content: message?.content ?? '',
      tool_calls: toolCalls.length > 0 ? toolCalls : undefined,
      raw: response,
      usage: response.usage ? openAiTokenUsage(response.usage) : undefined
    };
  }
}

class AzureChatAdapter implements LlmAdapter {
  private client: OpenAI;
  private deployment: string;
  private apiVersion: string;

  constructor(params: {
    apiKey?: string;
    endpoint?: string;
    deployment?: string;
    apiVersion?: string;
    v1?: boolean;
  }) {
    const { apiKey, endpoint, deployment, apiVersion, v1 } = params;
    if (!apiKey)
      throw new AgentConnectionError('missing_credentials', 'Missing AZURE_OPENAI_API_KEY');
    if (!endpoint)
      throw new AgentConnectionError('missing_credentials', 'Missing AZURE_OPENAI_ENDPOINT');
    if (!deployment)
      throw new AgentConnectionError('deployment', 'Missing AZURE_OPENAI_DEPLOYMENT');
    this.deployment = deployment;
    this.apiVersion = apiVersion ?? DEFAULT_AZURE_OPENAI_API_VERSION;
    this.client = new OpenAI({
      apiKey,
      baseURL: v1 ? `${endpoint}/openai/v1` : `${endpoint}/openai/deployments/${deployment}`,
      ...(!v1 ? { defaultQuery: { 'api-version': this.apiVersion } } : {})
    });
  }

  async chat(
    messages: LlmMessage[],
    tools: ToolDef[],
    options: AdapterOptions
  ): Promise<LlmResponse> {
    const baseRequest = {
      model: this.deployment,
      messages: messages.map(toOpenAiMessage),
      tools: tools.length > 0 ? (tools.map(toOpenAiTool) as any) : undefined,
      ...(options.responseFormat ? { response_format: options.responseFormat as any } : {})
    } as any;
    if (typeof options.temperature === 'number') {
      baseRequest.temperature = options.temperature;
    }

    const createWithTemperatureFallback = async (request: any) => {
      try {
        return await this.client.chat.completions.create(
          request,
          options.signal ? { signal: options.signal } : undefined
        );
      } catch (err: any) {
        const message = String(err?.message ?? '');
        const unsupportedTemperature =
          message.includes('temperature') &&
          (message.includes('not supported') || message.includes('Only the default'));
        if (!unsupportedTemperature || !('temperature' in request)) throw err;
        const { temperature: _ignored, ...withoutTemperature } = request;
        return this.client.chat.completions.create(
          withoutTemperature as any,
          options.signal ? { signal: options.signal } : undefined
        );
      }
    };

    let response;
    if (typeof options.max_tokens === 'number') {
      try {
        response = await createWithTemperatureFallback({
          ...baseRequest,
          max_completion_tokens: options.max_tokens
        } as any);
      } catch (err: any) {
        const message = String(err?.message ?? '');
        const unsupportedMaxCompletionTokens =
          message.includes('max_completion_tokens') && message.includes('not supported');
        if (!unsupportedMaxCompletionTokens) throw err;
        response = await createWithTemperatureFallback({
          ...baseRequest,
          max_tokens: options.max_tokens
        } as any);
      }
    } else {
      response = await createWithTemperatureFallback(baseRequest as any);
    }

    const message = response.choices[0]?.message;
    const toolCalls = (message?.tool_calls ?? []).map((call: any) => ({
      id: call.id,
      name: call.function.name,
      arguments: safeJsonParse(call.function.arguments)
    }));
    return {
      content: message?.content ?? '',
      tool_calls: toolCalls.length > 0 ? toolCalls : undefined,
      raw: response,
      usage: response.usage ? openAiTokenUsage(response.usage) : undefined
    };
  }
}

class AnthropicAdapter implements LlmAdapter {
  private client: Anthropic;

  constructor(apiKey?: string) {
    if (!apiKey) throw new AgentConnectionError('missing_credentials', 'Missing ANTHROPIC_API_KEY');
    this.client = new Anthropic({ apiKey });
  }

  async chat(
    messages: LlmMessage[],
    tools: ToolDef[],
    options: AdapterOptions
  ): Promise<LlmResponse> {
    const system = messages.find((msg) => msg.role === 'system')?.content ?? options.system;
    const anthroMessages = toAnthropicMessages(messages);
    const cacheControl = options.promptCache?.enabled
      ? {
          type: 'ephemeral' as const,
          ...(options.promptCache.ttl ? { ttl: options.promptCache.ttl } : {})
        }
      : undefined;
    const anthroTools = tools.map(toAnthropicTool);
    if (cacheControl && !system && anthroTools.length) {
      const last = anthroTools.length - 1;
      anthroTools[last] = { ...anthroTools[last], cache_control: cacheControl };
    }

    const response = await explainRejectedTemperature(options, () =>
      this.createWithModelFallback(
        options.model,
        {
          temperature: options.temperature,
          max_tokens: options.max_tokens ?? DEFAULT_ANTHROPIC_MAX_TOKENS,
          system:
            cacheControl && system
              ? [{ type: 'text', text: system, cache_control: cacheControl }]
              : system,
          messages: anthroMessages,
          tools: anthroTools.length > 0 ? anthroTools : undefined,
          ...(cacheControl && options.cacheHistory ? { cache_control: cacheControl } : {}),
          // output_config is an Anthropic-side structured-output field. It is not part of the
          // stable MessageCreateParams type, so it is injected via object spread. If the model
          // or API version does not honour it, the constraint is silently dropped and JSON
          // enforcement falls back to prompt engineering + extractJudgeJson heuristics.
          ...(options.responseFormat && {
            output_config: {
              format: {
                type: 'json_schema' as const,
                schema: options.responseFormat.json_schema.schema
              }
            }
          })
        },
        options.signal
      )
    );

    const toolCalls: ToolCall[] = [];
    let textContent = '';

    for (const block of response.content) {
      if (block.type === 'text') {
        textContent += block.text;
      }
      if (block.type === 'tool_use') {
        toolCalls.push({
          id: block.id,
          name: block.name,
          arguments: block.input
        });
      }
    }

    return {
      content: textContent,
      tool_calls: toolCalls.length > 0 ? toolCalls : undefined,
      raw: response,
      usage: response.usage ? anthropicTokenUsage(response.usage) : undefined
    };
  }

  private async createWithModelFallback(
    model: string,
    payload: Omit<Anthropic.Messages.MessageCreateParamsNonStreaming, 'model'>,
    signal?: AbortSignal
  ): Promise<Anthropic.Messages.Message> {
    const candidates = anthropicModelCandidates(model);
    let lastError: unknown;

    for (const candidate of candidates) {
      try {
        return await this.client.messages.create(
          {
            model: candidate,
            stream: false,
            ...payload
          },
          signal ? { signal } : undefined
        );
      } catch (error) {
        lastError = error;
        if (!isModelNotFound(error) || candidate === candidates[candidates.length - 1]) {
          break;
        }
      }
    }

    if (isModelNotFound(lastError)) {
      const tried = candidates.join(', ');
      throw new Error(
        `Anthropic model not found: '${model}' (tried: ${tried}). Your API key is authenticated, but this model is not enabled/available for that Anthropic account. Update the agent model in Manage Agents/Config Editor to one your account can access.`
      );
    }
    throw lastError;
  }
}

function anthropicModelCandidates(model: string): string[] {
  const trimmed = model.trim();
  const out = [trimmed];
  const legacyWithDate = /^(claude-[\w.-]+)-\d{8}$/;
  const match = trimmed.match(legacyWithDate);
  if (match) {
    out.push(`${match[1]}-latest`);
  }
  return Array.from(new Set(out));
}

/**
 * Evaluations run with the settings they are configured with: a model that rejects
 * `temperature` fails with what to change, instead of silently running at its default.
 */
async function explainRejectedTemperature<T>(
  options: AdapterOptions,
  send: () => Promise<T>
): Promise<T> {
  try {
    return await send();
  } catch (error) {
    if (typeof options.temperature !== 'number' || !isUnsupportedTemperatureError(error))
      throw error;
    throw new Error(
      `\`${options.model}\` doesn't accept temperature. Remove it from this agent's settings.`,
      { cause: error }
    );
  }
}

/** Providers reject `temperature` for some models (reasoning models, newer Claude models). */
export function isUnsupportedTemperatureError(error: unknown): boolean {
  const message = String((error as { message?: unknown })?.message ?? error).toLowerCase();
  return (
    message.includes('temperature') &&
    ['not supported', 'unsupported', 'deprecated', 'only the default', 'does not support'].some(
      (phrase) => message.includes(phrase)
    )
  );
}

function isModelNotFound(error: unknown): boolean {
  if (!error) return false;
  const anyErr = error as {
    status?: number;
    message?: string;
    error?: { type?: string; message?: string };
  };
  const statusNotFound = anyErr.status === 404;
  const typeNotFound = anyErr.error?.type === 'not_found_error';
  const msg = `${anyErr.message ?? ''} ${anyErr.error?.message ?? ''}`.toLowerCase();
  return (
    statusNotFound || typeNotFound || (msg.includes('not_found_error') && msg.includes('model'))
  );
}

export { anthropicModelCandidates, isModelNotFound };

function toOpenAiTool(tool: ToolDef) {
  return {
    type: 'function' as const,
    function: {
      name: tool.name,
      description: tool.description ?? '',
      parameters: ensureJsonSchema(tool.inputSchema) as any
    }
  };
}

function ensureJsonSchema(schema: unknown) {
  if (schema && typeof schema === 'object') {
    const hasType = Object.prototype.hasOwnProperty.call(schema, 'type');
    return hasType ? schema : { ...(schema as Record<string, unknown>), type: 'object' };
  }
  return { type: 'object', properties: {} };
}

function attachmentToText(att: ScenarioAttachment): string {
  const text = att.data ? Buffer.from(att.data, 'base64').toString('utf8') : '';
  return att.name ? `[${att.name}]\n${text}` : text;
}

function toOpenAiMessage(message: LlmMessage) {
  if (message.role === 'tool') {
    return {
      role: 'tool' as const,
      content: message.content,
      tool_call_id: message.tool_call_id ?? ''
    };
  }
  if (message.role === 'assistant' && message.tool_calls && message.tool_calls.length > 0) {
    return {
      role: 'assistant' as const,
      content: message.content ?? '',
      tool_calls: message.tool_calls.map((call) => ({
        id: call.id ?? '',
        type: 'function' as const,
        function: {
          name: call.name,
          arguments: JSON.stringify(call.arguments ?? {})
        }
      }))
    };
  }
  if (message.role === 'user' && message.attachments?.length) {
    return {
      role: 'user' as const,
      content: [
        { type: 'text' as const, text: message.content },
        ...message.attachments.map((att) =>
          att.type === 'image'
            ? {
                type: 'image_url' as const,
                image_url: { url: att.url || `data:${att.media_type};base64,${att.data}` }
              }
            : att.media_type === 'application/pdf'
              ? {
                  type: 'file' as const,
                  file: {
                    filename: att.name ?? 'document.pdf',
                    file_data: att.data
                      ? `data:${att.media_type};base64,${att.data}`
                      : (att.url ?? '')
                  }
                }
              : {
                  type: 'text' as const,
                  text: attachmentToText(att)
                }
        )
      ]
    };
  }
  return {
    role: message.role,
    content: message.content
  };
}

function toAnthropicTool(tool: ToolDef): Anthropic.Messages.Tool {
  return {
    name: tool.name,
    description: tool.description ?? '',
    input_schema: ensureJsonSchema(tool.inputSchema) as Anthropic.Messages.Tool['input_schema']
  };
}

function toAnthropicMessages(
  messages: LlmMessage[]
): Array<{ role: 'user' | 'assistant'; content: any[] }> {
  const result: Array<{ role: 'user' | 'assistant'; content: any[] }> = [];
  for (const message of messages) {
    if (message.role === 'system') continue;
    if (message.role === 'tool') {
      result.push({
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: message.tool_call_id ?? 'unknown',
            content: message.content
          }
        ]
      });
      continue;
    }
    if (message.role === 'assistant' && message.tool_calls && message.tool_calls.length > 0) {
      const contentBlocks: any[] = [];
      if (message.content) {
        contentBlocks.push({ type: 'text', text: message.content });
      }
      message.tool_calls.forEach((call, index) => {
        contentBlocks.push({
          type: 'tool_use',
          id: call.id ?? `tool_use_${index}`,
          name: call.name,
          input: call.arguments ?? {}
        });
      });
      result.push({
        role: 'assistant',
        content: contentBlocks.length > 0 ? contentBlocks : [{ type: 'text', text: '' }]
      });
      continue;
    }
    const contentBlocks: any[] = [{ type: 'text', text: message.content }];
    for (const att of message.attachments ?? []) {
      if (att.type === 'image') {
        contentBlocks.push({
          type: 'image',
          source: att.url
            ? { type: 'url', url: att.url }
            : { type: 'base64', media_type: att.media_type, data: att.data }
        });
      } else if (att.media_type === 'application/pdf') {
        contentBlocks.push({
          type: 'document',
          source: att.url
            ? { type: 'url', url: att.url }
            : { type: 'base64', media_type: att.media_type, data: att.data }
        });
      } else {
        contentBlocks.push({ type: 'text', text: attachmentToText(att) });
      }
    }
    result.push({
      role: message.role === 'assistant' ? 'assistant' : 'user',
      content: contentBlocks
    });
  }
  return result;
}

function safeJsonParse(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function truncateToolResultContent(value: string): string {
  return truncate(value, 12000);
}

function toTraceUsage(usage?: LlmResponse['usage']): TraceMessageUsage | undefined {
  if (!usage) return undefined;
  if (
    typeof usage.input_tokens !== 'number' &&
    typeof usage.output_tokens !== 'number' &&
    typeof usage.total_tokens !== 'number'
  ) {
    return undefined;
  }
  return usage;
}

function stringifySafe(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function truncate(value: string, length: number): string {
  if (value.length <= length) return value;
  return `${value.slice(0, length)}...`;
}
