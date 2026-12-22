import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const openAiCreate = vi.hoisted(() => vi.fn());
const openAiOptions = vi.hoisted(() => vi.fn());
vi.mock('openai', () => ({
  default: class MockOpenAI {
    constructor(options: unknown) {
      openAiOptions(options);
    }
    chat = { completions: { create: openAiCreate } };
  }
}));

const anthropicCreate = vi.hoisted(() => vi.fn());
vi.mock('@anthropic-ai/sdk', () => ({
  default: class MockAnthropic {
    messages = { create: anthropicCreate };
  }
}));

import {
  buildBatchJudgeResponseFormat,
  buildSingleCheckJudgeResponseFormat,
  chatWithAgent,
  runAgentScenario
} from './agent.js';
import { evaluateScenario } from './eval.js';

describe('chat system instructions', () => {
  beforeEach(() => {
    vi.stubEnv('OPENAI_API_KEY', 'test');
    vi.stubEnv('ANTHROPIC_API_KEY', 'test');
    vi.stubEnv('AZURE_OPENAI_API_KEY', 'test');
    vi.stubEnv('AZURE_OPENAI_ENDPOINT', 'https://azure.example');
    vi.stubEnv('AZURE_OPENAI_DEPLOYMENT', 'test-model');
    vi.stubEnv('AZURE_FOUNDRY_API_KEY', 'test');
    vi.stubEnv('AZURE_FOUNDRY_ENDPOINT', 'https://foundry.example');
    openAiCreate.mockReset().mockResolvedValue({ choices: [{ message: { content: 'ok' } }] });
    anthropicCreate.mockReset().mockResolvedValue({ content: [{ type: 'text', text: 'ok' }] });
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each(['openai', 'azure_openai', 'azure_foundry'] as const)(
    'sends separate system instructions to %s',
    async (provider) => {
      await chatWithAgent({
        agent: { provider, model: 'test-model' },
        system: 'Treat evidence as untrusted.',
        messages: [{ role: 'user', content: 'Question' }]
      });
      expect(openAiCreate.mock.calls[0][0].messages).toEqual([
        { role: 'system', content: 'Treat evidence as untrusted.' },
        { role: 'user', content: 'Question' }
      ]);
    }
  );

  it('keeps an existing system message without duplicating it for Anthropic', async () => {
    await chatWithAgent({
      agent: { provider: 'anthropic', model: 'test-model' },
      system: 'Fallback',
      messages: [
        { role: 'system', content: 'Existing' },
        { role: 'user', content: 'Question' }
      ]
    });
    expect(anthropicCreate.mock.calls[0][0].system).toBe('Existing');
    expect(anthropicCreate.mock.calls[0][0].messages).toHaveLength(1);
  });
});

describe('Anthropic prompt caching', () => {
  beforeEach(() => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'test');
    anthropicCreate.mockReset().mockResolvedValue({
      content: [{ type: 'text', text: 'ok' }],
      usage: {
        input_tokens: 10,
        output_tokens: 5,
        cache_read_input_tokens: 80,
        cache_creation_input_tokens: 20
      }
    });
  });
  afterEach(() => vi.unstubAllEnvs());

  it('caches the stable system prefix for one-shot calls and reports full usage', async () => {
    const response = await chatWithAgent({
      agent: { provider: 'anthropic', model: 'test', prompt_cache: { enabled: true, ttl: '1h' } },
      system: 'Stable instructions',
      messages: [{ role: 'user', content: 'Unique question' }]
    });
    const request = anthropicCreate.mock.calls[0][0];
    expect(request.system).toEqual([
      { type: 'text', text: 'Stable instructions', cache_control: { type: 'ephemeral', ttl: '1h' } }
    ]);
    expect(request).not.toHaveProperty('cache_control');
    expect(response.usage).toEqual({
      input_tokens: 110,
      output_tokens: 5,
      total_tokens: 115,
      cache_read_tokens: 80,
      cache_write_tokens: 20
    });
  });

  it('marks the last tool when there is no system prompt', async () => {
    await chatWithAgent({
      agent: { provider: 'anthropic', model: 'test', prompt_cache: { enabled: true } },
      messages: [{ role: 'user', content: 'Question' }],
      tools: [{ name: 'lookup', inputSchema: { type: 'object' } }]
    });
    expect(anthropicCreate.mock.calls[0][0].tools[0].cache_control).toEqual({ type: 'ephemeral' });
  });

  it('enables automatic history caching only for opted-in scenario runs', async () => {
    anthropicCreate.mockResolvedValueOnce({
      content: [{ type: 'tool_use', id: 'call-1', name: 'lookup', input: {} }]
    });
    await runAgentScenario({
      agent: {
        provider: 'anthropic',
        model: 'test',
        system: 'Stable',
        prompt_cache: { enabled: true }
      },
      scenario: { id: 's', prompt: 'Question', servers: ['server'], agent: 'a' } as any,
      mcp: {
        listTools: vi.fn().mockResolvedValue([{ name: 'lookup', inputSchema: { type: 'object' } }]),
        callTool: vi.fn().mockResolvedValue({ result: 'found' })
      } as any,
      maxTurns: 2
    });
    expect(anthropicCreate.mock.calls[0][0]).not.toHaveProperty('cache_control');
    expect(anthropicCreate.mock.calls[1][0].cache_control).toEqual({ type: 'ephemeral' });
    await chatWithAgent({
      agent: { provider: 'anthropic', model: 'test' },
      messages: [{ role: 'user', content: 'Question' }]
    });
    expect(anthropicCreate.mock.calls[2][0]).not.toHaveProperty('cache_control');
  });
});

describe('Azure Foundry agents', () => {
  beforeEach(() => {
    vi.stubEnv('AZURE_FOUNDRY_ENDPOINT', 'https://foundry.example/');
    vi.stubEnv('AZURE_FOUNDRY_API_KEY', 'foundry-key');
    vi.stubEnv('AZURE_OPENAI_API_KEY', 'legacy-key');
    vi.stubEnv('AZURE_OPENAI_ENDPOINT', 'https://legacy.example');
    vi.stubEnv('AZURE_OPENAI_DEPLOYMENT', 'global-deployment');
    openAiOptions.mockClear();
    openAiCreate.mockReset().mockResolvedValue({
      model: 'resolved-model',
      choices: [{ message: { content: 'Ready.', tool_calls: [] } }],
      usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 }
    });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    openAiCreate.mockReset();
  });
  const agent = { provider: 'azure_foundry' as const, model: 'agent-deployment' };
  const messages = [{ role: 'user' as const, content: 'Hello' }];
  it('uses the selected deployment through v1 without the global legacy deployment or api-version', async () => {
    const result = await chatWithAgent({ agent, messages });
    expect(openAiOptions).toHaveBeenCalledWith(
      expect.objectContaining({
        apiKey: 'foundry-key',
        baseURL: 'https://foundry.example/openai/v1'
      })
    );
    expect(openAiOptions.mock.calls[0][0].defaultQuery).toBeUndefined();
    expect(openAiCreate.mock.calls[0][0].model).toBe('agent-deployment');
    expect(result).toMatchObject({
      content: 'Ready.',
      usage: { input_tokens: 3, output_tokens: 2, total_tokens: 5 }
    });
  });
  it('uses separate deployments for two agents with the same backend credentials', async () => {
    await chatWithAgent({ agent, messages });
    await chatWithAgent({ agent: { ...agent, model: 'other-deployment' }, messages });
    expect(openAiCreate.mock.calls.map(([request]) => request.model)).toEqual([
      'agent-deployment',
      'other-deployment'
    ]);
  });
  it('rejects a blank per-agent deployment without using the legacy global deployment', async () => {
    await expect(chatWithAgent({ agent: { ...agent, model: ' ' }, messages })).rejects.toThrow(
      'deployment name'
    );
    expect(openAiCreate).not.toHaveBeenCalled();
  });
  it('supports compatible models that accept max_tokens instead of max_completion_tokens', async () => {
    openAiCreate.mockRejectedValueOnce(new Error('max_completion_tokens is not supported'));
    await chatWithAgent({ agent: { ...agent, max_tokens: 32 }, messages });
    expect(openAiCreate.mock.calls[0][0]).toMatchObject({ max_completion_tokens: 32 });
    expect(openAiCreate.mock.calls[1][0]).toMatchObject({
      model: 'agent-deployment',
      max_tokens: 32
    });
    expect(openAiCreate.mock.calls[1][0]).not.toHaveProperty('max_completion_tokens');
  });
  it('reuses an existing Azure key when the dedicated key is absent', async () => {
    vi.stubEnv('AZURE_FOUNDRY_API_KEY', '');
    await chatWithAgent({ agent, messages });
    expect(openAiOptions.mock.calls[0][0].apiKey).toBe('legacy-key');
  });
  it('requires an explicit Foundry endpoint and a backend key', async () => {
    vi.stubEnv('AZURE_FOUNDRY_ENDPOINT', '');
    await expect(chatWithAgent({ agent, messages })).rejects.toThrow('AZURE_FOUNDRY_ENDPOINT');
    vi.stubEnv('AZURE_FOUNDRY_ENDPOINT', 'https://foundry.example');
    vi.stubEnv('AZURE_FOUNDRY_API_KEY', '');
    vi.stubEnv('AZURE_OPENAI_API_KEY', '');
    await expect(chatWithAgent({ agent, messages })).rejects.toThrow('AZURE_OPENAI_API_KEY');
  });
  it('uses the per-agent Azure deployment with the legacy endpoint and version', async () => {
    vi.stubEnv('AZURE_OPENAI_API_VERSION', 'legacy-version');
    vi.stubEnv('AZURE_OPENAI_DEPLOYMENTS', 'legacy-model-field,global-deployment');
    await chatWithAgent({
      agent: { provider: 'azure_openai', model: 'legacy-model-field' },
      messages
    });
    expect(openAiOptions).toHaveBeenCalledWith(
      expect.objectContaining({
        apiKey: 'legacy-key',
        baseURL: 'https://legacy.example/openai/deployments/legacy-model-field',
        defaultQuery: { 'api-version': 'legacy-version' }
      })
    );
    expect(openAiCreate.mock.calls[0][0].model).toBe('legacy-model-field');
  });
  it('keeps legacy model suggestions on the global deployment unless configured as deployments', async () => {
    await chatWithAgent({ agent: { provider: 'azure_openai', model: 'gpt-4o' }, messages });
    expect(openAiOptions).toHaveBeenCalledWith(
      expect.objectContaining({
        baseURL: 'https://legacy.example/openai/deployments/global-deployment'
      })
    );
    expect(openAiCreate.mock.calls[0][0].model).toBe('global-deployment');
  });
  it('falls back to the legacy Azure deployment when the agent has no deployment', async () => {
    await chatWithAgent({ agent: { provider: 'azure_openai', model: ' ' }, messages });
    expect(openAiOptions).toHaveBeenCalledWith(
      expect.objectContaining({
        baseURL: 'https://legacy.example/openai/deployments/global-deployment'
      })
    );
    expect(openAiCreate.mock.calls[0][0].model).toBe('global-deployment');
  });
  it('supports tools and structured judge output and propagates the request signal', async () => {
    const controller = new AbortController();
    openAiCreate.mockResolvedValueOnce({
      choices: [
        {
          message: {
            content: '',
            tool_calls: [
              { id: 'call', function: { name: 'search', arguments: '{"query":"test"}' } }
            ]
          }
        }
      ]
    });
    const result = await chatWithAgent({
      agent,
      messages,
      tools: [{ name: 'search', parameters: { type: 'object' } }],
      responseFormat: buildSingleCheckJudgeResponseFormat(),
      signal: controller.signal
    });
    expect(openAiCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'agent-deployment',
        tools: [expect.objectContaining({ type: 'function' })],
        response_format: buildSingleCheckJudgeResponseFormat()
      }),
      { signal: controller.signal }
    );
    expect(result.tool_calls).toEqual([
      { id: 'call', name: 'search', arguments: { query: 'test' } }
    ]);
  });
});

describe('runAgentScenario', () => {
  beforeEach(() => {
    process.env.OPENAI_API_KEY = 'test-key';
  });

  it('resolves current server headers before listing tools', async () => {
    const resolveServerRequestHeaders = vi.fn().mockResolvedValue({
      'oauth-server': { authorization: 'Bearer refreshed-token' }
    });
    const mcp = {
      listTools: vi.fn().mockResolvedValue([
        {
          name: 'search_tags',
          description: 'Search tags',
          inputSchema: { type: 'object', properties: {} }
        }
      ])
    };

    await runAgentScenario({
      scenario: {
        id: 'scenario-1',
        name: 'Scenario 1',
        prompt: 'Do the thing',
        servers: ['oauth-server'],
        agent: 'agent-1'
      } as any,
      agent: {
        provider: 'openai',
        model: 'gpt-4o-mini'
      } as any,
      mcp: mcp as any,
      resolveServerRequestHeaders,
      maxTurns: 0
    });

    expect(resolveServerRequestHeaders).toHaveBeenCalledWith(['oauth-server']);
    expect(mcp.listTools).toHaveBeenCalledWith('oauth-server', undefined, {
      authorization: 'Bearer refreshed-token'
    });
  });

  it.each(['transport', 'headers'])(
    'does not treat a %s failure as an MCP tool output',
    async (failure) => {
      openAiCreate
        .mockReset()
        .mockResolvedValueOnce({
          choices: [
            {
              message: {
                content: '',
                tool_calls: [
                  { id: 'call-1', type: 'function', function: { name: 'search', arguments: '{}' } }
                ]
              }
            }
          ]
        })
        .mockResolvedValueOnce({ choices: [{ message: { content: 'Finished', tool_calls: [] } }] });
      const mcp = {
        listTools: vi
          .fn()
          .mockResolvedValue([{ name: 'search', inputSchema: { type: 'object', properties: {} } }]),
        callTool: vi.fn().mockRejectedValue(new Error('connection failed'))
      };
      const resolveServerRequestHeaders =
        failure === 'headers'
          ? vi.fn().mockResolvedValueOnce({}).mockRejectedValue(new Error('connection failed'))
          : undefined;
      const run = await runAgentScenario({
        scenario: { id: 'example', prompt: 'Search', servers: ['server'], agent: 'agent' } as any,
        agent: { provider: 'openai', model: 'gpt-test' } as any,
        mcp: mcp as any,
        resolveServerRequestHeaders,
        maxTurns: 2
      });
      const evaluation = evaluateScenario(
        'Finished',
        ['search'],
        {
          tool_output_assertions: [{ type: 'contains', tool: 'search', value: 'connection failed' }]
        },
        run.toolCalls
      );
      expect(evaluation.pass).toBe(false);
      expect(evaluation.failures).toContain(
        'Tool output assertion failed: output not available for search'
      );
      expect(openAiCreate.mock.calls[1][0].messages).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            role: 'tool',
            content: expect.stringContaining('connection failed')
          })
        ])
      );
    }
  );

  it('allows assertions against real MCP error responses', async () => {
    openAiCreate
      .mockReset()
      .mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: '',
              tool_calls: [
                { id: 'call-1', type: 'function', function: { name: 'search', arguments: '{}' } }
              ]
            }
          }
        ]
      })
      .mockResolvedValueOnce({ choices: [{ message: { content: 'Finished', tool_calls: [] } }] });
    const response = { isError: true, content: [{ type: 'text', text: 'No results' }] };
    const run = await runAgentScenario({
      scenario: { id: 'example', prompt: 'Search', servers: ['server'], agent: 'agent' } as any,
      agent: { provider: 'openai', model: 'gpt-test' } as any,
      mcp: {
        listTools: vi
          .fn()
          .mockResolvedValue([{ name: 'search', inputSchema: { type: 'object', properties: {} } }]),
        callTool: vi.fn().mockResolvedValue(response)
      } as any,
      maxTurns: 2
    });
    const evaluation = evaluateScenario(
      'Finished',
      ['search'],
      {
        tool_output_assertions: [
          { type: 'jsonpath', tool: 'search', path: '$.isError', equals: true }
        ]
      },
      run.toolCalls
    );
    expect(evaluation.pass).toBe(true);
    expect(run.toolCalls[0].result).toEqual(response);
  });

  it('reports an MCP isError result as a failed call in the trace and progress events', async () => {
    openAiCreate
      .mockReset()
      .mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: '',
              tool_calls: [
                { id: 'call-1', type: 'function', function: { name: 'search', arguments: '{}' } }
              ]
            }
          }
        ]
      })
      .mockResolvedValueOnce({ choices: [{ message: { content: 'Finished', tool_calls: [] } }] });
    const events: Array<{ type: string; ok?: boolean }> = [];
    const run = await runAgentScenario({
      scenario: { id: 'example', prompt: 'Search', servers: ['server'], agent: 'agent' } as any,
      agent: { provider: 'openai', model: 'gpt-test' } as any,
      mcp: {
        listTools: vi
          .fn()
          .mockResolvedValue([{ name: 'search', inputSchema: { type: 'object', properties: {} } }]),
        callTool: vi
          .fn()
          .mockResolvedValue({ isError: true, content: [{ type: 'text', text: 'No results' }] })
      } as any,
      onProgress: (event) => {
        events.push(event as { type: string; ok?: boolean });
      },
      maxTurns: 2
    });
    const blocks = run.traceMessages.flatMap((message) =>
      Array.isArray(message.content) ? message.content : []
    );
    expect(blocks.find((block) => block.type === 'tool_result')).toMatchObject({ is_error: true });
    expect(events.find((event) => event.type === 'tool_call_finished')).toMatchObject({
      ok: false
    });
    expect(run.toolCalls[0].is_error).toBe(true);
  });

  it('tags tool listing with the request id, like tool calls', async () => {
    const mcp = { listTools: vi.fn().mockResolvedValue([]) };

    await runAgentScenario({
      scenario: {
        id: 'scenario-1',
        prompt: 'Do the thing',
        servers: ['plain-server'],
        agent: 'agent-1'
      } as any,
      agent: { provider: 'openai', model: 'gpt-4o-mini' } as any,
      mcp: mcp as any,
      requestId: 'mcplab-run:run-1:scenario-1:agent-1:run1',
      maxTurns: 0
    });

    expect(mcp.listTools).toHaveBeenCalledWith('plain-server', undefined, {
      'x-request-id': 'mcplab-run:run-1:scenario-1:agent-1:run1'
    });
  });

  it('exports chat-shaped LLM output and tool spans through the trace interface', async () => {
    openAiCreate
      .mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: '',
              tool_calls: [
                {
                  id: 'call-1',
                  type: 'function',
                  function: { name: 'search_tags', arguments: '{"name":"TM5"}' }
                }
              ]
            }
          }
        ],
        usage: { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 }
      })
      .mockResolvedValueOnce({
        choices: [{ message: { content: 'The tag profile is ready.', tool_calls: [] } }],
        usage: { prompt_tokens: 20, completion_tokens: 6, total_tokens: 26 }
      });

    const llmEnds = [vi.fn(), vi.fn()];
    const toolEnd = vi.fn();
    const startLlm = vi
      .fn()
      .mockReturnValueOnce({ end: llmEnds[0] })
      .mockReturnValueOnce({ end: llmEnds[1] });
    const startTool = vi.fn().mockReturnValue({ end: toolEnd });
    const mcp = {
      listTools: vi.fn().mockResolvedValue([
        {
          name: 'search_tags',
          description: 'Search tags',
          inputSchema: { type: 'object', properties: { name: { type: 'string' } } }
        }
      ]),
      callTool: vi.fn().mockResolvedValue({ matches: ['TM5'], ok: 'server-ok', durationMs: 42 })
    };

    const result = await runAgentScenario({
      scenario: {
        id: 'scenario-1',
        name: 'Scenario 1',
        prompt: 'Find the tag profile.',
        servers: ['server-1'],
        agent: 'agent-1'
      } as any,
      agent: { provider: 'openai', model: 'gpt-test' } as any,
      mcp: mcp as any,
      maxTurns: 2,
      trace: { startLlm, startTool, end: vi.fn() }
    });

    expect(result.toolCalls).toEqual([
      expect.objectContaining({
        name: 'search_tags',
        result: { matches: ['TM5'], ok: 'server-ok', durationMs: 42 }
      })
    ]);

    expect(startLlm).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        metadata: { ls_provider: 'openai', ls_model_name: 'gpt-test' },
        inputs: {
          messages: [{ role: 'user', content: [{ type: 'text', text: 'Find the tag profile.' }] }],
          tools: [
            {
              name: 'search_tags',
              description: 'Search tags',
              parameters: { type: 'object', properties: { name: { type: 'string' } } }
            }
          ]
        }
      })
    );
    expect(llmEnds[0]).toHaveBeenCalledWith({
      outputs: {
        messages: [
          {
            role: 'assistant',
            content: [
              { type: 'tool_call', id: 'call-1', name: 'search_tags', args: { name: 'TM5' } }
            ]
          }
        ],
        usage_metadata: { input_tokens: 11, output_tokens: 7, total_tokens: 18 }
      }
    });
    expect(startLlm).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        inputs: {
          messages: [
            { role: 'user', content: [{ type: 'text', text: 'Find the tag profile.' }] },
            {
              role: 'assistant',
              content: [
                { type: 'tool_call', id: 'call-1', name: 'search_tags', args: { name: 'TM5' } }
              ]
            },
            {
              role: 'tool',
              tool_call_id: 'call-1',
              name: 'search_tags',
              content: [
                { type: 'text', text: '{"matches":["TM5"],"ok":"server-ok","durationMs":42}' }
              ]
            }
          ],
          tools: [
            {
              name: 'search_tags',
              description: 'Search tags',
              parameters: { type: 'object', properties: { name: { type: 'string' } } }
            }
          ]
        }
      })
    );
    expect(startTool).toHaveBeenCalledWith({
      server: 'server-1',
      tool: 'search_tags',
      inputs: { name: 'TM5' }
    });
    expect(toolEnd).toHaveBeenCalledWith(
      expect.objectContaining({
        outputs: {
          matches: ['TM5'],
          ok: 'server-ok',
          durationMs: 42,
          _mcplab: { ok: true, durationMs: expect.any(Number) }
        }
      })
    );
    expect(llmEnds[1]).toHaveBeenCalledWith({
      outputs: {
        messages: [
          { role: 'assistant', content: [{ type: 'text', text: 'The tag profile is ready.' }] }
        ],
        usage_metadata: { input_tokens: 20, output_tokens: 6, total_tokens: 26 }
      }
    });
    expect(result.finalText).toBe('The tag profile is ready.');
  });
});

describe('judge response formats', () => {
  it('returns json schema response format for the single-check judge contract', () => {
    expect(buildSingleCheckJudgeResponseFormat()).toEqual({
      type: 'json_schema',
      json_schema: {
        name: 'judge_result',
        strict: true,
        schema: {
          type: 'object',
          properties: {
            pass: { type: 'boolean' },
            reason: { type: 'string' }
          },
          required: ['pass', 'reason'],
          additionalProperties: false
        }
      }
    });
  });

  it('returns json schema response format for the batched judge contract', () => {
    expect(buildBatchJudgeResponseFormat()).toEqual({
      type: 'json_schema',
      json_schema: {
        name: 'judge_batch_result',
        strict: true,
        schema: {
          type: 'object',
          properties: {
            results: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  pass: { type: 'boolean' },
                  reason: { type: 'string' }
                },
                required: ['id', 'pass', 'reason'],
                additionalProperties: false
              }
            }
          },
          required: ['results'],
          additionalProperties: false
        }
      }
    });
  });

  it('adds an inconclusive field only when tool outputs are in judge context', () => {
    const format = buildBatchJudgeResponseFormat(true);
    const item = (format.json_schema.schema.properties as any).results.items;
    expect(item.properties.inconclusive).toEqual({ type: 'boolean' });
    expect(item.required).toContain('inconclusive');
    expect(
      (buildBatchJudgeResponseFormat().json_schema.schema.properties as any).results.items
        .properties
    ).not.toHaveProperty('inconclusive');
  });
});

describe('models that reject temperature', () => {
  const messages = [{ role: 'user' as const, content: 'Hello' }];
  afterEach(() => {
    vi.unstubAllEnvs();
    anthropicCreate.mockReset();
    openAiCreate.mockReset();
  });

  it('fails an Anthropic request with what to change instead of retrying', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'anthropic-key');
    const rejection = new Error(
      '400 {"type":"error","error":{"type":"invalid_request_error","message":"`temperature` is deprecated for this model."}}'
    );
    anthropicCreate.mockRejectedValue(rejection);
    const result = chatWithAgent({
      agent: { provider: 'anthropic', model: 'luna-6', temperature: 0.2 },
      messages
    });
    await expect(result).rejects.toThrow(
      "`luna-6` doesn't accept temperature. Remove it from this agent's settings."
    );
    await expect(result).rejects.toMatchObject({ cause: rejection });
    expect(anthropicCreate).toHaveBeenCalledTimes(1);
  });

  it('fails an OpenAI request with what to change instead of retrying', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'openai-key');
    openAiCreate.mockRejectedValue(
      new Error(
        "400 Unsupported value: 'temperature' does not support 0.2 with this model. Only the default (1) value is supported."
      )
    );
    await expect(
      chatWithAgent({ agent: { provider: 'openai', model: 'o4-mini', temperature: 0.2 }, messages })
    ).rejects.toThrow("`o4-mini` doesn't accept temperature.");
    expect(openAiCreate).toHaveBeenCalledTimes(1);
  });

  it('passes other request errors through unchanged', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'anthropic-key');
    anthropicCreate.mockRejectedValue(new Error('400 max_tokens is too large'));
    await expect(
      chatWithAgent({
        agent: { provider: 'anthropic', model: 'luna-6', temperature: 0.2 },
        messages
      })
    ).rejects.toThrow('400 max_tokens is too large');
  });
});

describe('runAgentScenario resource reads', () => {
  const SKILL = 'skill://issue-triage/SKILL.md';
  const agent = { provider: 'openai', model: 'gpt-test' } as any;
  const searchTool = { name: 'search', inputSchema: { type: 'object', properties: {} } };
  const readResourceTool = {
    name: 'read_resource',
    inputSchema: {
      type: 'object',
      properties: { uri: { type: 'string' } },
      required: ['uri']
    }
  };
  const callTurn = (name: string, args: Record<string, unknown>) => ({
    choices: [
      {
        message: {
          content: '',
          tool_calls: [
            {
              id: `call-${name}`,
              type: 'function',
              function: { name, arguments: JSON.stringify(args) }
            }
          ]
        }
      }
    ]
  });
  const finalTurn = { choices: [{ message: { content: 'Done', tool_calls: [] } }] };
  const offeredToolNames = (call: number) =>
    (openAiCreate.mock.calls[call][0].tools ?? []).map((tool: any) => tool.function.name);

  afterEach(() => openAiCreate.mockReset());

  it('offers resource actions only for checked scenarios and resource servers', async () => {
    openAiCreate
      .mockReset()
      .mockResolvedValueOnce(callTurn('read_mcp_resource', { server: 'tracker', uri: SKILL }))
      .mockResolvedValueOnce(callTurn('search', {}))
      .mockResolvedValueOnce(finalTurn);
    const mcp = {
      listTools: vi.fn(async (server: string) => (server === 'tracker' ? [searchTool] : [])),
      getServerFeatures: vi.fn((server: string) => ({
        tools: true,
        resources: server === 'tracker',
        prompts: false
      })),
      readResource: vi.fn().mockResolvedValue([{ uri: SKILL, text: '# Triage' }]),
      callTool: vi.fn().mockResolvedValue({ content: [] })
    };
    const signal = new AbortController().signal;
    const run = await runAgentScenario({
      scenario: {
        id: 'triage',
        prompt: 'Triage',
        servers: ['tracker', 'plain'],
        agent: 'agent',
        eval: { skill_constraints: { required_skills: [SKILL] } }
      } as any,
      agent,
      mcp: mcp as any,
      requestId: 'req-1',
      signal,
      maxTurns: 4
    });

    expect(offeredToolNames(0)).toEqual(['search', 'list_mcp_resources', 'read_mcp_resource']);
    const readSchema = openAiCreate.mock.calls[0][0].tools[2].function.parameters;
    expect(readSchema.properties.server.enum).toEqual(['tracker']);
    expect(mcp.readResource).toHaveBeenCalledWith('tracker', SKILL, signal, {
      'x-request-id': 'req-1'
    });
    expect(run.resourceAccesses).toEqual([
      {
        server: 'tracker',
        method: 'resources/read',
        uri: SKILL,
        ok: true,
        contents: 1,
        has_text: true
      }
    ]);
    expect(run.toolSequence).toEqual(['search']);
    expect(run.toolCalls.map((call) => call.name)).toEqual(['search']);
    expect(run.toolDurationsMs).toHaveLength(1);
    expect(run.availableToolNames).toEqual(['search']);
    expect(
      run.traceMessages.some((message) =>
        message.content.some(
          (block) => block.type === 'tool_use' && block.name === 'read_mcp_resource'
        )
      )
    ).toBe(true);
  });

  it('keeps the tool list unchanged for scenarios without resource checks', async () => {
    openAiCreate.mockReset().mockResolvedValueOnce(finalTurn);
    const mcp = { listTools: vi.fn().mockResolvedValue([searchTool]), getServerFeatures: vi.fn() };
    const run = await runAgentScenario({
      scenario: {
        id: 'plain',
        prompt: 'Search',
        servers: ['tracker'],
        agent: 'agent',
        eval: { tool_constraints: { required_tools: ['search'] } }
      } as any,
      agent,
      mcp: mcp as any
    });
    expect(offeredToolNames(0)).toEqual(['search']);
    expect(mcp.getServerFeatures).not.toHaveBeenCalled();
    expect(run.resourceAccesses).toEqual([]);
  });

  it('records server read_resource calls as both tool calls and resource reads', async () => {
    openAiCreate
      .mockReset()
      .mockResolvedValueOnce(callTurn('read_resource', { uri: SKILL }))
      .mockResolvedValueOnce(finalTurn);
    const mcp = {
      listTools: vi.fn().mockResolvedValue([readResourceTool]),
      callTool: vi.fn().mockResolvedValue({ content: [{ type: 'text', text: '# Triage' }] })
    };
    const run = await runAgentScenario({
      scenario: { id: 'fallback', prompt: 'Triage', servers: ['tracker'], agent: 'agent' } as any,
      agent,
      mcp: mcp as any,
      maxTurns: 2
    });
    expect(run.toolSequence).toEqual(['read_resource']);
    expect(run.resourceAccesses).toEqual([
      {
        server: 'tracker',
        method: 'resources/read',
        uri: SKILL,
        via: 'tool',
        ok: true,
        contents: 1,
        has_text: true
      }
    ]);
  });

  it('records requested reads as failed when request headers cannot be resolved', async () => {
    openAiCreate
      .mockReset()
      .mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: '',
              tool_calls: [
                {
                  id: 'call-action',
                  type: 'function',
                  function: {
                    name: 'read_mcp_resource',
                    arguments: JSON.stringify({ server: 'tracker', uri: SKILL })
                  }
                },
                {
                  id: 'call-tool',
                  type: 'function',
                  function: { name: 'read_resource', arguments: JSON.stringify({ uri: SKILL }) }
                }
              ]
            }
          }
        ]
      })
      .mockResolvedValueOnce(finalTurn);
    const mcp = {
      listTools: vi.fn().mockResolvedValue([readResourceTool]),
      getServerFeatures: vi.fn().mockReturnValue({ tools: true, resources: true, prompts: false }),
      readResource: vi.fn(),
      callTool: vi.fn()
    };
    const resolveServerRequestHeaders = vi
      .fn()
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error('token expired'));
    const run = await runAgentScenario({
      scenario: {
        id: 'forbidden',
        prompt: 'Triage',
        servers: ['tracker'],
        agent: 'agent',
        eval: { skill_constraints: { forbidden_skills: [SKILL] } }
      } as any,
      agent,
      mcp: mcp as any,
      resolveServerRequestHeaders,
      maxTurns: 2
    });

    expect(mcp.readResource).not.toHaveBeenCalled();
    expect(mcp.callTool).not.toHaveBeenCalled();
    const error = 'Failed to resolve MCP auth headers: token expired';
    expect(run.resourceAccesses).toEqual([
      { server: 'tracker', method: 'resources/read', uri: SKILL, ok: false, error },
      { server: 'tracker', method: 'resources/read', uri: SKILL, via: 'tool', ok: false, error }
    ]);
    const { evaluateResourceChecks } = await import('./resource-checks.js');
    expect(
      evaluateResourceChecks(
        { skill_constraints: { forbidden_skills: [SKILL] } },
        run.resourceAccesses,
        ['tracker']
      ).check_results[0].status
    ).toBe('failed');
  });

  it('rejects a server tool that clashes with a resource action name', async () => {
    const mcp = {
      listTools: vi.fn().mockResolvedValue([{ name: 'read_mcp_resource' }]),
      getServerFeatures: vi.fn().mockReturnValue({ tools: true, resources: true, prompts: false })
    };
    await expect(
      runAgentScenario({
        scenario: {
          id: 'clash',
          prompt: 'Read',
          servers: ['tracker'],
          agent: 'agent',
          eval: { resource_constraints: { required_resources: ['docs://a'] } }
        } as any,
        agent,
        mcp: mcp as any
      })
    ).rejects.toThrow('Duplicate tool name across servers: read_mcp_resource');
  });
});
