import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { basename, dirname, extname, resolve, join, sep, relative } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  type AnySchema,
  type SchemaOutput,
  type ShapeOutput,
  type ZodRawShapeCompat
} from '@modelcontextprotocol/sdk/server/zod-compat.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import {
  loadConfig,
  expandConfigForAgents,
  resolveLoadedRunAgents,
  hashConfig,
  runAll,
  loadWorkspaceSettingsOverrides,
  toWorkspaceEvaluationSettings,
  resolveWorkspaceEvaluation,
  selectScenarios,
  loadOrBuildSearchIndex,
  indexNeedsRefresh,
  getResultsIndexPaths,
  resolveRunArtifactPath,
  searchDocs,
  getContext,
  applyRuntimeServerOverrides,
  planServerVariants,
  normalizeRuntimeServerSelection,
  runServerVariants,
  readLibraryAgentsAndServers,
  readBrowserProviderProfiles,
  serializeBrowserProviderProfile,
  resolveScenarioLibraryDir,
  createEvaluationConfigFile,
  updateEvaluationConfigFile,
  readEvaluationConfigFile,
  createTestCaseFile,
  readTestCaseFile,
  updateTestCaseFile,
  buildScenarioEntry,
  validateAgentContext,
  isValidToolExpression,
  DEFAULT_BROWSER_PROVIDER_PROFILES,
  mergeBrowserProviderProfiles,
  type SourceEvalConfig,
  type EvalConfig,
  type ResultsJson,
  type SearchDoc,
  type SearchHit,
  type ResultSource,
  type ScenarioRunTraceRecord,
  type TraceMessage,
  type TraceMessageContentBlock
} from '@inspectr/mcplab-core';
import { renderReport } from '@inspectr/mcplab-reporting';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { z } from 'zod';
import { loadSkills, readSkillFile, registerSkillDiscovery, registerSkills } from './skills.js';
import {
  buildAggregateRunsReport,
  buildCompareRunsReport,
  type LoadedRunResult
} from './mcp-run-calculations.js';

const PACKAGE_JSON = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8')
) as { version?: string };
const SERVER_VERSION =
  typeof PACKAGE_JSON.version === 'string' && PACKAGE_JSON.version.trim().length > 0
    ? PACKAGE_JSON.version
    : '0.0.0';
const SERVER_ICON_URL = 'https://mcplab.inspectr.dev/favicon.svg';

type ToolResult = {
  content: Array<{ type: 'text'; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

type ToolAnnotationHints = {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
};

type MarkdownReportListItem = {
  path: string;
  relativePath: string;
  name: string;
  sizeBytes: number;
  mtime: string;
};

type ServerOwnedRoots = {
  reportsDir: string;
  runsDir: string;
  toolAnalysisDir: string;
  bundleRoot: string;
};

const SERVER_OWNED_ROOTS: ServerOwnedRoots = resolveServerOwnedRoots();

const DEFAULT_MCP_PATH = '/mcp';
const DEFAULT_MCP_PORT = 3011;
const DEFAULT_MCP_HOST = '127.0.0.1';
const MAX_MARKDOWN_REPORT_READ_BYTES = 2 * 1024 * 1024;

const ServerSetSchema = z
  .object({
    id: z.string().min(1),
    label: z.string().optional(),
    servers: z.array(z.string().min(1)).min(1).optional(),
    scenarioServerOverrides: z.record(z.string(), z.array(z.string())).optional()
  })
  .strict();

const RuntimeServerSelectionSchema = {
  server_sets: z
    .array(ServerSetSchema)
    .min(1)
    .optional()
    .describe(
      'Execute each MCP server set separately inside one evaluation result. Omit servers in a set to use scenario defaults. Mutually exclusive with runtime server overrides.'
    ),
  servers: z
    .array(z.string().min(1))
    .min(1)
    .optional()
    .describe(
      'Use these MCP servers together for all selected scenarios. Omit to use scenario defaults. Mutually exclusive with server_sets.'
    )
};

const GenericObjectSchema = z.object({}).passthrough();

const ResultsSummarySchema = z.object({
  total_scenarios: z.number().int().nonnegative(),
  total_runs: z.number().int().nonnegative(),
  pass_rate: z.number().nullable(),
  avg_tool_calls_per_run: z.number(),
  avg_tool_latency_ms: z.number().nullable()
});

const ResultsMetadataSchema = z
  .object({
    run_id: z.string(),
    timestamp: z.string(),
    config_hash: z.string(),
    cli_version: z.string(),
    mcp_server_versions: z.record(z.string(), z.string())
  })
  .passthrough();

const ResultsQueryStatusSchema = z.enum(['passed', 'failed', 'all']);
const ResultsQuerySourceSchema = z.enum(['results', 'trace', 'summary']);

const MetricSummarySchema = z.object({
  total_runs: z.number().int().nonnegative(),
  passed_runs: z.number().int().nonnegative(),
  failed_runs: z.number().int().nonnegative(),
  stopped_runs: z.number().int().nonnegative().optional(),
  pass_rate: z.number().nullable(),
  avg_tool_calls_per_run: z.number(),
  avg_tool_latency_ms: z.number().nullable()
});

const AggregateRowSchema = z.object({
  key: z.string(),
  run_id: z.string().optional(),
  scenario_id: z.string().optional(),
  agent: z.string().optional(),
  run_count: z.number().int().nonnegative(),
  timestamp_range: z
    .object({
      min: z.string(),
      max: z.string()
    })
    .optional(),
  summary: MetricSummarySchema
});

const CompareRowSchema = z.object({
  key: z.string(),
  scenario_id: z.string(),
  agent: z.string(),
  classification: z.enum(['regressed', 'improved', 'unchanged', 'new', 'missing', 'not_evaluated']),
  left: MetricSummarySchema.nullable(),
  right: MetricSummarySchema.nullable(),
  deltas: z.object({
    pass_rate: z.number().nullable(),
    failed_runs: z.number().nullable(),
    avg_tool_calls_per_run: z.number().nullable(),
    avg_tool_latency_ms: z.number().nullable()
  })
});

const RunListEntrySchema = z.object({
  run_id: z.string(),
  path: z.string(),
  summary: ResultsSummarySchema.optional(),
  metadata: ResultsMetadataSchema.optional(),
  summary_error: z.string().optional()
});

const LibraryScenarioEntrySchema = z.object({
  file: z.string(),
  id: z.string().optional(),
  content: GenericObjectSchema.optional(),
  yaml: z.string().optional()
});

const AgentEntrySchema = z.object({
  provider: z.enum(['openai', 'anthropic', 'azure_openai', 'azure_foundry']),
  model: z.string(),
  temperature: z.number().optional(),
  max_tokens: z.number().int().positive().optional(),
  system: z.string().optional()
});

const BrowserAgentEntrySchema = z.object({
  type: z.literal('browser'),
  name: z.string().optional(),
  provider: z.string(),
  url: z.string(),
  new_conversation_between_scenarios: z.boolean().optional()
});

const LibraryServerEntryContentSchema = z
  .object({
    transport: z.string().optional(),
    url: z.string().optional(),
    auth: GenericObjectSchema.optional(),
    name: z.string().optional(),
    description: z.string().optional(),
    tags: z.array(z.string()).optional()
  })
  .passthrough();

const LibraryServerEntrySchema = z.object({
  id: z.string(),
  entry: LibraryServerEntryContentSchema.optional()
});

const LibraryAgentEntrySchema = z.object({
  id: z.string(),
  entry: z.union([AgentEntrySchema, BrowserAgentEntrySchema]).optional()
});

const LibraryBrowserProviderEntrySchema = z.object({
  id: z.string(),
  entry: GenericObjectSchema.optional()
});

const LibraryEntrySchema = z.object({
  bundleRoot: z.string(),
  servers: z.array(LibraryServerEntrySchema),
  agents: z.array(LibraryAgentEntrySchema),
  browser_providers: z.array(LibraryBrowserProviderEntrySchema),
  test_cases: z.array(LibraryScenarioEntrySchema),
  scenarios: z.array(LibraryScenarioEntrySchema)
});

const EvaluationConfigListItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  relative_path: z.string(),
  config_path: z.string(),
  suite_path: z.string(),
  updated_at: z.string(),
  scenario_count: z.number().int().nonnegative(),
  agent_count: z.number().int().nonnegative(),
  error: z.string().optional()
});
const EvaluationConfigListSchema = z.object({
  evals_dir: z.string(),
  total: z.number().int().nonnegative(),
  matching: z.number().int().nonnegative(),
  filters: GenericObjectSchema,
  sort: z.object({ by: z.string(), direction: z.enum(['asc', 'desc']) }),
  configs: z.array(EvaluationConfigListItemSchema)
});

const ServerAuthSchema = z.union([
  z.object({
    type: z.literal('bearer'),
    token: z.string()
  }),
  z.object({
    type: z.literal('api_key'),
    header_name: z.string().optional(),
    value: z.string()
  }),
  z.object({
    type: z.literal('oauth_client_credentials'),
    token_url: z.string(),
    client_id_env: z.string(),
    client_secret_env: z.string(),
    scope: z.string().optional(),
    audience: z.string().optional()
  })
]);

const ServerEntrySchema = z.object({
  transport: z.literal('http'),
  url: z.string(),
  auth: ServerAuthSchema.optional()
});

const ResponseAssertionSchema = z
  .discriminatedUnion('type', [
    z.object({
      type: z.literal('regex').describe('Match the final response against a regular expression.'),
      pattern: z.string().describe('JavaScript regex pattern; matching is case-insensitive.')
    }),
    z.object({
      type: z.literal('contains').describe('Require literal text in the final response.'),
      value: z.string().describe('Case-insensitive text that must appear.')
    }),
    z.object({
      type: z
        .literal('not_contains')
        .describe('Require literal text to be absent from the final response.'),
      value: z.string().describe('Case-insensitive text that must not appear.')
    }),
    z.object({
      type: z
        .literal('starts_with')
        .describe('Require the final response to start with literal text.'),
      value: z.string().describe('Case-insensitive prefix.')
    }),
    z.object({
      type: z.literal('ends_with').describe('Require the final response to end with literal text.'),
      value: z.string().describe('Case-insensitive suffix.')
    }),
    z.object({
      type: z
        .literal('equals')
        .describe('Require the entire final response to equal literal text.'),
      value: z.string().describe('Case-insensitive expected response.')
    }),
    z.object({
      type: z.literal('jsonpath').describe('Inspect a value in a JSON final response.'),
      path: z.string().describe('JSONPath expression.'),
      equals: z
        .union([z.string(), z.number(), z.boolean()])
        .optional()
        .describe('Optional primitive value that must match.')
    }),
    z.object({
      type: z
        .literal('jsonpath_exists')
        .describe('Require a JSONPath to exist in a JSON final response.'),
      path: z.string().describe('JSONPath expression.')
    }),
    z.object({
      type: z
        .literal('jsonpath_not_exists')
        .describe('Require a JSONPath to be absent from a JSON final response.'),
      path: z.string().describe('JSONPath expression.')
    })
  ])
  .describe('Assertions evaluated against the final response text or JSON.');
const ToolInputAssertionSchema = z
  .discriminatedUnion('type', [
    z.object({
      type: z.literal('contains').describe('Require text in serialized tool arguments.'),
      tool: z.string().describe('Raw MCP tool name.'),
      value: z.string().describe('Case-insensitive text that must appear in arguments.')
    }),
    z.object({
      type: z.literal('regex').describe('Match serialized tool arguments with a regex.'),
      tool: z.string().describe('Raw MCP tool name.'),
      pattern: z.string().describe('JavaScript regex pattern.')
    }),
    z.object({
      type: z.literal('jsonpath').describe('Inspect a value in tool arguments.'),
      tool: z.string().describe('Raw MCP tool name.'),
      path: z.string().describe('JSONPath expression over the tool arguments.'),
      equals: z
        .union([z.string(), z.number(), z.boolean()])
        .optional()
        .describe('Optional primitive value that must match.')
    })
  ])
  .describe('Assertions evaluated against calls to a named MCP tool.');
const AgentAssertionSchema = z
  .object({
    label: z.string().describe('Stable name for the semantic check.'),
    prompt: z.string().describe('Question the judge should answer about the scenario result.')
  })
  .describe('Semantic checks for requirements that are not reliably deterministic.');
const AgentContextSchema = z
  .object({
    include_prompt: z
      .boolean()
      .optional()
      .describe('Include the scenario prompt in judge context.'),
    include_tool_sequence: z
      .boolean()
      .optional()
      .describe('Include called raw MCP tool names in judge context.'),
    include_tool_inputs: z
      .boolean()
      .optional()
      .describe('Include raw MCP tool arguments in judge context.'),
    include_tool_outputs: z
      .boolean()
      .optional()
      .describe(
        'Include the results of called MCP tools in judge context, so checks can verify what a tool returned (ids, errors, has_more). Off by default; results are cut to the limits in tool_output_options and the judge returns inconclusive when needed output was cut or missing.'
      ),
    tool_output_options: z
      .object({
        tools: z
          .array(z.string().min(1))
          .optional()
          .describe(
            'Allowlist of tool names whose results are sent. Omit or leave empty for all tools.'
          ),
        exclude_tools: z
          .array(z.string().min(1))
          .optional()
          .describe(
            'Tool names whose results are never sent, such as tools that read long documents.'
          ),
        max_chars_per_output: z
          .number()
          .int()
          .positive()
          .optional()
          .describe('Cut each result to this many characters, marked as truncated. Default 4000.'),
        max_chars_total: z
          .number()
          .int()
          .min(50)
          .optional()
          .describe(
            'Budget for everything sent for tool outputs, at least 50. Results that do not fit are listed as omitted. Default 30000.'
          ),
        prefer: z
          .enum(['structured', 'text'])
          .optional()
          .describe(
            'Result format to send: structuredContent (default) or text content. Falls back to the other when empty.'
          ),
        include_errors: z
          .enum(['always', 'if_space', 'never'])
          .optional()
          .describe(
            'always (default): error results are kept first; if_space: kept in call order; never: dropped.'
          )
      })
      .optional()
      .describe('Selection and size limits for include_tool_outputs.')
  })
  .superRefine((context, refinement) => {
    try {
      validateAgentContext(context);
    } catch (error) {
      refinement.addIssue({
        code: 'custom',
        message: error instanceof Error ? error.message : String(error)
      });
    }
  })
  .describe('Shared context sent to every agent assertion.');
const ToolExpressionSchema = z
  .string()
  .refine(isValidToolExpression, 'Expected unique, non-empty tool names separated by |.')
  .describe(
    'Raw MCP tool name, or alternatives like `search | lookup` where any one satisfies it.'
  );
const ResourceRefSchema = z
  .union([
    z.string().min(1),
    z.object({ uri: z.string().min(1), server: z.string().min(1).optional() }).strict()
  ])
  .describe(
    'Exact resource URI, or { uri, server } to require a specific MCP server. An unqualified URI matches any server selected for the scenario.'
  );
const SkillRefSchema = ResourceRefSchema.describe(
  "Exact URI of a skill's SKILL.md instruction file, including any namespace (e.g. skill://issue-triage/SKILL.md), or { uri, server }."
);
const EvalRulesSchema = z
  .object({
    tool_constraints: z
      .object({
        required_tools: z
          .array(ToolExpressionSchema)
          .optional()
          .describe('Raw MCP tools that must be called.'),
        forbidden_tools: z
          .array(z.string())
          .optional()
          .describe('Raw MCP tools that must not be called.')
      })
      .strict()
      .describe('Deterministic MCP tool-usage constraints.')
      .optional(),
    tool_sequence: z
      .array(ToolExpressionSchema)
      .optional()
      .describe('Flat ordered list of raw MCP tool names that must be called.'),
    tool_input_assertions: z
      .array(ToolInputAssertionSchema)
      .optional()
      .describe('Checks over MCP tool arguments.'),
    tool_output_assertions: z
      .array(ToolInputAssertionSchema)
      .optional()
      .describe('Checks over full MCP tool responses.'),
    response_assertions: z
      .array(ResponseAssertionSchema)
      .optional()
      .describe('Checks over the final response.'),
    agent_assertions: z
      .array(AgentAssertionSchema)
      .optional()
      .describe('Semantic checks judged by an evaluation agent.'),
    agent_context: AgentContextSchema.optional(),
    resource_constraints: z
      .object({
        required_resources: z
          .array(ResourceRefSchema)
          .optional()
          .describe('MCP resources the agent must read successfully. Listing does not count.'),
        forbidden_resources: z
          .array(ResourceRefSchema)
          .optional()
          .describe('MCP resources the agent must not request to read.')
      })
      .strict()
      .describe('Deterministic MCP resource-read constraints.')
      .optional(),
    skill_constraints: z
      .object({
        required_skills: z
          .array(SkillRefSchema)
          .optional()
          .describe('Skills whose SKILL.md instructions the agent must read with nonempty text.'),
        forbidden_skills: z
          .array(SkillRefSchema)
          .optional()
          .describe('Skills whose SKILL.md instructions the agent must not request to read.')
      })
      .strict()
      .describe('Deterministic skill-instruction read constraints.')
      .optional()
  })
  .strict()
  .describe('Full MCPLab evaluation rules. Use this object for all supported assertion types.');

const ScenarioEntrySchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  agent: z.string().optional(),
  mcp_servers: z.array(z.object({ ref: z.string() })),
  prompt: z.string(),
  eval: EvalRulesSchema.optional(),
  extract: z
    .array(
      z.object({
        name: z.string(),
        from: z.string(),
        regex: z.string()
      })
    )
    .optional()
});

const ConfigSummarySchema = z.object({
  server_count: z.number().int().nonnegative(),
  agent_count: z.number().int().nonnegative(),
  scenario_count: z.number().int().nonnegative(),
  servers: z.array(z.string()),
  agents: z.array(z.string()),
  scenarios: z.array(
    z.object({
      id: z.string(),
      servers: z.array(z.string()),
      has_eval: z.boolean(),
      extract_count: z.number().int().nonnegative()
    })
  )
});

const ResolvedScenarioSchema = z.object({
  id: z.string(),
  servers: z.array(z.string()),
  agent: z.string().optional(),
  prompt: z.string().optional(),
  eval: GenericObjectSchema.optional(),
  extract: z
    .array(
      z
        .object({
          name: z.string(),
          from: z.string().optional(),
          regex: z.string().optional(),
          path: z.string().optional(),
          expression: z.string().optional(),
          transform: z.string().optional()
        })
        .passthrough()
    )
    .optional()
});

const RunDefaultsSchema = z
  .object({
    selected_agents: z.array(z.string()).optional(),
    runs_per_scenario: z.number().int().positive().optional(),
    timeout_ms: z.number().int().positive().optional(),
    retries: z.number().int().nonnegative().optional(),
    concurrency: z.number().int().positive().optional()
  })
  .passthrough();

const ToolAnalysisListItemSchema = z.object({
  report_id: z.string(),
  path: z.string().optional(),
  error: z.string().optional(),
  reportId: z.string().optional(),
  createdAt: z.string().optional(),
  sourceJobId: z.string().optional(),
  serverNames: z.array(z.string()).optional(),
  assistantAgentName: z.string().optional(),
  assistantAgentModel: z.string().optional(),
  modes: GenericObjectSchema.optional(),
  summary: GenericObjectSchema.optional()
});

const ToolAnalysisSummarySchema = z.object({
  reportId: z.string().optional(),
  createdAt: z.string().optional(),
  sourceJobId: z.string().optional(),
  serverNames: z.array(z.string()).optional(),
  assistantAgentName: z.string().optional(),
  assistantAgentModel: z.string().optional(),
  modes: GenericObjectSchema.optional(),
  summary: GenericObjectSchema.optional()
});

const FlattenedTraceItemSchema = z.union([
  z.object({
    type: z.literal('message'),
    record_index: z.number().int().nonnegative(),
    message_index: z.number().int().nonnegative(),
    scenario_id: z.string(),
    agent: z.string(),
    role: z.enum(['user', 'assistant', 'tool']),
    ts: z.string(),
    usage: z.unknown().optional()
  }),
  z.object({
    type: z.literal('text'),
    record_index: z.number().int().nonnegative(),
    message_index: z.number().int().nonnegative(),
    block_index: z.number().int().nonnegative(),
    scenario_id: z.string(),
    agent: z.string(),
    role: z.enum(['user', 'assistant', 'tool']),
    ts: z.string(),
    text: z.string()
  }),
  z.object({
    type: z.literal('tool_use'),
    record_index: z.number().int().nonnegative(),
    message_index: z.number().int().nonnegative(),
    block_index: z.number().int().nonnegative(),
    scenario_id: z.string(),
    agent: z.string(),
    role: z.enum(['user', 'assistant', 'tool']),
    ts: z.string(),
    id: z.string(),
    name: z.string(),
    server: z.string(),
    input: z.unknown().optional()
  }),
  z.object({
    type: z.literal('tool_result'),
    record_index: z.number().int().nonnegative(),
    message_index: z.number().int().nonnegative(),
    block_index: z.number().int().nonnegative(),
    scenario_id: z.string(),
    agent: z.string(),
    role: z.enum(['user', 'assistant', 'tool']),
    ts: z.string(),
    tool_use_id: z.string(),
    name: z.string(),
    server: z.string(),
    is_error: z.boolean().optional(),
    duration_ms: z.number().optional(),
    content: z.unknown().optional()
  })
]);

const ConversationTimelineItemSchema = z.union([
  z.object({
    index: z.number().int().nonnegative(),
    type: z.enum(['agent_message', 'user_message', 'tool_text']),
    role: z.enum(['user', 'assistant', 'tool']),
    ts: z.string(),
    message_index: z.number().int().nonnegative(),
    block_index: z.number().int().nonnegative(),
    text: z.string()
  }),
  z.object({
    index: z.number().int().nonnegative(),
    type: z.literal('tool_call'),
    role: z.enum(['user', 'assistant', 'tool']),
    ts: z.string(),
    message_index: z.number().int().nonnegative(),
    block_index: z.number().int().nonnegative(),
    id: z.string(),
    server: z.string(),
    tool: z.string(),
    args: z.unknown().optional()
  }),
  z.object({
    index: z.number().int().nonnegative(),
    type: z.literal('tool_result'),
    role: z.enum(['user', 'assistant', 'tool']),
    ts: z.string(),
    message_index: z.number().int().nonnegative(),
    block_index: z.number().int().nonnegative(),
    tool_use_id: z.string(),
    server: z.string(),
    tool: z.string(),
    ok: z.boolean(),
    duration_ms: z.number().optional(),
    content: z.array(
      z
        .object({
          text: z.string()
        })
        .passthrough()
    )
  })
]);

const WriteMarkdownReportSuccessSchema = z.object({
  ok: z.literal(true),
  path: z.string().describe('Resolved absolute path to the written markdown file.'),
  bytes: z.number().int().nonnegative().describe('UTF-8 byte length written to disk.'),
  chars: z.number().int().nonnegative().describe('Character count written to disk.'),
  overwritten: z.boolean().describe('True when an existing file was replaced.'),
  workspace_root: z.string().describe('Workspace root used for path safety validation.')
});

const WriteMarkdownReportErrorCodeSchema = z.enum([
  'PATH_ESCAPE',
  'PERMISSION_DENIED',
  'FILE_EXISTS',
  'INVALID_EXTENSION',
  'PARENT_DIR_MISSING',
  'IO_ERROR'
]);

const WriteMarkdownReportErrorSchema = z.object({
  ok: z.literal(false),
  error_code: WriteMarkdownReportErrorCodeSchema,
  error_message: z.string(),
  attempted_path: z.string().optional(),
  violated_constraint: z.string().optional()
});

const WriteMarkdownReportOutputSchema = z.object({
  ok: z.boolean(),
  path: z.string().optional(),
  bytes: z.number().int().nonnegative().optional(),
  chars: z.number().int().nonnegative().optional(),
  overwritten: z.boolean().optional(),
  workspace_root: z.string().optional(),
  error_code: WriteMarkdownReportErrorCodeSchema.optional(),
  error_message: z.string().optional(),
  attempted_path: z.string().optional(),
  violated_constraint: z.string().optional()
});

const SafeRelativePathSchema = z
  .string()
  .max(200)
  .regex(
    /^(?!\/)(?![A-Za-z]:)(?!.*(?:^|\/)\.\.(?:\/|$))[\w./-]+$/,
    'Must be a relative workspace path without ".." segments or absolute prefixes.'
  );

const GenerateServerEntryInputCoreSchema = z.object({
  id: z.string().describe('Server id key (kebab-case recommended).'),
  url: z.string().describe('MCP server URL (Streamable HTTP endpoint).'),
  transport: z.enum(['http']).optional().describe('MCPLab transport type (currently http).')
});

const GenerateServerEntryInputBaseSchema = GenerateServerEntryInputCoreSchema.extend({
  auth_type: z
    .enum(['none', 'bearer', 'api_key', 'oauth_client_credentials'])
    .optional()
    .describe('Authentication mode.'),
  bearer_token: z
    .string()
    .optional()
    .describe('Direct bearer token value or ${VAR} env reference when auth_type=bearer.'),
  bearer_env: z.string().optional().describe('Env var for bearer token when auth_type=bearer.'),
  api_key_header_name: z
    .string()
    .optional()
    .describe('Header name for API key auth (default: X-API-Key).'),
  api_key_value: z
    .string()
    .optional()
    .describe('API key value or ${VAR} env reference when auth_type=api_key.'),
  oauth_token_url: z
    .string()
    .optional()
    .describe('OAuth token URL when auth_type=oauth_client_credentials.'),
  oauth_client_id_env: z.string().optional().describe('OAuth client id env var.'),
  oauth_client_secret_env: z.string().optional().describe('OAuth client secret env var.'),
  oauth_scope: z.string().optional().describe('Optional OAuth scope.'),
  oauth_audience: z.string().optional().describe('Optional OAuth audience.')
});

const GenerateServerEntryPublicInputSchema = z.union([
  GenerateServerEntryInputCoreSchema.extend({
    auth_type: z.enum(['none']).optional()
  }),
  GenerateServerEntryInputCoreSchema.extend({
    auth_type: z.literal('bearer'),
    bearer_token: z.string(),
    bearer_env: z.string().optional()
  }),
  GenerateServerEntryInputCoreSchema.extend({
    auth_type: z.literal('bearer'),
    bearer_token: z.string().optional(),
    bearer_env: z.string()
  }),
  GenerateServerEntryInputCoreSchema.extend({
    auth_type: z.literal('api_key'),
    api_key_header_name: z.string().optional(),
    api_key_value: z.string()
  }),
  GenerateServerEntryInputCoreSchema.extend({
    auth_type: z.literal('oauth_client_credentials'),
    oauth_token_url: z.string(),
    oauth_client_id_env: z.string(),
    oauth_client_secret_env: z.string(),
    oauth_scope: z.string().optional(),
    oauth_audience: z.string().optional()
  })
]);

const GenerateServerEntryInputSchema = GenerateServerEntryInputBaseSchema.superRefine(
  (value, ctx) => {
    const authType = value.auth_type ?? 'none';
    if (authType === 'bearer') {
      if (!value.bearer_token && !value.bearer_env) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'auth_type=bearer requires at least one of bearer_token or bearer_env.'
        });
      }
    }
    if (authType === 'api_key') {
      if (!value.api_key_value) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'auth_type=api_key requires api_key_value.'
        });
      }
    }
    if (authType === 'oauth_client_credentials') {
      if (!value.oauth_token_url) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'auth_type=oauth_client_credentials requires oauth_token_url.'
        });
      }
      if (!value.oauth_client_id_env) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'auth_type=oauth_client_credentials requires oauth_client_id_env.'
        });
      }
      if (!value.oauth_client_secret_env) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'auth_type=oauth_client_credentials requires oauth_client_secret_env.'
        });
      }
    }
  }
);

export type SessionRuntime = {
  transport: StreamableHTTPServerTransport;
  server: McpServer;
};

export interface McplabMcpServerOptions {
  host: string;
  port: number;
  path: string;
  logger?: Pick<Console, 'log' | 'error'>;
}

export interface McplabMcpServerRuntime {
  host: string;
  port: number;
  path: string;
  close(): Promise<void>;
}

export async function startMcplabMcpServer(
  options: McplabMcpServerOptions
): Promise<McplabMcpServerRuntime> {
  const logger = options.logger ?? console;
  const sessions = new Map<string, SessionRuntime>();
  const httpServer = createServer(async (req, res) => {
    try {
      await handleHttpRequest(req, res, sessions, options.path, logger);
    } catch (error) {
      logger.error('[mcplab-mcp] request error:', error);
      if (!res.headersSent) {
        sendJson(res, 500, {
          jsonrpc: '2.0',
          error: { code: -32603, message: 'Internal server error' },
          id: null
        });
      } else {
        res.end();
      }
    }
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    httpServer.once('error', rejectListen);
    httpServer.listen(options.port, options.host, () => {
      httpServer.off('error', rejectListen);
      logger.error(
        `[mcplab-mcp] Streamable HTTP listening on http://${options.host}:${options.port}${options.path}`
      );
      resolveListen();
    });
  });

  const close = async () => {
    for (const [sessionId, runtime] of sessions) {
      try {
        await runtime.transport.close();
        await runtime.server.close();
      } catch (error) {
        logger.error(`[mcplab-mcp] failed to close session ${sessionId}:`, error);
      }
    }
    sessions.clear();
    await new Promise<void>((resolveClose) => {
      httpServer.close(() => resolveClose());
    });
  };

  return {
    host: options.host,
    port: options.port,
    path: options.path,
    close
  };
}

export function defaultMcplabMcpServerOptionsFromEnv(): McplabMcpServerOptions {
  return {
    host: process.env.MCP_HOST || DEFAULT_MCP_HOST,
    port: Number.parseInt(process.env.MCP_PORT ?? String(DEFAULT_MCP_PORT), 10),
    path: process.env.MCP_PATH || DEFAULT_MCP_PATH
  };
}

export function createConfiguredServer(): McpServer {
  const server = new McpServer({
    name: 'mcplab-assistant-server',
    version: SERVER_VERSION,
    title: 'MCPLab Assistant Server',
    description: 'MCPLab MCP tools for configs, runs, results, traces, and report workflows.',
    websiteUrl: 'https://mcplab.inspectr.dev',
    icons: [{ src: SERVER_ICON_URL, mimeType: 'image/svg+xml' }]
  });
  registerSkillDiscovery(server.server, registerSkills(server));
  registerTools(server);
  registerPrompts(server);
  patchToolSchemaDialect(server);
  return server;
}

const DRAFT_07_DIALECT = 'http://json-schema.org/draft-07/schema#';
const DRAFT_2020_12_DIALECT = 'https://json-schema.org/draft/2020-12/schema';

function rewriteJsonSchemaDialect(value: unknown): void {
  if (Array.isArray(value)) {
    for (const item of value) rewriteJsonSchemaDialect(item);
    return;
  }
  if (!value || typeof value !== 'object') return;
  const obj = value as Record<string, unknown>;
  if (obj.$schema === DRAFT_07_DIALECT) {
    obj.$schema = DRAFT_2020_12_DIALECT;
  }
  for (const key of Object.keys(obj)) {
    rewriteJsonSchemaDialect(obj[key]);
  }
}

/**
 * @modelcontextprotocol/sdk@1.30.0 always stamps tool input/output JSON Schemas
 * converted from Zod v3 as draft-07 ($schema is hardcoded, with no way for a
 * server author to opt into 2020-12 — see
 * https://github.com/modelcontextprotocol/typescript-sdk/issues/2721). Clients
 * that validate structured output strictly against 2020-12 reject every tool
 * call outright, which is what broke every mcplab_* tool after the 1.29.0 ->
 * 1.30.0 bump in this repo. Patch the already-installed tools/list handler to
 * relabel the dialect after the SDK builds its response.
 *
 * TODO: revisit once typescript-sdk#2721 is fixed upstream and we bump past
 * the version that carries the fix — this whole function can then be deleted.
 */
function patchToolSchemaDialect(server: McpServer): void {
  const protocol = server.server as unknown as {
    _requestHandlers: Map<string, (request: unknown, extra: unknown) => Promise<unknown>>;
  };
  const original = protocol._requestHandlers.get('tools/list');
  if (!original) return;
  protocol._requestHandlers.set('tools/list', async (request, extra) => {
    const result = await original(request, extra);
    rewriteJsonSchemaDialect(result);
    return result;
  });
}

export function registerTools(server: McpServer): void {
  const registerTool = <
    OutputArgs extends ZodRawShapeCompat | AnySchema = AnySchema,
    InputArgs extends undefined | ZodRawShapeCompat | AnySchema = undefined
  >(
    name: string,
    config: {
      title?: string;
      description?: string;
      inputSchema?: InputArgs;
      outputSchema?: OutputArgs;
      annotations?: ToolAnnotationHints;
      _meta?: Record<string, unknown>;
    },
    cb: (
      args: InputArgs extends ZodRawShapeCompat
        ? ShapeOutput<InputArgs>
        : InputArgs extends AnySchema
          ? SchemaOutput<InputArgs>
          : never
    ) => unknown
  ): void => {
    const resolvedTitle = resolveToolTitle(name, config.title, config.annotations?.title);
    const outputSchema =
      config.outputSchema ?? z.object({}).passthrough().describe('Structured tool response.');
    server.registerTool(
      name,
      {
        ...config,
        title: resolvedTitle,
        outputSchema,
        annotations: inferToolAnnotations(name, resolvedTitle, config.annotations)
      },
      cb as never
    );
  };

  registerTool(
    'mcplab_build_app_link',
    {
      description: 'Build a safe deep link to a local MCPLab app view.',
      inputSchema: {
        view: z.enum([
          'home',
          'evaluations',
          'run_evaluation',
          'results',
          'result_detail',
          'compare',
          'tool_analysis',
          'tool_analysis_results',
          'tool_analysis_result',
          'library_servers',
          'library_agents',
          'library_test_cases',
          'settings'
        ]),
        run_id: z.string().min(1).max(200).optional(),
        tool_analysis_id: z.string().min(1).max(200).optional(),
        config_id: z.string().min(1).max(200).optional(),
        agent: z.string().min(1).max(200).optional(),
        scenario: z.string().min(1).max(200).optional(),
        time_filter: z.enum(['last', 'custom']).optional(),
        time_preset: z.enum(['15min', '30min', '1h', '24h', '7d', '14d', '30d']).optional(),
        time_start: z.string().datetime().optional(),
        time_end: z.string().datetime().optional()
      },
      outputSchema: { url: z.string().url(), view: z.string(), path: z.string() }
    },
    async ({
      view,
      run_id,
      tool_analysis_id,
      config_id,
      agent,
      scenario,
      time_filter,
      time_preset,
      time_start,
      time_end
    }) =>
      withToolHandling(() => {
        const paths: Record<string, string> = {
          home: '/',
          evaluations: '/evaluations',
          run_evaluation: '/run',
          results: '/results',
          result_detail: '/results/detail',
          compare: '/compare',
          tool_analysis: '/tool-analysis',
          tool_analysis_results: '/tool-analysis/results',
          tool_analysis_result: '/tool-analysis/result',
          library_servers: '/servers',
          library_agents: '/agents',
          library_test_cases: '/test-cases',
          settings: '/settings'
        };
        const path = paths[view];
        if (!path) throw new Error(`Unsupported app view: ${view}`);
        const url = new URL(path, process.env.MCPLAB_APP_URL ?? 'http://127.0.0.1:8787');
        if (run_id) url.searchParams.set('run', run_id);
        if (tool_analysis_id) url.searchParams.set('tool_analysis_id', tool_analysis_id);
        if (config_id) url.searchParams.set('config', config_id);
        if (agent) url.searchParams.set('agent', agent);
        if (scenario) url.searchParams.set('scenario', scenario);
        if (time_filter) url.searchParams.set('time_filter', time_filter);
        if (time_preset) url.searchParams.set('time_preset', time_preset);
        if (time_start) url.searchParams.set('time_start', time_start);
        if (time_end) url.searchParams.set('time_end', time_end);
        if (view === 'result_detail' && !run_id)
          throw new Error('run_id is required for result_detail');
        if (view === 'tool_analysis_result' && !tool_analysis_id)
          throw new Error('tool_analysis_id is required for tool_analysis_result');
        return ok(`Built app link for ${view}`, { url: url.toString(), view, path });
      })
  );

  registerTool(
    'mcplab_write_markdown_report',
    {
      description:
        'Write a Markdown (.md or .markdown) file to a path within the current workspace. Returns structured output with ok:true and the resolved path on success. On failure, returns ok:false with an error_code from: PATH_ESCAPE (path traversal attempt), FILE_EXISTS (file already exists and overwrite is false), PERMISSION_DENIED, PARENT_DIR_MISSING (create_dirs is false and parent does not exist), INVALID_EXTENSION (not .md or .markdown), IO_ERROR.',
      outputSchema: WriteMarkdownReportOutputSchema,
      inputSchema: {
        output_path: z
          .string()
          .max(200)
          .regex(/^[^\0]+\.(?:md|markdown)$/i, 'output_path must end with .md or .markdown.')
          .describe(
            "Target .md/.markdown path. Use a relative path (e.g. mcplab/reports/my-report.md) — relative paths are always safe and resolve against the server's working directory (process.cwd()). Absolute paths are accepted only if they stay inside that directory; any path that escapes it is rejected with error_code PATH_ESCAPE."
          ),
        markdown: z
          .string()
          .min(1, 'Markdown content must not be empty.')
          .max(10485760, 'Markdown must not exceed 10 MiB')
          .describe('Markdown content to write. Maximum 10 MiB.'),
        overwrite: z
          .boolean()
          .default(false)
          .describe('Overwrite existing file if true. Defaults to false.'),
        create_dirs: z
          .boolean()
          .default(true)
          .describe('Create missing parent directories if true. Defaults to true.')
      }
    },
    async ({ output_path, markdown, overwrite, create_dirs }) => {
      try {
        const targetPath = resolvePathInsideWorkspace(output_path);
        const extension = extname(targetPath).toLowerCase();
        if (extension !== '.md' && extension !== '.markdown') {
          const structured = {
            ok: false as const,
            error_code: 'INVALID_EXTENSION' as const,
            error_message: 'output_path must end with .md or .markdown',
            attempted_path: output_path,
            violated_constraint: 'MARKDOWN_EXTENSION_REQUIRED'
          };
          return {
            isError: true,
            content: [{ type: 'text' as const, text: `Error: ${structured.error_message}` }],
            structuredContent: structured
          };
        }
        const parentDir = dirname(targetPath);
        if (create_dirs) {
          try {
            mkdirSync(parentDir, { recursive: true });
          } catch (error: unknown) {
            const code =
              typeof error === 'object' && error !== null && 'code' in error
                ? String((error as { code?: unknown }).code ?? '')
                : '';
            const structured = {
              ok: false as const,
              error_code: (code === 'EACCES' || code === 'EPERM'
                ? 'PERMISSION_DENIED'
                : 'IO_ERROR') as 'PERMISSION_DENIED' | 'IO_ERROR',
              error_message: error instanceof Error ? error.message : String(error),
              attempted_path: targetPath
            };
            return {
              isError: true,
              content: [{ type: 'text' as const, text: `Error: ${structured.error_message}` }],
              structuredContent: structured
            };
          }
        } else if (!existsSync(parentDir)) {
          const structured = {
            ok: false as const,
            error_code: 'PARENT_DIR_MISSING' as const,
            error_message: `Parent directory does not exist: ${parentDir}`,
            attempted_path: targetPath
          };
          return {
            isError: true,
            content: [{ type: 'text' as const, text: `Error: ${structured.error_message}` }],
            structuredContent: structured
          };
        }
        const fileExists = existsSync(targetPath);
        if (fileExists && !overwrite) {
          const structured = {
            ok: false as const,
            error_code: 'FILE_EXISTS' as const,
            error_message: `File already exists: ${targetPath} (set overwrite=true to replace it)`,
            attempted_path: targetPath
          };
          return {
            isError: true,
            content: [{ type: 'text' as const, text: `Error: ${structured.error_message}` }],
            structuredContent: structured
          };
        }
        const normalized = markdown.endsWith('\n') ? markdown : `${markdown}\n`;
        try {
          writeFileSync(targetPath, normalized, 'utf8');
        } catch (error: unknown) {
          const code =
            typeof error === 'object' && error !== null && 'code' in error
              ? String((error as { code?: unknown }).code ?? '')
              : '';
          const structured = {
            ok: false as const,
            error_code: (code === 'EACCES' || code === 'EPERM'
              ? 'PERMISSION_DENIED'
              : 'IO_ERROR') as 'PERMISSION_DENIED' | 'IO_ERROR',
            error_message: error instanceof Error ? error.message : String(error),
            attempted_path: targetPath
          };
          return {
            isError: true,
            content: [{ type: 'text' as const, text: `Error: ${structured.error_message}` }],
            structuredContent: structured
          };
        }
        return ok(`Wrote Markdown report to ${targetPath}`, {
          ok: true,
          path: targetPath,
          bytes: Buffer.byteLength(normalized, 'utf8'),
          chars: normalized.length,
          overwritten: fileExists,
          workspace_root: process.cwd()
        });
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        const isPathEscape = message.toLowerCase().includes('escapes workspace root');
        const structured = {
          ok: false as const,
          error_code: (isPathEscape ? 'PATH_ESCAPE' : 'IO_ERROR') as 'PATH_ESCAPE' | 'IO_ERROR',
          error_message: message,
          attempted_path: output_path,
          violated_constraint: isPathEscape ? 'WORKSPACE_CONTAINMENT' : undefined
        };
        return {
          isError: true,
          content: [{ type: 'text' as const, text: `Error: ${structured.error_message}` }],
          structuredContent: removeUndefined(structured)
        };
      }
    }
  );

  registerTool(
    'mcplab_search_markdown_reports',
    {
      description:
        'Search saved Markdown report FILES under mcplab/reports. Use this to locate report documents by filename, path, run-id substring, or report text metadata; it does not search evaluation answers, traces, or tool-analysis records.',
      outputSchema: {
        reports_dir: z.string(),
        run_id_filter: z.string().optional(),
        query: z.string().optional(),
        offset: z.number().int().min(0),
        limit: z.number().int().positive().max(200),
        returned: z.number().int().nonnegative(),
        total_matching: z.number().int().nonnegative(),
        next_offset: z.number().int().min(0).nullable(),
        items: z.array(
          z.object({
            path: z.string(),
            relativePath: z.string(),
            name: z.string(),
            sizeBytes: z.number().int().nonnegative(),
            mtime: z.string()
          })
        )
      },
      inputSchema: {
        run_id: z
          .string()
          .optional()
          .describe('Optional run id substring filter (matches path/name).'),
        query: z
          .string()
          .optional()
          .describe('Optional case-insensitive search query across report path/name fields.'),
        limit: z
          .number()
          .int()
          .positive()
          .max(200)
          .default(20)
          .describe('Max reports to return (default 20).'),
        offset: z
          .number()
          .int()
          .min(0)
          .default(0)
          .describe('Pagination offset into matching results (default 0).')
      }
    },
    async ({ run_id, query, limit, offset }) => {
      return withToolHandling(async () => {
        const root = resolveMarkdownReportsDir();
        const all = listMarkdownReportsFromDisk(root);
        const runFilter = String(run_id ?? '').trim();
        const searchQuery = String(query ?? '')
          .trim()
          .toLowerCase();
        const filtered = all.filter((item) => {
          if (
            runFilter &&
            !item.relativePath.includes(runFilter) &&
            !item.name.includes(runFilter)
          ) {
            return false;
          }
          if (!searchQuery) return true;
          const hay = `${item.path}\n${item.relativePath}\n${item.name}`.toLowerCase();
          return hay.includes(searchQuery);
        });
        const start = Math.max(0, offset ?? 0);
        const pageSize = limit ?? 20;
        const capped = filtered.slice(start, start + pageSize);
        const nextOffset = start + capped.length < filtered.length ? start + capped.length : null;
        return ok(`Found ${capped.length}/${filtered.length} markdown report(s) in ${root}`, {
          reports_dir: root,
          run_id_filter: runFilter || undefined,
          query: searchQuery || undefined,
          offset: start,
          limit: pageSize,
          returned: capped.length,
          total_matching: filtered.length,
          next_offset: nextOffset,
          items: capped
        });
      });
    }
  );

  registerTool(
    'mcplab_read_markdown_report',
    {
      description:
        'Read a saved markdown report by reports-root-relative path (under mcplab/reports), with optional truncation.',
      outputSchema: {
        reports_dir: z.string(),
        path: z.string(),
        relativePath: z.string(),
        name: z.string(),
        sizeBytes: z.number().int().nonnegative(),
        mtime: z.string(),
        truncated: z.boolean(),
        content: z.string()
      },
      inputSchema: {
        path: SafeRelativePathSchema.describe(
          'Report path relative to the reports root (e.g. team/run-2026-05-03.md). Do not prefix with mcplab/reports/.'
        ),
        max_chars: z
          .number()
          .int()
          .positive()
          .optional()
          .describe('Optional truncation for markdown content preview (default 20000).')
      }
    },
    async ({ path, max_chars }) => {
      return withToolHandling(async () => {
        validateWorkspaceRelativePath(path, 'path');
        const root = resolveMarkdownReportsDir();
        const targetPath = resolveMarkdownReportPath(root, path);
        if (!isMarkdownReportExt(targetPath)) {
          throw new Error('path must point to a .md or .markdown file');
        }
        const st = statSync(targetPath);
        if (!st.isFile()) throw new Error(`Report not found: ${targetPath}`);
        if (st.size > MAX_MARKDOWN_REPORT_READ_BYTES) {
          throw new Error(`Report exceeds ${MAX_MARKDOWN_REPORT_READ_BYTES} bytes`);
        }
        const raw = readFileSync(targetPath, 'utf8');
        const preview = truncate(raw, max_chars ?? 20_000);
        return ok(
          `Read markdown report ${relative(process.cwd(), targetPath).split(sep).join('/')}`,
          {
            reports_dir: root,
            path: relative(process.cwd(), targetPath).split(sep).join('/'),
            relativePath: relative(root, targetPath).split(sep).join('/'),
            name: basename(targetPath),
            sizeBytes: st.size,
            mtime: st.mtime.toISOString(),
            truncated: preview.length < raw.length,
            content: preview
          }
        );
      });
    }
  );

  registerTool(
    'mcplab_list_library',
    {
      description:
        'List reusable MCPLab library entries (servers, agents, scenarios) from a bundle root such as mcplab/ or examples/libraries/.',
      outputSchema: LibraryEntrySchema,
      inputSchema: {
        kind: z
          .enum(['all', 'servers', 'agents', 'browser_providers', 'test_cases', 'scenarios'])
          .optional()
          .describe('Which library category to list. Defaults to all.'),
        includeContent: z
          .boolean()
          .optional()
          .describe('Include parsed YAML content for each item (larger output).')
      }
    },
    async ({ kind, includeContent }) => {
      return withToolHandling(async () => {
        const selectedKind = kind ?? 'all';
        const root = resolveBundleRoot();
        const data = readLibrary(root, Boolean(includeContent), selectedKind);
        const structured =
          selectedKind === 'all'
            ? data
            : {
                bundleRoot: data.bundleRoot,
                servers: selectedKind === 'servers' ? data.servers : [],
                agents: selectedKind === 'agents' ? data.agents : [],
                browser_providers:
                  selectedKind === 'browser_providers' ? data.browser_providers : [],
                test_cases: selectedKind === 'test_cases' ? data.test_cases : [],
                scenarios: selectedKind === 'scenarios' ? data.scenarios : []
              };

        return ok(`Loaded MCPLab library from ${root}`, structured);
      });
    }
  );

  registerTool(
    'mcplab_get_library_item',
    {
      description:
        'Get a specific reusable server, agent, browser provider, test case, or scenario definition from a MCPLab library bundle and return both structured data and YAML.',
      outputSchema: {
        bundleRoot: z.string(),
        kind: z.enum(['servers', 'agents', 'browser_providers', 'test_cases', 'scenarios']),
        id: z.string(),
        file: z.string().optional(),
        yaml: z.string(),
        content: GenericObjectSchema
      },
      inputSchema: {
        kind: z
          .enum(['servers', 'agents', 'browser_providers', 'test_cases', 'scenarios'])
          .describe('Library category.'),
        id: z.string().describe('Entry id (for scenarios this is scenario.id, not filename).')
      }
    },
    async ({ kind, id }) => {
      return withToolHandling(async () => {
        const root = resolveBundleRoot();
        const item = getLibraryItem(root, kind, id);
        return ok(`Loaded ${kind.slice(0, -1)} '${id}' from ${root}`, item);
      });
    }
  );

  registerTool(
    'mcplab_generate_server_entry',
    {
      description:
        'Generate a MCPLab servers.yaml entry (or inline config block) for an MCP server connection.',
      outputSchema: {
        id: z.string(),
        entry: ServerEntrySchema,
        yaml: z.string()
      },
      inputSchema: GenerateServerEntryPublicInputSchema
    },
    async (input) => {
      return withToolHandling(async () => {
        const parsed = GenerateServerEntryInputSchema.parse(input);
        const entry = buildServerEntry(parsed);
        return ok(`Generated server entry '${parsed.id}'`, {
          id: parsed.id,
          entry,
          yaml: stringifyYaml({ [parsed.id]: entry }).trimEnd()
        });
      });
    }
  );

  registerTool(
    'mcplab_generate_agent_entry',
    {
      description:
        'Generate a MCPLab agents.yaml entry (provider/model/system settings) for evaluation runs.',
      outputSchema: {
        id: z.string(),
        entry: AgentEntrySchema,
        yaml: z.string()
      },
      inputSchema: {
        id: z.string().describe('Agent id key (kebab-case recommended).'),
        provider: z
          .enum(['openai', 'anthropic', 'azure_openai', 'azure_foundry'])
          .describe('LLM provider supported by MCPLab.'),
        model: z
          .string()
          .describe('Model id or deployment name (for Azure OpenAI and Azure Foundry).'),
        temperature: z.number().optional().describe('Sampling temperature.'),
        max_tokens: z.number().int().positive().optional().describe('Maximum output tokens.'),
        system: z.string().optional().describe('Optional system prompt.')
      }
    },
    async ({ id, ...agent }) => {
      return withToolHandling(async () => {
        const entry = removeUndefined(agent);
        return ok(`Generated agent entry '${id}'`, {
          id,
          entry,
          yaml: stringifyYaml({ [id]: entry }).trimEnd()
        });
      });
    }
  );

  registerTool(
    'mcplab_generate_browser_agent_entry',
    {
      description:
        'Generate an agents.yaml entry for a Rover browser agent. Browser agents reference a validated browser provider profile and are executed by Rover, not by an LLM API.',
      outputSchema: {
        id: z.string(),
        entry: z.object({
          type: z.literal('browser'),
          name: z.string().optional(),
          provider: z.string(),
          url: z.string(),
          new_conversation_between_scenarios: z.boolean().optional()
        }),
        yaml: z.string()
      },
      inputSchema: {
        id: z.string().describe('Browser agent id key (kebab-case recommended).'),
        name: z.string().optional().describe('Human-readable browser agent name.'),
        provider: z
          .string()
          .min(1)
          .describe('Provider id from browser-providers/<provider-id>.yaml.'),
        url: z.string().url().describe('Browser origin where Rover should execute the agent.'),
        new_conversation_between_scenarios: z
          .boolean()
          .optional()
          .describe('Whether Rover should start a new conversation between scenarios.')
      }
    },
    async ({ id, name, provider, url, new_conversation_between_scenarios }) =>
      withToolHandling(async () => {
        const entry = removeUndefined({
          type: 'browser' as const,
          name,
          provider,
          url,
          new_conversation_between_scenarios
        });
        return ok(`Generated browser agent entry '${id}'`, {
          id,
          entry,
          yaml: stringifyYaml({ [id]: entry }).trimEnd()
        });
      })
  );

  registerTool(
    'mcplab_create_test_case',
    {
      description:
        'Create one reviewed MCPLab Test Case in mcplab/test-cases/. Put evaluation checks in the eval object for full support of response, tool-input, and agent assertions. Simple shorthand fields are supported for basic cases; do not provide a shorthand field together with its equivalent eval field. This is a scoped YAML write and refuses duplicate IDs.',
      outputSchema: { id: z.string(), path: z.string(), test_case: ScenarioEntrySchema },
      inputSchema: {
        id: z
          .string()
          .min(1)
          .describe('Stable Test Case id; letters, numbers, hyphens, and underscores.'),
        name: z
          .string()
          .optional()
          .describe('Human-readable Test Case label; defaults to id when blank.'),
        servers: z.array(z.string()).min(1).describe('MCP server ids available to this Test Case.'),
        prompt: z
          .string()
          .min(1)
          .max(4000)
          .describe('Task prompt executed by the evaluation agent.'),
        required_tools: z
          .array(ToolExpressionSchema)
          .optional()
          .describe(
            'Simple shorthand for eval.tool_constraints.required_tools. Use for basic checks only; put new or advanced rules under eval. Do not provide both.'
          ),
        forbidden_tools: z
          .array(z.string())
          .optional()
          .describe(
            'Simple shorthand for eval.tool_constraints.forbidden_tools. Use for basic checks only; put new or advanced rules under eval. Do not provide both.'
          ),
        tool_sequence: z
          .array(ToolExpressionSchema)
          .min(1)
          .optional()
          .describe(
            'Simple shorthand for eval.tool_sequence: a flat ordered list of raw MCP tool names. Use eval for new or advanced rules. Do not provide both.'
          ),
        extract_rules: z
          .array(
            z.object({
              name: z.string().describe('Extracted field name.'),
              regex: z.string().describe('Regex applied to final_text.')
            })
          )
          .optional()
          .describe('Extract values from the final response for trend analysis.'),
        response_regex_patterns: z
          .array(z.string())
          .optional()
          .describe(
            'Simple shorthand for response regex checks. Use eval.response_assertions for new or advanced checks; choose type=contains for literal text. Do not provide both.'
          ),
        eval: EvalRulesSchema.optional().describe(
          'Full evaluation-rule object. Use this for new authoring or whenever you need more than one rule type; do not combine it with equivalent shorthand fields.'
        )
      }
    },
    async ({
      id,
      name,
      servers,
      prompt,
      required_tools,
      forbidden_tools,
      tool_sequence,
      extract_rules,
      response_regex_patterns,
      eval: evalRules
    }) =>
      withToolHandling(async () => {
        const bundleRoot = resolveBundleRoot();
        const library = readLibrary(bundleRoot, false);
        const created = createTestCaseFile({
          librariesDir: bundleRoot,
          knownServerIds: library.servers.map((item) => item.id),
          testCase: {
            id,
            name,
            servers,
            prompt,
            requiredTools: required_tools,
            forbiddenTools: forbidden_tools,
            toolSequence: tool_sequence,
            extractRules: extract_rules,
            responseRegexPatterns: response_regex_patterns,
            eval: evalRules
          }
        });
        return ok(`Created Test Case '${created.id}'`, {
          id: created.id,
          path: created.path,
          test_case: created.testCase
        });
      })
  );

  registerTool(
    'mcplab_get_test_case',
    {
      description: 'Read one existing MCPLab test case, including its full parsed YAML content.',
      inputSchema: { file_path: z.string().describe('Path relative to mcplab/test-cases/.') },
      outputSchema: { path: z.string(), test_case: ScenarioEntrySchema }
    },
    async ({ file_path }) =>
      withToolHandling(() => {
        const result = readTestCaseFile({ librariesDir: resolveBundleRoot(), filePath: file_path });
        return ok(`Read Test Case '${result.id}'`, {
          path: result.path,
          test_case: result.testCase
        });
      })
  );

  registerTool(
    'mcplab_update_test_case',
    {
      description:
        'Replace one existing MCPLab test case in place. Put evaluation checks in the eval object for full support of response, tool-input, and agent assertions. Simple shorthand fields are supported for basic cases; do not provide a shorthand field together with its equivalent eval field. Requires confirm=true and never creates a new file.',
      inputSchema: {
        file_path: z
          .string()
          .describe('Path to an existing test case relative to mcplab/test-cases/.'),
        confirm: z
          .literal(true)
          .describe('Required confirmation that the existing file should be overwritten.'),
        id: z
          .string()
          .min(1)
          .describe('Stable Test Case id; letters, numbers, hyphens, and underscores.'),
        name: z
          .string()
          .optional()
          .describe('Human-readable Test Case label; defaults to id when blank.'),
        servers: z.array(z.string()).min(1).describe('MCP server ids available to this Test Case.'),
        prompt: z
          .string()
          .min(1)
          .max(4000)
          .describe('Task prompt executed by the evaluation agent.'),
        required_tools: z
          .array(ToolExpressionSchema)
          .optional()
          .describe(
            'Simple shorthand for eval.tool_constraints.required_tools. Use for basic checks only; put new or advanced rules under eval. Do not provide both.'
          ),
        forbidden_tools: z
          .array(z.string())
          .optional()
          .describe(
            'Simple shorthand for eval.tool_constraints.forbidden_tools. Use for basic checks only; put new or advanced rules under eval. Do not provide both.'
          ),
        tool_sequence: z
          .array(ToolExpressionSchema)
          .min(1)
          .optional()
          .describe(
            'Simple shorthand for eval.tool_sequence: a flat ordered list of raw MCP tool names. Use eval for new or advanced rules. Do not provide both.'
          ),
        extract_rules: z
          .array(
            z.object({
              name: z.string().describe('Extracted field name.'),
              regex: z.string().describe('Regex applied to final_text.')
            })
          )
          .optional()
          .describe('Extract values from the final response for trend analysis.'),
        response_regex_patterns: z
          .array(z.string())
          .optional()
          .describe(
            'Simple shorthand for response regex checks. Use eval.response_assertions for new or advanced checks; choose type=contains for literal text. Do not provide both.'
          ),
        eval: EvalRulesSchema.optional().describe(
          'Full evaluation-rule object. Use this for new authoring or whenever you need more than one rule type; do not combine it with equivalent shorthand fields.'
        )
      },
      outputSchema: { id: z.string(), path: z.string(), test_case: ScenarioEntrySchema }
    },
    async ({
      file_path,
      confirm: _confirm,
      id,
      name,
      servers,
      prompt,
      required_tools,
      forbidden_tools,
      tool_sequence,
      extract_rules,
      response_regex_patterns,
      eval: evalRules
    }) =>
      withToolHandling(() => {
        const library = readLibrary(resolveBundleRoot(), false);
        const updated = updateTestCaseFile({
          librariesDir: resolveBundleRoot(),
          knownServerIds: library.servers.map((item) => item.id),
          filePath: file_path,
          testCase: {
            id,
            name,
            servers,
            prompt,
            requiredTools: required_tools,
            forbiddenTools: forbidden_tools,
            toolSequence: tool_sequence,
            extractRules: extract_rules,
            responseRegexPatterns: response_regex_patterns,
            eval: evalRules
          }
        });
        return ok(`Updated Test Case '${updated.id}'`, {
          id: updated.id,
          path: updated.path,
          test_case: updated.testCase
        });
      })
  );

  registerTool(
    'mcplab_create_evaluation_config',
    {
      description:
        'Create one reviewed MCPLab evaluation configuration in mcplab/evals/, optionally inside a relative folder such as mcp-dev/routines. Absolute paths and paths that escape the evals directory are rejected. This is a scoped YAML write with automatic filename normalization and collision handling. In scenario eval blocks, use the full evaluation rules for response, tool-input, and agent checks: tool_constraints, flat tool_sequence, response_assertions (contains, equals, regex, and JSONPath variants), tool_input_assertions, tool_output_assertions, agent_assertions, and agent_context. Use contains for literal text; use regex only for patterns. Do not combine eval rules with equivalent shorthand fields.',
      outputSchema: {
        file_name: z.string(),
        path: z.string(),
        relative_path: z.string(),
        config: GenericObjectSchema
      },
      inputSchema: {
        file_name: z
          .string()
          .min(1)
          .describe(
            'Destination YAML filename under mcplab/evals/. Extension is added if omitted.'
          ),
        folder: z
          .string()
          .optional()
          .describe(
            'Optional folder path relative to mcplab/evals/, such as mcp-dev/routines. Absolute paths and paths that escape the evals directory are rejected.'
          ),
        config: GenericObjectSchema.describe(
          'Complete MCPLab evaluation configuration. Scenario eval blocks support tool_constraints, a flat tool_sequence, response_assertions (contains, not_contains, starts_with, ends_with, equals, regex, and JSONPath variants), tool_input_assertions, tool_output_assertions, agent_assertions, and agent_context. Use contains for literal response text; use regex only when pattern matching is required.'
        )
      }
    },
    async ({ file_name, folder, config }) =>
      withToolHandling(async () => {
        const created = createEvaluationConfigFile({
          evalsDir: join(resolveBundleRoot(), 'evals'),
          fileName: file_name,
          folder,
          config: config as unknown as SourceEvalConfig
        });
        return ok(`Created evaluation configuration '${created.fileName}'`, {
          file_name: created.fileName,
          path: created.path,
          relative_path: created.relativePath,
          config: created.config as unknown as Record<string, unknown>
        });
      })
  );

  registerTool(
    'mcplab_get_evaluation_config',
    {
      description:
        'Read one existing MCPLab evaluation config, including its full parsed YAML content. Returned scenario eval blocks may use full tool constraints, flat tool sequences, response/tool-input assertions, agent assertions, and agent context.',
      inputSchema: {
        config_path: z
          .string()
          .describe(
            'Path to an existing eval YAML, relative to the MCPLab evals directory. Invalid, missing, or out-of-root paths return an error; the tool never silently coerces them.'
          )
      },
      outputSchema: z.object({
        path: z.string(),
        relative_path: z.string(),
        config: GenericObjectSchema
      })
    },
    async ({ config_path }) =>
      withToolHandling(() => {
        const result = readEvaluationConfigFile({
          evalsDir: join(resolveBundleRoot(), 'evals'),
          filePath: config_path
        });
        return ok(`Read evaluation config '${result.relativePath}'`, {
          path: result.path,
          relative_path: result.relativePath,
          config: result.config as unknown as Record<string, unknown>
        });
      })
  );

  registerTool(
    'mcplab_update_evaluation_config',
    {
      description:
        'Replace one existing MCPLab evaluation config in place after normalization. Requires confirm=true; refuses missing or out-of-root paths and never creates a new file. In scenario eval blocks, use the full evaluation rules for response, tool-input, and agent checks: tool_constraints, flat tool_sequence, response_assertions (contains, equals, regex, and JSONPath variants), tool_input_assertions, tool_output_assertions, agent_assertions, and agent_context. Use contains for literal text; use regex only for patterns. Do not combine eval rules with equivalent shorthand fields.',
      inputSchema: {
        config_path: z
          .string()
          .describe(
            'Path to an existing eval YAML, relative to the MCPLab evals directory. Invalid, missing, or out-of-root paths return an error; the tool never silently coerces them.'
          ),
        config: GenericObjectSchema.describe(
          'Complete replacement evaluation configuration. Scenario eval blocks support tool_constraints, a flat tool_sequence, response_assertions (contains, not_contains, starts_with, ends_with, equals, regex, and JSONPath variants), tool_input_assertions, tool_output_assertions, agent_assertions, and agent_context. Use contains for literal response text; use regex only when pattern matching is required.'
        ),
        confirm: z
          .literal(true)
          .describe('Required confirmation that the existing file should be overwritten.')
      },
      outputSchema: {
        file_name: z.string(),
        path: z.string(),
        relative_path: z.string(),
        config: GenericObjectSchema,
        warnings: z.array(z.string())
      }
    },
    async ({ config_path, config }) =>
      withToolHandling(() => {
        const updated = updateEvaluationConfigFile({
          evalsDir: join(resolveBundleRoot(), 'evals'),
          filePath: config_path,
          config: config as unknown as SourceEvalConfig
        });
        return ok(`Updated evaluation config '${updated.relativePath}'`, {
          file_name: updated.fileName,
          path: updated.path,
          relative_path: updated.relativePath,
          config: updated.config as unknown as Record<string, unknown>,
          warnings: updated.warnings
        });
      })
  );

  registerTool(
    'mcplab_generate_scenario_entry',
    {
      description:
        'Generate a MCPLab scenario YAML snippet with prompt, server links, and optional evaluation/extract rules. Put checks in the eval object for full assertion support; simple shorthand fields are supported for basic cases and must not be combined with equivalent eval fields.',
      outputSchema: {
        scenario: ScenarioEntrySchema,
        yaml: z.string(),
        yaml_library_file: z.string(),
        yaml_inline_list_item: z.string(),
        format: z.enum(['library-scenario-file', 'inline-scenarios-list-item']),
        warnings: z.array(z.string())
      },
      inputSchema: {
        id: z
          .string()
          .optional()
          .describe('Scenario id (kebab-case). Auto-derived from name if omitted.'),
        name: z
          .string()
          .optional()
          .describe('Optional human-readable scenario label. Also used to derive id when omitted.'),
        agent: z
          .string()
          .optional()
          .describe('Optional pinned agent id. Omit to use mcplab run --agents selection.'),
        servers: z
          .array(z.string())
          .min(1)
          .describe('One or more server ids; emitted as scenario-owned mcp_servers refs.'),
        prompt: z
          .string()
          .min(1)
          .max(4000)
          .describe('The task prompt the evaluation agent should execute (1-4000 chars).'),
        required_tools: z
          .array(ToolExpressionSchema)
          .optional()
          .describe(
            'Simple shorthand for eval.tool_constraints.required_tools. Use for basic checks only; put new or advanced rules under eval. Do not provide both.'
          ),
        forbidden_tools: z
          .array(z.string())
          .optional()
          .describe(
            'Simple shorthand for eval.tool_constraints.forbidden_tools. Use for basic checks only; put new or advanced rules under eval. Do not provide both.'
          ),
        tool_sequence: z
          .array(ToolExpressionSchema)
          .min(1)
          .optional()
          .describe(
            'Simple shorthand for eval.tool_sequence: a flat ordered list of raw MCP tool names. Use eval for new or advanced rules. Do not provide both.'
          ),
        response_regex_patterns: z
          .array(z.string())
          .optional()
          .describe(
            'Simple shorthand for response regex checks. Use eval.response_assertions for new or advanced checks; choose type=contains for literal text. Do not provide both.'
          ),
        eval: EvalRulesSchema.optional().describe(
          'Full evaluation-rule object. Use this for new authoring or whenever you need more than one rule type; do not combine it with equivalent shorthand fields.'
        ),
        extract_rules: z
          .array(
            z.object({
              name: z.string().describe('Extracted field name.'),
              regex: z.string().describe('Regex applied to final_text.')
            })
          )
          .optional()
          .describe('Value extraction rules from final_text.'),
        as_library_file: z
          .boolean()
          .optional()
          .describe(
            'True returns standalone scenario YAML file content; false returns list item snippet.'
          )
      }
    },
    async (input) => {
      return withToolHandling(async () => {
        const scenario = buildScenario(input);
        const asLibraryFile = Boolean(input.as_library_file);
        const yamlLibraryFile = stringifyYaml(scenario).trimEnd();
        const yamlInlineListItem = indentBlock(stringifyYaml([scenario]).trimEnd(), 2);
        const warnings = validateScenarioHeuristics(scenario);
        return ok(`Generated scenario '${scenario.id}'`, {
          scenario,
          yaml: asLibraryFile ? yamlLibraryFile : yamlInlineListItem,
          yaml_library_file: yamlLibraryFile,
          yaml_inline_list_item: yamlInlineListItem,
          format: asLibraryFile ? 'library-scenario-file' : 'inline-scenarios-list-item',
          warnings
        });
      });
    }
  );

  registerTool(
    'mcplab_list_evaluation_configs',
    {
      description:
        'List MCPLab evaluation configurations with nested-suite filtering and deterministic sorting.',
      inputSchema: {
        suite: z.string().optional(),
        query: z.string().optional(),
        sort_by: z.enum(['name', 'scenarios', 'agents', 'updated_at']).optional(),
        sort_direction: z.enum(['asc', 'desc']).optional()
      },
      outputSchema: EvaluationConfigListSchema
    },
    async ({ suite, query, sort_by, sort_direction }) =>
      withToolHandling(() =>
        ok(
          'Listed evaluation configurations',
          listEvaluationConfigs({ suite, query, sortBy: sort_by, sortDirection: sort_direction })
        )
      )
  );

  registerTool(
    'mcplab_validate_config',
    {
      description:
        'Validate and expand a MCPLab config file via mcplab-core loadConfig(), including server/agent/scenario library references.',
      outputSchema: {
        configPath: z.string(),
        bundleRoot: z.string(),
        hash: z.string(),
        summary: ConfigSummarySchema,
        resolved_config: z.object({
          servers: z.record(z.string(), GenericObjectSchema),
          agents: z.record(z.string(), AgentEntrySchema),
          scenarios: z.array(ResolvedScenarioSchema),
          run_defaults: RunDefaultsSchema.optional()
        })
      },
      inputSchema: {
        config_path: z.string().describe('Path to MCPLab eval YAML config.'),
        scenario_id: z
          .string()
          .optional()
          .describe('Optional single scenario id to validate selection.')
      }
    },
    async ({ config_path, scenario_id }) => {
      return withToolHandling(async () => {
        const bundleRoot = resolveBundleRoot();
        const loaded = loadConfig(resolve(config_path), {
          bundleRoot
        });
        const mergedConfig = mergeLibraryServersAndAgents(
          loaded.config,
          readLibraryAgentsAndServers(bundleRoot)
        );
        const selected = selectScenarios(mergedConfig, scenario_id);
        const summary = summarizeConfig(selected);
        return ok(`Validated config ${config_path}`, {
          configPath: resolve(config_path),
          bundleRoot: detectLikelyBundleRoot(resolve(config_path)),
          hash: loaded.hash,
          summary,
          resolved_config: selected
        });
      });
    }
  );

  registerTool(
    'mcplab_run_eval',
    {
      description:
        'Execute a MCPLab evaluation immediately in this MCP server process using mcplab-core runAll(). Use this when the caller needs results now; use mcplab_queue_run to hand the run to the APP queue instead.',
      outputSchema: {
        run_dir: z.string(),
        total_scenarios: z.number().int().nonnegative(),
        total_runs: z.number().int().nonnegative(),
        passed_runs: z.number().int().nonnegative(),
        failed_runs: z.number().int().nonnegative(),
        skipped_runs: z.number().int().nonnegative(),
        duration_ms: z.number().nonnegative(),
        summary: ResultsSummarySchema,
        metadata: ResultsMetadataSchema,
        scenarios: z.array(
          z.object({
            scenario_id: z.string(),
            agent: z.string(),
            server_variant: z.string().optional(),
            servers: z.array(z.string()).optional(),
            pass_rate: z.number().nullable(),
            tool_usage_frequency: z.record(z.string(), z.number())
          })
        ),
        effective_server_overrides: z.record(z.string(), z.array(z.string())),
        effective_server_variants: z
          .record(z.string(), z.record(z.string(), z.array(z.string())))
          .optional(),
        report_html_preview: z.string()
      },
      inputSchema: {
        config_path: z.string().describe('Path to MCPLab eval YAML config.'),
        scenario_id: z.string().optional().describe('Optional scenario id to run.'),
        runs_per_scenario: z
          .number()
          .int()
          .positive()
          .optional()
          .describe('Runs per scenario (default 1).'),
        ...RuntimeServerSelectionSchema,
        scenario_server_overrides: z
          .record(z.string(), z.array(z.string()))
          .optional()
          .describe('Optional per-scenario MCP server ref overrides for this run.')
      }
    },
    async ({
      config_path,
      scenario_id,
      runs_per_scenario,
      servers,
      server_sets,
      scenario_server_overrides
    }) => {
      return withToolHandling(async () => {
        const bundleRoot = resolveBundleRoot();
        const loaded = loadConfig(resolve(config_path), {
          bundleRoot
        });
        const libraries = readLibraryAgentsAndServers(bundleRoot);
        const mergedConfig = mergeLibraryServersAndAgents(loaded.config, libraries);
        const selected = selectScenarios(mergedConfig, scenario_id);
        const selectionInput = normalizeRuntimeServerSelection({
          server_sets,
          servers
        });
        const variants = planServerVariants(selected, selectionInput.serverVariants, {
          serverOverrideAll: selectionInput.serverOverrideAll,
          scenarioServerOverrides: scenario_server_overrides
        });
        const runtimeOverridden = applyRuntimeServerOverrides(selected, {
          serverOverrideAll: selectionInput.serverOverrideAll,
          scenarioServerOverrides: scenario_server_overrides
        });
        const effectiveConfigHash = hashConfig(runtimeOverridden);
        const workspaceSettings = loadWorkspaceSettingsOverrides(bundleRoot);
        const selection = resolveLoadedRunAgents({
          loaded,
          config: runtimeOverridden,
          defaultEvaluationAgentName: workspaceSettings.default_evaluation_agent_name
        });
        const executable = expandConfigForAgents(runtimeOverridden, selection.agentNames);
        const runOptions = {
          configPath: resolve(config_path),
          runsPerScenario: runs_per_scenario ?? 1,
          scenarioId: scenario_id,
          configHash: effectiveConfigHash,
          cliVersion: `mcplab-mcp-server/${SERVER_VERSION}`,
          runsDir: resolveRunsDir(),
          cwd: process.cwd(),
          ...resolveWorkspaceEvaluation({
            agents: libraries.agents,
            scenarios: executable.scenarios,
            settings: toWorkspaceEvaluationSettings(workspaceSettings)
          })
        };
        const { runDir, results } = variants.length
          ? await runServerVariants(selected, selection.agentNames, variants, runOptions)
          : await runAll(executable, runOptions);

        const reportHtml = renderReport(results);
        const allRuns = results.scenarios.flatMap((scenario) => scenario.runs);
        const passedRuns = allRuns.filter((run) => run.pass === true).length;
        const failedRuns = Math.max(
          allRuns.filter((run) => run.pass === false).length,
          results.summary.outcomes?.failed ?? 0
        );
        const skippedRuns = Math.max(0, allRuns.length - passedRuns - failedRuns);
        const durationMs = allRuns.reduce((sum, run) => {
          const directRaw = (run as { duration_ms?: unknown }).duration_ms;
          const direct = typeof directRaw === 'number' ? directRaw : null;
          if (direct !== null) return sum + Math.max(0, direct);
          const fromToolDurations = Array.isArray(run.tool_durations_ms)
            ? run.tool_durations_ms.reduce(
                (runSum, value) =>
                  runSum + (typeof value === 'number' && Number.isFinite(value) ? value : 0),
                0
              )
            : 0;
          return sum + Math.max(0, fromToolDurations);
        }, 0);
        return ok(`MCPLab run completed: ${runDir}`, {
          run_dir: runDir,
          total_scenarios: results.summary.total_scenarios,
          total_runs: results.summary.total_runs,
          passed_runs: passedRuns,
          failed_runs: failedRuns,
          skipped_runs: skippedRuns,
          duration_ms: durationMs,
          summary: results.summary,
          metadata: results.metadata,
          scenarios: results.scenarios.map((scenario) => ({
            scenario_id: scenario.scenario_id,
            agent: scenario.agent,
            server_variant: scenario.server_variant,
            servers: scenario.servers,
            pass_rate: scenario.pass_rate,
            tool_usage_frequency: scenario.tool_usage_frequency
          })),
          effective_server_overrides: variants.length
            ? {}
            : Object.fromEntries(
                runtimeOverridden.scenarios.map((scenario) => [scenario.id, [...scenario.servers]])
              ),
          ...(variants.length
            ? {
                effective_server_variants: Object.fromEntries(
                  variants.map((variant) => [variant.id, variant.scenarioServerOverrides ?? {}])
                )
              }
            : {}),
          report_html_preview: truncate(reportHtml, 4000)
        });
      });
    }
  );

  registerTool(
    'mcplab_list_runs',
    {
      description: 'List MCPLab evaluation runs with optional inclusive ISO time bounds.',
      inputSchema: {
        since: z.string().datetime().optional(),
        until: z.string().datetime().optional(),
        limit: z.number().int().positive().max(200).optional()
      },
      outputSchema: {
        since: z.string().optional(),
        until: z.string().optional(),
        total_matching: z.number(),
        runs: z.array(
          z.object({
            run_id: z.string(),
            timestamp: z.string().optional(),
            config_hash: z.string().optional(),
            summary: z.any().optional()
          })
        )
      }
    },
    async ({ since, until, limit }) =>
      withToolHandling(() => {
        const sinceMs = since ? new Date(since).getTime() : undefined;
        const untilMs = until ? new Date(until).getTime() : undefined;
        if (sinceMs !== undefined && untilMs !== undefined && sinceMs > untilMs)
          throw new Error('since must be earlier than or equal to until');
        const matching = listRunsWithFallback(resolveRunsDir(), undefined, true).filter((entry) => {
          const timestamp = String(
            entry.metadata && typeof entry.metadata === 'object'
              ? ((entry.metadata as any).timestamp ?? '')
              : ''
          );
          const time = new Date(timestamp).getTime();
          if (sinceMs === undefined && untilMs === undefined) return true;
          return (
            !Number.isNaN(time) &&
            (sinceMs === undefined || time >= sinceMs) &&
            (untilMs === undefined || time <= untilMs)
          );
        });
        const runs = matching.slice(0, limit ?? 50).map((entry) => ({
          run_id: String(entry.run_id),
          timestamp:
            typeof (entry.metadata as any)?.timestamp === 'string'
              ? (entry.metadata as any).timestamp
              : undefined,
          config_hash:
            typeof (entry.metadata as any)?.config_hash === 'string'
              ? (entry.metadata as any).config_hash
              : undefined,
          summary: entry.summary
        }));
        return ok(`Found ${matching.length} run(s)`, {
          since,
          until,
          total_matching: matching.length,
          runs
        });
      })
  );

  registerTool(
    'mcplab_queue_run',
    {
      description:
        'Add a MCPLab evaluation to the local APP queue for the APP worker to execute later; this tool does not execute the evaluation or return results. Use mcplab_run_eval when results are needed immediately. Returns the queued job id, position, and APP /run URL.',
      inputSchema: {
        config_path: z
          .string()
          .describe(
            'Path to the eval YAML. Relative paths resolve under the APP evals directory; absolute paths must remain inside that directory. Invalid, missing, or disallowed paths return an error—the tool never silently coerces them.'
          ),
        scenario_id: z.string().optional().describe('Optional single scenario id to run.'),
        scenario_ids: z
          .array(z.string())
          .min(1)
          .optional()
          .describe('Optional scenario ids to run.'),
        agents: z.array(z.string()).min(1).optional().describe('Optional agent ids to use.'),
        runs_per_scenario: z
          .number()
          .int()
          .positive()
          .optional()
          .describe('Runs per scenario (default 1).'),
        run_note: z
          .string()
          .max(500)
          .optional()
          .describe('Optional note attached to the queued run.'),
        ...RuntimeServerSelectionSchema,
        scenario_server_overrides: z
          .record(z.string(), z.array(z.string()))
          .optional()
          .describe('Map scenario ids to replacement MCP server ids for this queued run.')
      },
      outputSchema: z.object({
        jobId: z.string().describe('APP queue job identifier.'),
        queued: z.boolean().optional().describe('Whether the APP accepted the job into its queue.'),
        position: z
          .number()
          .int()
          .nonnegative()
          .optional()
          .describe('Current position in the APP queue.'),
        queue_url: z.string().url().describe('URL of the APP run queue page.')
      })
    },
    async (input) =>
      withToolHandling(async () => {
        const appBaseUrl = process.env.MCPLAB_APP_URL ?? 'http://127.0.0.1:8787';
        const response = await fetch(new URL('/api/runs', appBaseUrl), {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({
            configPath: input.config_path,
            runsPerScenario: input.runs_per_scenario ?? 1,
            ...(input.scenario_id ? { scenarioId: input.scenario_id } : {}),
            ...(input.scenario_ids ? { scenarioIds: input.scenario_ids } : {}),
            ...(input.agents ? { agents: input.agents } : {}),
            ...(input.run_note ? { runNote: input.run_note } : {}),
            ...(input.server_sets !== undefined ? { server_sets: input.server_sets } : {}),
            ...(input.servers !== undefined ? { servers: input.servers } : {}),
            ...(input.scenario_server_overrides
              ? { scenarioServerOverrides: input.scenario_server_overrides }
              : {})
          })
        });
        const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
        if (!response.ok) {
          throw new Error(
            typeof payload.error === 'string'
              ? payload.error
              : `APP queue request failed with HTTP ${response.status}`
          );
        }
        if (typeof payload.jobId !== 'string')
          throw new Error('APP queue response did not include a jobId');
        return ok(`Queued MCPLab run ${payload.jobId}`, {
          ...payload,
          queue_url: new URL('/run', appBaseUrl).toString()
        });
      }, 'mcplab_queue_run')
  );

  registerTool(
    'mcplab_aggregate_runs',
    {
      description:
        'Aggregate metrics across historical MCPLab runs with compact summary-first output.',
      outputSchema: z.object({
        runs: z.array(
          z.object({
            run_id: z.string(),
            timestamp: z.string(),
            config_hash: z.string()
          })
        ),
        group_by: z.enum(['run', 'scenario', 'agent']),
        filters: z
          .object({
            scenario_ids: z.array(z.string()).optional(),
            agents: z.array(z.string()).optional()
          })
          .optional(),
        summary: MetricSummarySchema.extend({
          selected_run_count: z.number().int().nonnegative()
        }),
        top_worst: z.array(AggregateRowSchema),
        top_best: z.array(AggregateRowSchema),
        details: z.array(AggregateRowSchema).optional()
      }),
      inputSchema: {
        run_ids: z
          .array(z.string())
          .optional()
          .describe(
            "Explicit run ids. If present, takes precedence over latest_n. Supports 'LATEST'."
          ),
        latest_n: z
          .number()
          .int()
          .positive()
          .max(200)
          .optional()
          .describe(
            'Number of latest runs to aggregate when run_ids are not provided (default 20).'
          ),
        scenario_ids: z.array(z.string()).optional().describe('Optional scenario id filter.'),
        agents: z.array(z.string()).optional().describe('Optional agent filter.'),
        group_by: z
          .enum(['run', 'scenario', 'agent'])
          .optional()
          .describe('Grouping for row-level ranking (default run).'),
        top_n: z
          .number()
          .int()
          .positive()
          .max(50)
          .optional()
          .describe('Max rows for worst/best ranking output (default 10).'),
        include_details: z
          .boolean()
          .optional()
          .describe('Include full grouped rows. Defaults to false (summary-first).')
      }
    },
    async ({ run_ids, latest_n, scenario_ids, agents, group_by, top_n, include_details }) => {
      return withToolHandling(async () => {
        const loaded = loadRunsForAnalysis({
          runIds: run_ids,
          latestN: latest_n ?? 20
        });
        const report = buildAggregateRunsReport({
          runs: loaded,
          scenarioIds: scenario_ids,
          agents,
          groupBy: group_by ?? 'run',
          topN: top_n ?? 10,
          includeDetails: include_details ?? false
        });
        return ok(`Aggregated ${loaded.length} run(s)`, report);
      });
    }
  );

  registerTool(
    'mcplab_compare_runs',
    {
      description:
        'Compare two MCPLab runs and surface compact deltas with regressions/improvements first.',
      outputSchema: z.object({
        left_run: z.object({
          run_id: z.string(),
          timestamp: z.string(),
          config_hash: z.string()
        }),
        right_run: z.object({
          run_id: z.string(),
          timestamp: z.string(),
          config_hash: z.string()
        }),
        filters: z
          .object({
            scenario_ids: z.array(z.string()).optional(),
            agents: z.array(z.string()).optional()
          })
          .optional(),
        summary: z.object({
          left: MetricSummarySchema,
          right: MetricSummarySchema,
          deltas: z.object({
            pass_rate: z.number().nullable(),
            failed_runs: z.number(),
            avg_tool_calls_per_run: z.number(),
            avg_tool_latency_ms: z.number().nullable()
          }),
          classification_counts: z.object({
            regressed: z.number().int().nonnegative(),
            improved: z.number().int().nonnegative(),
            unchanged: z.number().int().nonnegative(),
            new: z.number().int().nonnegative(),
            missing: z.number().int().nonnegative(),
            not_evaluated: z.number().int().nonnegative()
          })
        }),
        regressions: z.array(CompareRowSchema),
        improvements: z.array(CompareRowSchema),
        new_items: z.array(CompareRowSchema),
        missing_items: z.array(CompareRowSchema),
        details: z.array(CompareRowSchema).optional()
      }),
      inputSchema: {
        left_run_id: z.string().describe("Left run id or 'LATEST'."),
        right_run_id: z.string().describe("Right run id or 'LATEST'."),
        scenario_ids: z.array(z.string()).optional().describe('Optional scenario id filter.'),
        agents: z.array(z.string()).optional().describe('Optional agent filter.'),
        top_n: z
          .number()
          .int()
          .positive()
          .max(100)
          .optional()
          .describe('Max rows for regressions/improvements (default 20).'),
        include_details: z
          .boolean()
          .optional()
          .describe('Include full classification rows. Defaults to false (summary-first).')
      }
    },
    async ({ left_run_id, right_run_id, scenario_ids, agents, top_n, include_details }) => {
      return withToolHandling(async () => {
        const base = resolveRunsDir();
        const left = loadSingleRunForAnalysis(base, left_run_id);
        const right = loadSingleRunForAnalysis(base, right_run_id);
        const report = buildCompareRunsReport({
          left,
          right,
          scenarioIds: scenario_ids,
          agents,
          topN: top_n ?? 20,
          includeDetails: include_details ?? false
        });
        return ok(`Compared run ${left.run_id} against ${right.run_id}`, report);
      });
    }
  );

  registerTool(
    'mcplab_search_tool_analysis_results',
    {
      description:
        'Search saved MCP TOOL-ANALYSIS records under mcplab/results/tool-analysis. Use this for aggregate tool usage, latency, and tool-analysis summaries; do not use it for final answers, raw execution traces, or Markdown report files.',
      outputSchema: {
        tool_analysis_results_dir: z.string(),
        total: z.number().int().nonnegative(),
        items: z.array(ToolAnalysisListItemSchema)
      },
      inputSchema: {
        query: z
          .string()
          .optional()
          .describe(
            'Optional case-insensitive search query across report id/path/summary metadata.'
          ),
        limit: z
          .number()
          .int()
          .positive()
          .max(100)
          .default(20)
          .describe('Max reports to return. Defaults to 20.')
      }
    },
    async ({ query, limit }) => {
      return withToolHandling(async () => {
        const baseDir = resolveToolAnalysisResultsDir();
        const reports = listToolAnalysisReportsFromDiskWithFallback(baseDir, undefined);
        const searchQuery = String(query ?? '')
          .trim()
          .toLowerCase();
        const filtered = searchQuery
          ? reports.filter((report) => searchableText(report).includes(searchQuery))
          : reports;
        const capped = filtered.slice(0, limit);
        return ok(`Found ${filtered.length} tool analysis report(s) in ${baseDir}`, {
          tool_analysis_results_dir: baseDir,
          query: searchQuery || undefined,
          total: filtered.length,
          items: capped
        });
      });
    }
  );

  registerTool(
    'mcplab_read_tool_analysis_result',
    {
      description:
        'Read a saved MCP tool analysis report record (report.json) by report id and return parsed metadata plus optional raw JSON preview.',
      outputSchema: z.object({
        path: z.string(),
        report_id: z.string(),
        truncated: z.boolean(),
        raw_json_preview: z.string(),
        summary: ToolAnalysisSummarySchema,
        record: GenericObjectSchema.optional()
      }),
      inputSchema: {
        report_id: z.string().describe("Report id directory name (or 'LATEST')."),
        max_chars: z
          .number()
          .int()
          .positive()
          .optional()
          .describe('Optional truncation for raw JSON preview (default 20000).'),
        include_record: z
          .boolean()
          .optional()
          .describe('Include the full parsed record in structured content. Defaults to true.')
      }
    },
    async ({ report_id, max_chars, include_record }) => {
      return withToolHandling(async () => {
        const baseDir = resolveToolAnalysisResultsDir();
        const resolvedReportId =
          report_id === 'LATEST'
            ? latestToolAnalysisReportIdWithFallback(baseDir)
            : report_id.trim();
        if (!resolvedReportId) {
          throw new Error(`No tool analysis reports found in ${baseDir}`);
        }
        const filePath = toolAnalysisReportFilePathWithFallback(baseDir, resolvedReportId);
        if (!existsSync(filePath)) {
          throw new Error(`Tool analysis report not found: ${filePath}`);
        }
        const raw = readFileSync(filePath, 'utf8');
        const parsed = parseToolAnalysisRecord(raw);
        const content = truncate(raw, max_chars ?? 20_000);
        const summary = summarizeToolAnalysisRecord(parsed);
        const structured = removeUndefined({
          path: filePath,
          report_id: resolvedReportId,
          truncated: content.length < raw.length,
          raw_json_preview: content,
          summary,
          record: include_record === false ? undefined : parsed
        });
        return ok(`Read tool analysis report ${resolvedReportId}`, structured);
      });
    }
  );

  registerTool(
    'mcplab_delete_tool_analysis_result',
    {
      description:
        'Delete a saved MCP tool analysis report directory by report id (from mcplab/results/tool-analysis by default).',
      outputSchema: {
        status: z.enum(['deleted', 'not_found', 'dry_run']),
        report_id: z.string(),
        path: z.string(),
        tool_analysis_results_dir: z.string(),
        existed: z.boolean(),
        deleted: z.boolean(),
        would_delete: z.boolean()
      },
      inputSchema: {
        report_id: z.string().describe('Report id directory name to delete.'),
        dry_run: z
          .boolean()
          .default(false)
          .describe(
            'If true, return what would be deleted without deleting anything. Defaults to false.'
          ),
        confirm: z
          .boolean()
          .default(false)
          .describe(
            'Must be true to execute deletion when dry_run is false. If confirm is false, deletion is rejected with an error.'
          )
      }
    },
    async ({ report_id, dry_run, confirm }) => {
      return withToolHandling(async () => {
        const baseDir = resolveToolAnalysisResultsDir();
        const dirPath = toolAnalysisReportDirPathWithFallback(baseDir, report_id.trim());
        const existed = existsSync(dirPath);
        const isDryRun = Boolean(dry_run);
        if (isDryRun) {
          return ok(`Dry run for delete tool analysis report ${report_id}`, {
            status: 'dry_run',
            report_id: report_id.trim(),
            path: dirPath,
            tool_analysis_results_dir: baseDir,
            existed,
            deleted: false,
            would_delete: existed
          });
        }
        if (confirm !== true) {
          throw new Error('confirm=true is required to delete a tool analysis report');
        }
        if (!existed) {
          return ok(`Tool analysis report not found: ${report_id}`, {
            status: 'not_found',
            report_id: report_id.trim(),
            path: dirPath,
            tool_analysis_results_dir: baseDir,
            existed: false,
            deleted: false,
            would_delete: false
          });
        }
        rmSync(dirPath, { recursive: true, force: false });
        return ok(`Deleted tool analysis report ${report_id}`, {
          status: 'deleted',
          report_id: report_id.trim(),
          path: dirPath,
          tool_analysis_results_dir: baseDir,
          existed: true,
          deleted: true,
          would_delete: true
        });
      });
    }
  );

  registerTool(
    'mcplab_trace_list_events',
    {
      description:
        'List structured trace timeline items for a MCPLab run (flattened from scenario_run trace records) with optional type/scenario/agent filtering.',
      outputSchema: {
        run_id: z.string(),
        legacy_trace_detected: z.boolean().optional(),
        total_matching: z.number().int().nonnegative(),
        items: z.array(FlattenedTraceItemSchema)
      },
      inputSchema: {
        run_id: z.string().describe("Run id directory name or 'LATEST'."),
        event_types: z
          .array(z.string())
          .optional()
          .describe('Optional timeline item type filters (e.g. text, tool_use, tool_result).'),
        scenario_id: z.string().optional().describe('Optional scenario id filter.'),
        agent: z.string().optional().describe('Optional agent filter.'),
        limit: z
          .number()
          .int()
          .positive()
          .max(1000)
          .optional()
          .describe('Max items to return (default 200).')
      }
    },
    async ({ run_id, event_types, scenario_id, agent, limit }) => {
      return withToolHandling(async () => {
        const { runId, records, legacyDetected } = readScenarioRunTraceRecordsForRun(run_id);
        const typeSet: Set<string> | null = event_types?.length
          ? new Set<string>(event_types)
          : null;
        const flattened = flattenScenarioRunTraceRecords(records);
        const filtered = flattened.filter((item) => {
          const itemType = typeof item.type === 'string' ? item.type : '';
          const itemScenario = typeof item.scenario_id === 'string' ? item.scenario_id : undefined;
          const itemAgent = typeof item.agent === 'string' ? item.agent : undefined;
          if (typeSet && !typeSet.has(itemType)) return false;
          if (scenario_id && itemScenario !== scenario_id) return false;
          if (agent && itemAgent !== agent) return false;
          return true;
        });
        const max = limit ?? 200;
        const items = filtered.slice(0, max);
        return ok(`Listed ${items.length}/${filtered.length} trace item(s) for run ${runId}`, {
          run_id: runId,
          legacy_trace_detected: legacyDetected || undefined,
          total_matching: filtered.length,
          items
        });
      });
    }
  );

  registerTool(
    'mcplab_trace_get_final_answers',
    {
      description:
        'Extract final assistant answers from a run trace (scenario_run documents) for easy agent output comparison.',
      outputSchema: {
        run_id: z.string(),
        legacy_trace_detected: z.boolean().optional(),
        items: z.array(
          z.object({
            index: z.number().int().nonnegative(),
            scenario_id: z.string(),
            agent: z.string(),
            ts: z.string().optional(),
            truncated: z.boolean(),
            text: z.string()
          })
        )
      },
      inputSchema: {
        run_id: z.string().describe("Run id directory name or 'LATEST'."),
        scenario_id: z.string().optional().describe('Optional scenario id filter.'),
        agent: z.string().optional().describe('Optional agent filter.'),
        max_chars_per_answer: z
          .number()
          .int()
          .positive()
          .max(20000)
          .optional()
          .describe('Optional truncation per final answer text (default 8000).')
      }
    },
    async ({ run_id, scenario_id, agent, max_chars_per_answer }) => {
      return withToolHandling(async () => {
        const { runId, records, legacyDetected } = readScenarioRunTraceRecordsForRun(run_id);
        const maxChars = max_chars_per_answer ?? 8000;
        const items = records
          .filter(
            (record) =>
              (!scenario_id || record.scenario_id === scenario_id) &&
              (!agent || record.agent === agent)
          )
          .map((record, index) => {
            const full = extractFinalAssistantText(record);
            if (!full) return null;
            const text = truncate(full, maxChars);
            return removeUndefined({
              index,
              scenario_id: record.scenario_id,
              agent: record.agent,
              ts: record.ts_end,
              truncated: text.length < full.length,
              text
            });
          })
          .filter(Boolean);
        return ok(`Extracted ${items.length} final answer(s) from run ${runId}`, {
          run_id: runId,
          legacy_trace_detected: legacyDetected || undefined,
          items
        });
      });
    }
  );

  registerTool(
    'mcplab_trace_get_conversation',
    {
      description:
        'Return one structured conversation timeline (messages and tool blocks) for a specific scenario and agent in a run. If you do not know the scenario_id and agent, call mcplab_trace_list_conversations first.',
      outputSchema: {
        run_id: z.string(),
        scenario_id: z.string(),
        agent: z.string(),
        legacy_trace_detected: z.boolean().optional(),
        timeline: z.array(ConversationTimelineItemSchema)
      },
      inputSchema: {
        run_id: z.string().describe("Run id directory name or 'LATEST'."),
        scenario_id: z.string().describe('Scenario id to filter.'),
        agent: z.string().describe('Agent name to filter.'),
        max_items: z
          .number()
          .int()
          .positive()
          .max(1000)
          .optional()
          .describe('Max timeline items (default 300).'),
        max_text_chars: z
          .number()
          .int()
          .positive()
          .max(20000)
          .optional()
          .describe('Max chars for text fields (default 4000).')
      }
    },
    async ({ run_id, scenario_id, agent, max_items, max_text_chars }) => {
      return withToolHandling(async () => {
        const { runId, records, legacyDetected } = readScenarioRunTraceRecordsForRun(run_id);
        const textMax = max_text_chars ?? 4000;
        const record = records.find((r) => r.scenario_id === scenario_id && r.agent === agent);
        if (!record) {
          const available = Array.from(
            new Set(records.map((r) => `${r.scenario_id} / ${r.agent}`))
          );
          throw new Error(
            `No conversation found for ${scenario_id} / ${agent}. Available conversations: ${
              available.join(', ') || 'none'
            }`
          );
        }
        const timeline = record
          ? buildConversationTimeline(record, textMax).slice(0, max_items ?? 300)
          : [];

        return ok(
          `Built conversation timeline (${timeline.length} items) for ${scenario_id} / ${agent}`,
          {
            run_id: runId,
            scenario_id,
            agent,
            legacy_trace_detected: legacyDetected || undefined,
            timeline
          }
        );
      });
    }
  );

  registerTool(
    'mcplab_trace_list_conversations',
    {
      description:
        'List the scenario and agent conversation targets available in one run. Use this before mcplab_trace_get_conversation when you need to discover the required scenario_id and agent values.',
      outputSchema: {
        run_id: z.string(),
        legacy_trace_detected: z.boolean().optional(),
        conversations: z.array(
          z.object({
            scenario_id: z.string(),
            agent: z.string(),
            timeline_item_count: z.number().int().nonnegative()
          })
        )
      },
      inputSchema: {
        run_id: z.string().describe("Run id directory name or 'LATEST'.")
      }
    },
    async ({ run_id }) =>
      withToolHandling(() => {
        const { runId, records, legacyDetected } = readScenarioRunTraceRecordsForRun(run_id);
        const conversations = records.map((record) => ({
          scenario_id: record.scenario_id,
          agent: record.agent,
          timeline_item_count: buildConversationTimeline(record, 4000).length
        }));
        return ok(`Found ${conversations.length} conversation(s) in run ${runId}`, {
          run_id: runId,
          legacy_trace_detected: legacyDetected || undefined,
          conversations
        });
      })
  );

  registerTool(
    'mcplab_trace_search',
    {
      description:
        'Search RAW SCENARIO-RUN TRACE events and message/block content for a text query. Use this for execution-level evidence such as tool calls, arguments, ordering, or intermediate messages; use mcplab_results_search for indexed result/answer content instead.',
      outputSchema: {
        run_id: z.string(),
        query: z.string().trim().min(1),
        legacy_trace_detected: z.boolean().optional(),
        matches: z.array(FlattenedTraceItemSchema)
      },
      inputSchema: {
        run_id: z.string().describe("Run id directory name or 'LATEST'."),
        query: z.string().describe('Case-insensitive text query.'),
        event_types: z
          .array(z.enum(['message', 'text', 'tool_use', 'tool_result']))
          .optional()
          .describe('Optional item type filters.'),
        limit: z
          .number()
          .int()
          .positive()
          .max(200)
          .optional()
          .describe('Max matches to return (default 50).')
      }
    },
    async ({ run_id, query, event_types, limit }) => {
      return withToolHandling(async () => {
        const q = query.trim().toLowerCase();
        if (!q) throw new Error('query is required');
        const { runId, records, legacyDetected } = readScenarioRunTraceRecordsForRun(run_id);
        const typeSet: Set<string> | null = event_types?.length
          ? new Set<string>(event_types)
          : null;
        const matches: Array<Record<string, unknown>> = [];
        for (const item of flattenScenarioRunTraceRecords(records)) {
          const itemType = typeof item.type === 'string' ? item.type : '';
          if (typeSet && !typeSet.has(itemType)) continue;
          const hay = JSON.stringify(item).toLowerCase();
          if (!hay.includes(q)) continue;
          matches.push(item);
          if (matches.length >= (limit ?? 50)) break;
        }
        return ok(`Found ${matches.length} trace match(es) for "${query}" in run ${runId}`, {
          run_id: runId,
          query,
          legacy_trace_detected: legacyDetected || undefined,
          matches
        });
      });
    }
  );

  registerTool(
    'mcplab_trace_stats',
    {
      description:
        'Compute trace statistics for a run (message/block counts, tool usage, durations, and final-answer counts).',
      outputSchema: {
        run_id: z.string(),
        legacy_trace_detected: z.boolean().optional(),
        total_scenario_records: z.number().int().nonnegative(),
        message_role_counts: z.record(z.string(), z.number()),
        block_type_counts: z.record(z.string(), z.number()),
        scenario_agent_pairs: z.number().int().nonnegative(),
        tool_call_count: z.number().int().nonnegative(),
        tool_result_count: z.number().int().nonnegative(),
        final_answer_count: z.number().int().nonnegative(),
        avg_tool_result_duration_ms: z.number().nullable(),
        tool_usage: z.array(
          z.object({
            tool: z.string(),
            count: z.number().int().nonnegative()
          })
        )
      },
      inputSchema: {
        run_id: z.string().describe("Run id directory name or 'LATEST'.")
      }
    },
    async ({ run_id }) => {
      return withToolHandling(async () => {
        const { runId, records, legacyDetected } = readScenarioRunTraceRecordsForRun(run_id);
        const messageRoleCounts: Record<string, number> = {};
        const blockTypeCounts: Record<string, number> = {};
        const toolUsage: Record<string, number> = {};
        const scenarioAgentKeys = new Set<string>();
        let toolCallCount = 0;
        let toolResultCount = 0;
        let finalAnswerCount = 0;
        let totalToolDurationMs = 0;
        for (const record of records) {
          scenarioAgentKeys.add(`${record.scenario_id}::${record.agent}`);
          finalAnswerCount += extractFinalAssistantText(record) ? 1 : 0;
          for (const message of record.messages) {
            messageRoleCounts[message.role] = (messageRoleCounts[message.role] ?? 0) + 1;
            for (const block of message.content) {
              blockTypeCounts[block.type] = (blockTypeCounts[block.type] ?? 0) + 1;
              if (block.type === 'tool_use') {
                toolCallCount += 1;
                const key = `${block.server}::${block.name}`;
                toolUsage[key] = (toolUsage[key] ?? 0) + 1;
              } else if (block.type === 'tool_result') {
                toolResultCount += 1;
                totalToolDurationMs += block.duration_ms ?? 0;
              }
            }
          }
        }
        return ok(`Computed trace stats for run ${runId}`, {
          run_id: runId,
          legacy_trace_detected: legacyDetected || undefined,
          total_scenario_records: records.length,
          message_role_counts: messageRoleCounts,
          block_type_counts: blockTypeCounts,
          scenario_agent_pairs: scenarioAgentKeys.size,
          tool_call_count: toolCallCount,
          tool_result_count: toolResultCount,
          final_answer_count: finalAnswerCount,
          avg_tool_result_duration_ms:
            toolResultCount > 0 ? Number((totalToolDurationMs / toolResultCount).toFixed(2)) : null,
          tool_usage: Object.entries(toolUsage)
            .sort((a, b) => b[1] - a[1])
            .map(([tool, count]) => ({ tool, count }))
        });
      });
    }
  );

  registerTool(
    'mcplab_read_run_artifact',
    {
      description:
        'Read MCPLab run artifacts such as results.json, summary.md, trace.jsonl, resolved-config.yaml, or report.html.',
      outputSchema: {
        path: z.string(),
        run_id: z.string(),
        artifact: z.enum([
          'results.json',
          'summary.md',
          'trace.jsonl',
          'resolved-config.yaml',
          'report.html'
        ]),
        line_range: z.string().optional(),
        truncated: z.boolean(),
        content: z.string(),
        summary: ResultsSummarySchema.optional(),
        metadata: ResultsMetadataSchema.optional(),
        scenarios: z
          .array(
            z.object({
              scenario_id: z.string(),
              agent: z.string(),
              pass_rate: z.number().nullable()
            })
          )
          .optional()
      },
      inputSchema: {
        run_id: z.string().describe('Run id directory name or LATEST.'),
        artifact: z
          .enum([
            'results.json',
            'summary.md',
            'trace.jsonl',
            'resolved-config.yaml',
            'report.html'
          ])
          .describe('Artifact filename to read.'),
        max_chars: z
          .number()
          .int()
          .positive()
          .optional()
          .describe('Optional content truncation limit.'),
        line_start: z
          .number()
          .int()
          .positive()
          .optional()
          .describe(
            '1-indexed line to start reading from (inclusive). Use with line_end to read a specific range.'
          ),
        line_end: z
          .number()
          .int()
          .positive()
          .optional()
          .describe('1-indexed line to stop reading at (inclusive).')
      }
    },
    async ({ run_id, artifact, max_chars, line_start, line_end }) => {
      return withToolHandling(async () => {
        const base = resolveRunsDir();
        const readBase = resolveExistingRunReadDir(base, run_id === 'LATEST' ? undefined : run_id);
        const resolvedRunId = run_id === 'LATEST' ? latestRunId(readBase) : run_id;
        if (!resolvedRunId) {
          throw new Error(`No runs found in ${base}`);
        }
        const fullPath = resolveRunArtifactPath(readBase, resolvedRunId, artifact);
        if (!existsSync(fullPath)) {
          throw new Error(`Artifact not found: ${fullPath}`);
        }
        const raw = readFileSync(fullPath, 'utf8');
        let sliced = raw;
        let lineRangeNote: string | undefined;
        if (line_start !== undefined || line_end !== undefined) {
          const allLines = raw.split('\n');
          const from = Math.max(0, (line_start ?? 1) - 1);
          const to = line_end !== undefined ? Math.min(allLines.length, line_end) : allLines.length;
          sliced = allLines.slice(from, to).join('\n');
          lineRangeNote = `lines ${from + 1}–${to} of ${allLines.length}`;
        }
        const content = truncate(sliced, max_chars ?? 20_000);
        const structured: Record<string, unknown> = {
          path: fullPath,
          run_id: resolvedRunId,
          artifact,
          ...(lineRangeNote ? { line_range: lineRangeNote } : {}),
          truncated: content.length < sliced.length,
          content
        };
        if (artifact === 'results.json') {
          try {
            const parsed = JSON.parse(raw) as ResultsJson;
            structured.summary = parsed.summary;
            structured.metadata = parsed.metadata;
            structured.scenarios = parsed.scenarios.map((scenario) => ({
              scenario_id: scenario.scenario_id,
              agent: scenario.agent,
              pass_rate: scenario.pass_rate
            }));
          } catch {
            // Keep raw text if JSON parsing fails.
          }
        }
        return ok(`Read ${artifact} from run ${resolvedRunId}`, structured);
      });
    }
  );

  registerTool(
    'mcplab_results_index',
    {
      description:
        'Build or refresh local MCPLab results search index under mcplab/results/.index for LLM-first querying.',
      outputSchema: {
        runs_dir: z.string(),
        rebuilt: z.boolean(),
        doc_count: z.number().int().nonnegative(),
        index_path: z.string(),
        manifest_path: z.string()
      },
      inputSchema: {
        rebuild: z.boolean().optional().describe('Force full index rebuild.')
      }
    },
    async ({ rebuild }) => {
      return withToolHandling(async () => {
        const runsDir = resolveRunsDir();
        const wasStale = indexNeedsRefresh(runsDir);
        const docs = loadOrBuildSearchIndex(runsDir, Boolean(rebuild));
        const paths = getResultsIndexPaths(runsDir);
        return ok(`Results index ready (${docs.length} docs).`, {
          runs_dir: runsDir,
          rebuilt: Boolean(rebuild) || wasStale,
          doc_count: docs.length,
          index_path: paths.indexPath,
          manifest_path: paths.manifestPath
        });
      });
    }
  );

  registerTool(
    'mcplab_results_search',
    {
      description:
        'Search INDEXED MCPLab evaluation RESULTS and final-answer content in compact LLM-first format. Use this for finding passed/failed scenarios, answer text, and result metadata; use mcplab_trace_search for raw execution events, mcplab_search_tool_analysis_results for aggregate tool-analysis records, and mcplab_search_markdown_reports for report files.',
      outputSchema: {
        query: z.string(),
        runs_dir: z.string(),
        total_hits: z.number().int().nonnegative(),
        hits: z.array(
          z.object({
            run_id: z.string(),
            scenario_id: z.string().optional(),
            agent: z.string().optional(),
            status: z.enum(['passed', 'failed']).optional(),
            source: ResultsQuerySourceSchema,
            file: z.string(),
            line_start: z.number().int().positive().optional(),
            line_end: z.number().int().positive().optional(),
            snippet: z.string(),
            score: z.number(),
            context_command: z.string().optional()
          })
        )
      },
      inputSchema: {
        query: z.string().trim().min(1).describe('Search query.'),
        status: ResultsQueryStatusSchema.optional().describe('Filter by status (default all).'),
        source: z
          .array(ResultsQuerySourceSchema)
          .optional()
          .describe('Sources to search (default results,trace,summary).'),
        scenario: z.string().optional().describe('Filter by scenario id.'),
        agent: z.string().optional().describe('Filter by agent id.'),
        limit: z.number().int().positive().max(100).optional().describe('Max hits (default 10).')
      }
    },
    async ({ query, status, source, scenario, agent, limit }) => {
      return withToolHandling(async () => {
        const runsDir = resolveRunsDir();
        const docs = loadOrBuildSearchIndex(runsDir, false);
        const hits = searchDocs(docs, {
          query,
          status: status ?? 'all',
          source: source && source.length > 0 ? source : ['results', 'trace', 'summary'],
          scenario,
          agent,
          limit: limit ?? 10
        });
        return ok(`Found ${hits.length} result hit(s).`, {
          query,
          runs_dir: runsDir,
          total_hits: hits.length,
          hits
        });
      });
    }
  );

  registerTool(
    'mcplab_results_context',
    {
      description:
        'Fetch bounded evidence for one run/scenario after a search hit. Use this to inspect a focused result, summary, or trace excerpt; it is not a broad search tool. For broad final-answer/result searches use mcplab_results_search, and for raw trace discovery use mcplab_trace_search.',
      outputSchema: {
        run_id: z.string(),
        scenario_id: z.string(),
        source: z.enum(['results', 'trace', 'summary', 'mixed']),
        line_start: z.number().int().positive().optional(),
        line_end: z.number().int().positive().optional(),
        excerpt: z.string()
      },
      inputSchema: {
        run_id: z.string().describe("Run id directory name or 'LATEST'."),
        scenario_id: z.string().describe('Scenario id to focus.'),
        source: ResultsQuerySourceSchema.optional().describe('Context source; default mixed.'),
        around: z.number().int().positive().optional().describe('Trace line center.'),
        before: z
          .number()
          .int()
          .min(0)
          .max(200)
          .optional()
          .describe('Lines before around for trace (default 20).'),
        after: z
          .number()
          .int()
          .min(0)
          .max(200)
          .optional()
          .describe('Lines after around for trace (default 20).')
      }
    },
    async ({ run_id, scenario_id, source, around, before, after }) => {
      return withToolHandling(async () => {
        const base = resolveRunsDir();
        const readBase = resolveExistingRunReadDir(base, run_id === 'LATEST' ? undefined : run_id);
        const resolvedRunId = run_id === 'LATEST' ? latestRunId(readBase) : run_id;
        if (!resolvedRunId) throw new Error(`No runs found in ${base}`);

        const result = getContext({
          runsDir: readBase,
          runId: resolvedRunId,
          scenarioId: scenario_id,
          source,
          around,
          before: before ?? 20,
          after: after ?? 20
        });
        return ok(`Loaded context for run ${resolvedRunId} scenario ${scenario_id}.`, {
          ...result
        });
      });
    }
  );
  registerTool(
    'mcplab_list_skills',
    {
      description: 'List MCPLab skills bundled with this MCP server.',
      inputSchema: {},
      outputSchema: {
        skills: z.array(
          z.object({ name: z.string(), description: z.string(), files: z.array(z.string()) })
        )
      }
    },
    async () =>
      withToolHandling(() => {
        const skills = loadSkills();
        return ok(`Found ${skills.length} MCPLab skill(s)`, {
          skills: skills.map(({ name, description, files }) => ({ name, description, files }))
        });
      })
  );

  registerTool(
    'mcplab_get_skill',
    {
      description: 'Read one file from a bundled MCPLab skill. Defaults to SKILL.md.',
      inputSchema: { name: z.string(), file: z.string().optional() },
      outputSchema: { name: z.string(), file: z.string(), content: z.string() }
    },
    async ({ name, file }) =>
      withToolHandling(() => {
        const targetFile = file ?? 'SKILL.md';
        return ok(`Read ${name}/${targetFile}`, {
          name,
          file: targetFile,
          content: readSkillFile(name, targetFile)
        });
      })
  );
}

export function registerPrompts(server: McpServer): void {
  server.registerPrompt(
    'mcplab-scenario-author',
    {
      description:
        'Guide an LLM to author or refine MCPLab scenarios, prioritizing reusable scenario library files and deterministic eval rules.',
      argsSchema: {
        task: z.string().describe('What the scenario should test.'),
        server_ids: z
          .string()
          .optional()
          .describe('Comma-separated server ids to target if already known.'),
        agent_id: z.string().optional().describe('Optional pinned agent id.')
      }
    },
    async ({ task, server_ids, agent_id }) => {
      const maybeServers = server_ids
        ? `Target servers (if valid): ${server_ids}\n`
        : 'First inspect available servers with mcplab_list_library.\n';
      const maybeAgent = agent_id ? `Pinned agent (optional): ${agent_id}\n` : '';
      return {
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text:
                `Help me author a MCPLab scenario for this testing task:\n\n${task}\n\n` +
                `${maybeServers}${maybeAgent}` +
                `Workflow:\n` +
                `1. Inspect library entries (servers/agents/scenarios) if needed.\n` +
                `2. Draft a scenario with mcplab_generate_scenario_entry.\n` +
                `3. Suggest exact eval rules (required tools / regex assertions / extract rules).\n` +
                `4. Validate the final config with mcplab_validate_config when a config path is available.\n` +
                `5. If execution is requested, run scenarios with mcplab_run_eval (instead of suggesting shell commands).\n` +
                `Prefer reusable scenario files when possible.`
            }
          }
        ]
      };
    }
  );

  server.registerPrompt(
    'mcplab-config-author',
    {
      description:
        'Guide an LLM to build MCPLab config blocks (servers, agents, scenarios) and validate them incrementally.',
      argsSchema: {
        goal: z.string().describe('What should be evaluated and against which MCP server(s).'),
        config_path: z.string().optional().describe('Existing config path to update and validate.')
      }
    },
    async ({ goal, config_path }) => {
      const validationStep = config_path
        ? `Validate updates with mcplab_validate_config using config_path=${config_path}.`
        : `Ask for or choose a config path, then validate with mcplab_validate_config.`;
      return {
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text:
                `Help me build/update a MCPLab evaluation config.\n\nGoal:\n${goal}\n\n` +
                `Use mcplab_generate_server_entry, mcplab_generate_agent_entry, and mcplab_generate_scenario_entry as needed.\n` +
                `Prioritize small deterministic changes and explicit YAML snippets.\n` +
                `${validationStep}`
            }
          }
        ]
      };
    }
  );
}

const DESTRUCTIVE_TOOLS = new Set<string>([
  'mcplab_delete_tool_analysis_result',
  'mcplab_write_markdown_report',
  'mcplab_run_eval',
  'mcplab_queue_run',
  'mcplab_create_test_case',
  'mcplab_update_test_case',
  'mcplab_create_evaluation_config',
  'mcplab_update_evaluation_config'
]);
const MUTATING_TOOLS = new Set<string>([
  'mcplab_write_markdown_report',
  'mcplab_run_eval',
  'mcplab_queue_run',
  'mcplab_create_test_case',
  'mcplab_update_test_case',
  'mcplab_create_evaluation_config',
  'mcplab_update_evaluation_config'
]);
const OPEN_WORLD_TOOLS = new Set<string>(['mcplab_run_eval', 'mcplab_queue_run']);
const PREFERRED_TOOL_TITLES: Record<string, string> = {
  mcplab_write_markdown_report: 'Write Markdown Report to Disk',
  mcplab_search_markdown_reports: 'Search Markdown Reports',
  mcplab_list_library: 'Search Library Entries',
  mcplab_generate_agent_entry: 'Generate MCPLab agents.yaml Entry',
  mcplab_search_tool_analysis_results: 'Search Tool Analysis Results',
  mcplab_trace_search: 'Search Raw Trace Events',
  mcplab_results_search: 'Search Indexed Evaluation Results',
  mcplab_results_context: 'Fetch Focused Result or Trace Context',
  mcplab_queue_run: 'Queue MCPLab Evaluation in APP'
};

function normalizeOptionalNonEmpty(value?: string): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function resolveToolTitle(
  toolName: string,
  explicitTitle?: string,
  annotationTitle?: string
): string {
  return (
    normalizeOptionalNonEmpty(explicitTitle) ??
    normalizeOptionalNonEmpty(annotationTitle) ??
    PREFERRED_TOOL_TITLES[toolName] ??
    humanizeToolName(toolName)
  );
}

function inferToolAnnotations(
  toolName: string,
  resolvedTitle: string,
  override?: ToolAnnotationHints
): ToolAnnotationHints {
  const readOnly = !MUTATING_TOOLS.has(toolName) && !DESTRUCTIVE_TOOLS.has(toolName);
  const openWorld = OPEN_WORLD_TOOLS.has(toolName);
  const title = normalizeOptionalNonEmpty(override?.title) ?? resolvedTitle;
  const baseHints: ToolAnnotationHints = readOnly
    ? {
        title,
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: openWorld
      }
    : DESTRUCTIVE_TOOLS.has(toolName)
      ? {
          title,
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: false,
          openWorldHint: openWorld
        }
      : {
          title,
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: openWorld
        };
  return {
    ...baseHints,
    ...override,
    title
  };
}

function humanizeToolName(toolName: string): string {
  const base = toolName.startsWith('mcplab_') ? toolName.slice('mcplab_'.length) : toolName;
  return base
    .split('_')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function resolveServerOwnedRoots(): ServerOwnedRoots {
  const cwd = process.cwd();
  const reportsDir = resolvePathInsideWorkspace(process.env.MCPLAB_REPORTS_DIR || 'mcplab/reports');
  const runsDir = resolvePathInsideWorkspace(
    process.env.MCPLAB_RUNS_DIR || 'mcplab/results/evaluation-runs'
  );
  const toolAnalysisDir = resolvePathInsideWorkspace(
    process.env.MCPLAB_TOOL_ANALYSIS_DIR || 'mcplab/results/tool-analysis'
  );
  const configuredBundleRoot = process.env.MCPLAB_BUNDLE_ROOT?.trim();
  if (configuredBundleRoot) {
    return {
      reportsDir,
      runsDir,
      toolAnalysisDir,
      bundleRoot: resolve(configuredBundleRoot)
    };
  }
  const candidates = ['mcplab', 'examples/libraries'];
  for (const candidate of candidates) {
    const abs = resolve(cwd, candidate);
    if (existsSync(abs)) {
      return { reportsDir, runsDir, toolAnalysisDir, bundleRoot: abs };
    }
  }
  return { reportsDir, runsDir, toolAnalysisDir, bundleRoot: resolve(cwd, 'mcplab') };
}

function resolveBundleRoot(): string {
  return SERVER_OWNED_ROOTS.bundleRoot;
}

function mergeLibraryServersAndAgents(
  config: EvalConfig,
  libraries: ReturnType<typeof readLibraryAgentsAndServers>
): EvalConfig {
  return {
    ...config,
    agents: { ...libraries.agents, ...config.agents },
    servers: { ...libraries.servers, ...config.servers }
  };
}

function readLibrary(
  bundleRoot: string,
  includeContent: boolean,
  kind: 'all' | 'servers' | 'agents' | 'browser_providers' | 'test_cases' | 'scenarios' = 'all'
): z.infer<typeof LibraryEntrySchema> {
  const serversPath = join(bundleRoot, 'servers.yaml');
  const agentsPath = join(bundleRoot, 'agents.yaml');
  const scenariosDir = resolveScenarioLibraryDir(bundleRoot).path;

  const servers = existsSync(serversPath)
    ? ((parseYaml(readFileSync(serversPath, 'utf8')) as Record<string, unknown>) ?? {})
    : {};
  const agents = existsSync(agentsPath)
    ? ((parseYaml(readFileSync(agentsPath, 'utf8')) as Record<string, unknown>) ?? {})
    : {};
  const browserProviders =
    kind === 'all' || kind === 'browser_providers'
      ? mergeBrowserProviderProfiles(readBrowserProviderProfiles(bundleRoot))
      : {};

  const scenarioEntries: z.infer<typeof LibraryScenarioEntrySchema>[] = [];
  if (existsSync(scenariosDir)) {
    const files = readdirSync(scenariosDir)
      .filter((name) => name.endsWith('.yaml') || name.endsWith('.yml'))
      .sort();
    for (const file of files) {
      const fullPath = join(scenariosDir, file);
      const raw = readFileSync(fullPath, 'utf8');
      const parsed = (parseYaml(raw) as Record<string, unknown> | null) ?? {};
      scenarioEntries.push(
        removeUndefined({
          file,
          id: typeof parsed.id === 'string' ? parsed.id : undefined,
          ...(includeContent ? { content: parsed, yaml: raw } : {})
        })
      );
    }
  }

  const out: z.infer<typeof LibraryEntrySchema> = {
    bundleRoot,
    servers: Object.keys(servers)
      .sort()
      .map((id) => ({
        id,
        ...(includeContent ? { entry: (servers[id] as Record<string, unknown>) ?? {} } : {})
      })),
    agents: Object.keys(agents)
      .sort()
      .map((id) => ({
        id,
        ...(includeContent ? { entry: agents[id] as z.infer<typeof AgentEntrySchema> } : {})
      })),
    browser_providers: Object.keys(browserProviders)
      .sort()
      .map((id) => ({
        id,
        ...(includeContent
          ? { entry: browserProviders[id] as unknown as Record<string, unknown> }
          : {})
      })),
    test_cases: scenarioEntries,
    scenarios: scenarioEntries
  };
  return out;
}

function getLibraryItem(
  bundleRoot: string,
  kind: 'servers' | 'agents' | 'browser_providers' | 'test_cases' | 'scenarios',
  id: string
): Record<string, unknown> {
  if (kind === 'servers' || kind === 'agents' || kind === 'browser_providers') {
    const directory = kind === 'browser_providers' ? join(bundleRoot, 'browser-providers') : null;
    const builtIn =
      kind === 'browser_providers' && Object.hasOwn(DEFAULT_BROWSER_PROVIDER_PROFILES, id)
        ? DEFAULT_BROWSER_PROVIDER_PROFILES[id]
        : undefined;
    const file = directory
      ? findBrowserProviderFile(directory, id)
      : join(bundleRoot, `${kind}.yaml`);
    if (builtIn && !existsSync(file)) {
      const content = structuredClone(builtIn);
      return {
        bundleRoot,
        kind,
        id,
        yaml: serializeBrowserProviderProfile(content).trimEnd(),
        content: content as unknown as Record<string, unknown>
      };
    }
    if (!existsSync(file)) {
      throw new Error(`Library file not found: ${file}`);
    }
    const raw = readFileSync(file, 'utf8');
    const parsed = (parseYaml(raw) as Record<string, unknown>) ?? {};
    if (kind !== 'browser_providers' && !(id in parsed)) {
      throw new Error(`'${id}' not found in ${file}`);
    }
    const normalizedEntry =
      kind === 'browser_providers' ? readBrowserProviderProfiles(bundleRoot)[id] : parsed[id];
    if (!normalizedEntry) throw new Error(`'${id}' not found in ${file}`);
    return {
      bundleRoot,
      kind,
      id,
      yaml:
        kind === 'browser_providers'
          ? raw.trimEnd()
          : stringifyYaml({ [id]: normalizedEntry }).trimEnd(),
      content: normalizedEntry as Record<string, unknown>
    };
  }

  const dir = resolveScenarioLibraryDir(bundleRoot).path;
  if (!existsSync(dir)) {
    throw new Error(`Scenario library directory not found: ${dir}`);
  }
  const files = readdirSync(dir).filter((name) => name.endsWith('.yaml') || name.endsWith('.yml'));
  for (const file of files) {
    const fullPath = join(dir, file);
    const raw = readFileSync(fullPath, 'utf8');
    const parsed = (parseYaml(raw) as Record<string, unknown> | null) ?? {};
    if (parsed.id === id) {
      return {
        bundleRoot,
        kind,
        id,
        file,
        yaml: raw.trimEnd(),
        content: parsed
      };
    }
  }
  throw new Error(`Scenario '${id}' not found in ${dir}`);
}

function findBrowserProviderFile(directory: string, id: string): string {
  if (!existsSync(directory)) return join(directory, `${id}.yaml`);
  const file = readdirSync(directory)
    .filter((name) => name.endsWith('.yaml') || name.endsWith('.yml'))
    .find((name) => basename(name, extname(name)) === id);
  return join(directory, file ?? `${id}.yaml`);
}

function listEvaluationConfigs(params: {
  suite?: string;
  query?: string;
  sortBy?: 'name' | 'scenarios' | 'agents' | 'updated_at';
  sortDirection?: 'asc' | 'desc';
}): z.infer<typeof EvaluationConfigListSchema> {
  const evalsDir = join(resolveBundleRoot(), 'evals');
  const files: string[] = [];
  const walk = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile() && /\.ya?ml$/i.test(entry.name)) files.push(path);
    }
  };
  walk(evalsDir);
  const all = files.map((path) => {
    const relativePath = relative(evalsDir, path).split(sep).join('/');
    const suitePath =
      dirname(relativePath) === '.' ? '' : dirname(relativePath).split(sep).join('/');
    const fallbackName = basename(path, extname(path));
    const stat = statSync(path);
    try {
      const parsed = parseYaml(readFileSync(path, 'utf8')) as Record<string, unknown>;
      return {
        id: Buffer.from(relativePath, 'utf8').toString('base64url'),
        name:
          typeof parsed?.name === 'string' && parsed.name.trim()
            ? parsed.name.trim()
            : fallbackName,
        relative_path: relativePath,
        config_path: path,
        suite_path: suitePath,
        updated_at: stat.mtime.toISOString(),
        scenario_count: Array.isArray(parsed?.scenarios) ? parsed.scenarios.length : 0,
        agent_count: Array.isArray(parsed?.agents) ? parsed.agents.length : 0
      };
    } catch (error) {
      return {
        id: Buffer.from(relativePath, 'utf8').toString('base64url'),
        name: fallbackName,
        relative_path: relativePath,
        config_path: path,
        suite_path: suitePath,
        updated_at: stat.mtime.toISOString(),
        scenario_count: 0,
        agent_count: 0,
        error: error instanceof Error ? error.message : String(error)
      };
    }
  });
  const suite = params.suite?.trim().replace(/^suite:/, '');
  const query = params.query?.trim().toLowerCase();
  const matching = all.filter(
    (config) =>
      (!suite || config.suite_path === suite || config.suite_path.startsWith(`${suite}/`)) &&
      (!query ||
        `${config.name} ${config.relative_path} ${config.error ?? ''}`
          .toLowerCase()
          .includes(query))
  );
  const sortBy = params.sortBy ?? 'name';
  const direction = params.sortDirection ?? 'asc';
  matching.sort((a, b) => {
    const left =
      sortBy === 'scenarios'
        ? a.scenario_count
        : sortBy === 'agents'
          ? a.agent_count
          : sortBy === 'updated_at'
            ? Date.parse(a.updated_at)
            : a.name;
    const right =
      sortBy === 'scenarios'
        ? b.scenario_count
        : sortBy === 'agents'
          ? b.agent_count
          : sortBy === 'updated_at'
            ? Date.parse(b.updated_at)
            : b.name;
    const comparison =
      typeof left === 'number' && typeof right === 'number'
        ? left - right
        : String(left).localeCompare(String(right));
    return direction === 'asc' ? comparison : -comparison;
  });
  return {
    evals_dir: evalsDir,
    total: all.length,
    matching: matching.length,
    filters: removeUndefined({ suite, query }),
    sort: { by: sortBy, direction },
    configs: matching
  };
}

function buildServerEntry(input: {
  id: string;
  url: string;
  transport?: 'http';
  auth_type?: 'none' | 'bearer' | 'api_key' | 'oauth_client_credentials';
  bearer_token?: string;
  bearer_env?: string;
  api_key_header_name?: string;
  api_key_value?: string;
  oauth_token_url?: string;
  oauth_client_id_env?: string;
  oauth_client_secret_env?: string;
  oauth_scope?: string;
  oauth_audience?: string;
}): EvalConfig['servers'][string] {
  const transport = input.transport ?? 'http';
  const authType = input.auth_type ?? 'none';
  if (authType === 'none') {
    return { transport, url: input.url };
  }
  if (authType === 'bearer') {
    const token = input.bearer_token ?? (input.bearer_env ? `\${${input.bearer_env}}` : undefined);
    if (!token) {
      throw new Error('bearer_token or bearer_env is required when auth_type=bearer');
    }
    return {
      transport,
      url: input.url,
      auth: { type: 'bearer', token }
    };
  }
  if (authType === 'api_key') {
    if (!input.api_key_value) {
      throw new Error('api_key_value is required when auth_type=api_key');
    }
    return {
      transport,
      url: input.url,
      auth: removeUndefined({
        type: 'api_key',
        header_name: input.api_key_header_name,
        value: input.api_key_value
      }) as EvalConfig['servers'][string]['auth']
    };
  }
  if (!input.oauth_token_url || !input.oauth_client_id_env || !input.oauth_client_secret_env) {
    throw new Error(
      'oauth_token_url, oauth_client_id_env, and oauth_client_secret_env are required for oauth_client_credentials'
    );
  }
  return {
    transport,
    url: input.url,
    auth: removeUndefined({
      type: 'oauth_client_credentials',
      token_url: input.oauth_token_url,
      client_id_env: input.oauth_client_id_env,
      client_secret_env: input.oauth_client_secret_env,
      scope: input.oauth_scope,
      audience: input.oauth_audience
    }) as EvalConfig['servers'][string]['auth']
  };
}

function buildScenario(
  input: Parameters<typeof buildScenarioEntry>[0]
): EvalConfig['scenarios'][number] {
  return buildScenarioEntry(input) as EvalConfig['scenarios'][number];
}

function validateScenarioHeuristics(scenario: EvalConfig['scenarios'][number]): string[] {
  const warnings: string[] = [];
  if (!scenario.eval) {
    warnings.push(
      'No eval rules defined yet. Add required_tools and/or response assertions for deterministic checks.'
    );
  }
  if (!scenario.extract || scenario.extract.length === 0) {
    warnings.push('No extract rules defined. Consider adding domain metrics for trend tracking.');
  }
  if (scenario.prompt.trim().length < 40) {
    warnings.push(
      'Prompt is very short; scenario quality usually improves with explicit success criteria and output format instructions.'
    );
  }
  return warnings;
}

function summarizeConfig(config: EvalConfig): Record<string, unknown> {
  return {
    server_count: Object.keys(config.servers).length,
    agent_count: Object.keys(config.agents).length,
    scenario_count: config.scenarios.length,
    servers: Object.keys(config.servers).sort(),
    agents: Object.keys(config.agents).sort(),
    scenarios: config.scenarios.map((scenario) => ({
      id: scenario.id,
      servers: scenario.servers,
      has_eval: Boolean(scenario.eval),
      extract_count: scenario.extract?.length ?? 0
    }))
  };
}

function normalizeOptionalFilterSet(values?: string[]): Set<string> | null {
  if (!values || values.length === 0) return null;
  const normalized = values.map((value) => value.trim()).filter(Boolean);
  return normalized.length > 0 ? new Set(normalized) : null;
}

function filterScenarios(
  scenarios: ResultsJson['scenarios'],
  scenarioFilter: Set<string> | null,
  agentFilter: Set<string> | null
): ResultsJson['scenarios'] {
  if (!scenarioFilter && !agentFilter) return scenarios;
  return scenarios.filter((scenario) => {
    const scenarioMatch = !scenarioFilter || scenarioFilter.has(scenario.scenario_id);
    const agentMatch = !agentFilter || agentFilter.has(scenario.agent);
    return scenarioMatch && agentMatch;
  });
}

function loadRunsForAnalysis(params: { runIds?: string[]; latestN: number }): LoadedRunResult[] {
  const base = resolveRunsDir();
  const ids = selectRunIdsForAnalysis(base, params.runIds, params.latestN);
  return ids.map((id) => loadSingleRunForAnalysis(base, id));
}

function loadSingleRunForAnalysis(primaryRunsDir: string, runIdInput: string): LoadedRunResult {
  const resolvedRunId = resolveRunIdToken(primaryRunsDir, runIdInput);
  const readBase = resolveExistingRunReadDir(primaryRunsDir, resolvedRunId);
  const runPath = resolve(readBase, resolvedRunId);
  const resultsPath = resolveRunArtifactPath(readBase, resolvedRunId, 'results.json');
  if (!existsSync(resultsPath)) {
    throw new Error(`results.json not found for run '${resolvedRunId}' at ${resultsPath}`);
  }
  const parsed = JSON.parse(readFileSync(resultsPath, 'utf8')) as ResultsJson;
  return {
    run_id: resolvedRunId,
    path: runPath,
    results: parsed
  };
}

function selectRunIdsForAnalysis(
  primaryRunsDir: string,
  runIds: string[] | undefined,
  latestN: number
): string[] {
  if (runIds && runIds.length > 0) {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const token of runIds) {
      const resolved = resolveRunIdToken(primaryRunsDir, token);
      if (!seen.has(resolved)) {
        out.push(resolved);
        seen.add(resolved);
      }
    }
    return out;
  }
  const discovered = listRunsWithFallback(primaryRunsDir, latestN, false)
    .map((entry) => String(entry.run_id ?? '').trim())
    .filter(Boolean);
  if (discovered.length === 0) {
    throw new Error(`No runs found in ${primaryRunsDir}`);
  }
  return discovered;
}

function resolveRunIdToken(primaryRunsDir: string, runIdInput: string): string {
  const token = String(runIdInput ?? '').trim();
  if (!token) throw new Error('run id is required');
  if (token !== 'LATEST') return token;
  const latest = latestRunId(primaryRunsDir);
  if (!latest) {
    throw new Error(`No runs found in ${primaryRunsDir}`);
  }
  return latest;
}

function listRuns(
  runsDir: string,
  limit: number | undefined,
  includeSummary: boolean
): Array<Record<string, unknown>> {
  if (!existsSync(runsDir)) return [];
  const dirNames = readdirSync(runsDir)
    .filter((name) => {
      const full = join(runsDir, name);
      try {
        return statSync(full).isDirectory();
      } catch {
        return false;
      }
    })
    .sort()
    .reverse();
  const cappedDirNames = typeof limit === 'number' ? dirNames.slice(0, limit) : dirNames;

  return cappedDirNames.map((runId) => {
    const out: Record<string, unknown> = {
      run_id: runId,
      path: join(runsDir, runId)
    };
    if (includeSummary) {
      const resultsPath = join(runsDir, runId, 'results.json');
      if (existsSync(resultsPath)) {
        try {
          const parsed = JSON.parse(readFileSync(resultsPath, 'utf8')) as ResultsJson;
          out.summary = parsed.summary;
          out.metadata = parsed.metadata;
        } catch (error) {
          out.summary_error = error instanceof Error ? error.message : String(error);
        }
      }
    }
    return out;
  });
}

function defaultRunsDirPath(): string {
  return SERVER_OWNED_ROOTS.runsDir;
}

function legacyRunsDirPath(): string {
  return resolvePathInsideWorkspace('mcplab/runs');
}

function resolveRunsDir(): string {
  return SERVER_OWNED_ROOTS.runsDir;
}

function runReadDirs(primaryRunsDir: string): string[] {
  const dirs = [primaryRunsDir];
  const defaultNew = defaultRunsDirPath();
  const legacy = legacyRunsDirPath();
  if (primaryRunsDir === defaultNew && legacy !== defaultNew) {
    dirs.push(legacy);
  }
  return Array.from(new Set(dirs));
}

function listRunsWithFallback(
  primaryRunsDir: string,
  limit: number | undefined,
  includeSummary: boolean
): Array<Record<string, unknown>> {
  const merged = new Map<string, Record<string, unknown>>();
  for (const dir of runReadDirs(primaryRunsDir)) {
    for (const entry of listRuns(dir, limit, includeSummary)) {
      const runId = String(entry.run_id ?? '');
      if (!runId || merged.has(runId)) continue;
      merged.set(runId, entry);
    }
  }
  return Array.from(merged.values())
    .sort((a, b) => String(b.run_id ?? '').localeCompare(String(a.run_id ?? '')))
    .slice(0, typeof limit === 'number' ? limit : Number.MAX_SAFE_INTEGER);
}

function resolveExistingRunReadDir(primaryRunsDir: string, runId?: string): string {
  if (!runId) return primaryRunsDir;
  for (const dir of runReadDirs(primaryRunsDir)) {
    if (existsSync(join(dir, runId))) return dir;
  }
  return primaryRunsDir;
}

function latestRunId(runsDir: string): string | undefined {
  return listRunsWithFallback(runsDir, 1, false)[0]?.run_id as string | undefined;
}

function detectLikelyBundleRoot(configPath: string): string | null {
  const configDir = dirname(configPath);
  const candidateFromConfigs = dirname(configDir);
  if (
    existsSync(join(candidateFromConfigs, 'servers.yaml')) ||
    existsSync(join(candidateFromConfigs, 'scenarios'))
  ) {
    return candidateFromConfigs;
  }
  const fallback = resolveBundleRoot();
  return existsSync(fallback) ? fallback : null;
}

function resolveToolAnalysisResultsDir(): string {
  return SERVER_OWNED_ROOTS.toolAnalysisDir;
}

function resolveMarkdownReportsDir(): string {
  return SERVER_OWNED_ROOTS.reportsDir;
}

function isMarkdownReportExt(path: string): boolean {
  const ext = extname(path).toLowerCase();
  return ext === '.md' || ext === '.markdown';
}

function listMarkdownReportsFromDisk(root: string): MarkdownReportListItem[] {
  if (!existsSync(root)) return [];
  const items: MarkdownReportListItem[] = [];
  const walk = (dir: string) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
        continue;
      }
      if (!entry.isFile() || !isMarkdownReportExt(fullPath)) continue;
      try {
        const st = statSync(fullPath);
        if (!st.isFile()) continue;
        items.push({
          path: relative(process.cwd(), fullPath).split(sep).join('/'),
          relativePath: relative(root, fullPath).split(sep).join('/'),
          name: basename(fullPath),
          sizeBytes: st.size,
          mtime: st.mtime.toISOString()
        });
      } catch {
        // Skip unreadable entries.
      }
    }
  };
  walk(root);
  items.sort((a, b) => {
    const aMtime = String(a.mtime ?? '');
    const bMtime = String(b.mtime ?? '');
    if (aMtime === bMtime) return String(a.path ?? '').localeCompare(String(b.path ?? ''));
    return bMtime.localeCompare(aMtime);
  });
  return items;
}

function resolveMarkdownReportPath(root: string, pathInput: string): string {
  const trimmed = pathInput.trim();
  if (!trimmed) throw new Error('path is required');
  const normalized = trimmed.replaceAll('/', sep);
  if (normalized === `mcplab${sep}reports` || normalized.startsWith(`mcplab${sep}reports${sep}`)) {
    throw new Error('path must be relative to reports root; do not prefix with mcplab/reports/');
  }
  const candidate = resolve(root, normalized);
  const withinRoot = candidate === root || candidate.startsWith(`${root}${sep}`);
  if (!withinRoot) throw new Error('path escapes markdown reports root');
  return candidate;
}

function legacyToolAnalysisResultsDir(): string {
  return resolvePathInsideWorkspace('mcplab/tool-analysis-results');
}

function toolAnalysisReadDirs(baseDir: string): string[] {
  const dirs = [baseDir];
  const defaultNew = resolvePathInsideWorkspace('mcplab/results/tool-analysis');
  const legacy = legacyToolAnalysisResultsDir();
  if (baseDir === defaultNew && legacy !== defaultNew) {
    dirs.push(legacy);
  }
  return Array.from(new Set(dirs));
}

function toolAnalysisReportDirPath(baseDir: string, reportId: string): string {
  const trimmed = reportId.trim();
  if (!trimmed) throw new Error('report_id is required');
  return resolvePathInsideWorkspace(join(baseDir, trimmed));
}

function toolAnalysisReportFilePath(baseDir: string, reportId: string): string {
  return resolvePathInsideWorkspace(
    join(toolAnalysisReportDirPath(baseDir, reportId), 'report.json')
  );
}

function latestToolAnalysisReportId(baseDir: string): string | undefined {
  if (!existsSync(baseDir)) return undefined;
  return readdirSync(baseDir)
    .filter((name) => {
      try {
        return statSync(join(baseDir, name)).isDirectory();
      } catch {
        return false;
      }
    })
    .sort()
    .reverse()[0];
}

function latestToolAnalysisReportIdWithFallback(baseDir: string): string | undefined {
  const ids = new Set<string>();
  for (const dir of toolAnalysisReadDirs(baseDir)) {
    const id = latestToolAnalysisReportId(dir);
    if (id) ids.add(id);
  }
  return Array.from(ids).sort().reverse()[0];
}

function parseToolAnalysisRecord(raw: string): Record<string, unknown> {
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Invalid tool analysis report record');
  }
  return parsed as Record<string, unknown>;
}

function summarizeToolAnalysisRecord(record: Record<string, unknown>): Record<string, unknown> {
  const report = record.report;
  const reportObj =
    report && typeof report === 'object' && !Array.isArray(report)
      ? (report as Record<string, unknown>)
      : undefined;
  return removeUndefined({
    reportId: typeof record.reportId === 'string' ? record.reportId : undefined,
    createdAt: typeof record.createdAt === 'string' ? record.createdAt : undefined,
    sourceJobId: typeof record.sourceJobId === 'string' ? record.sourceJobId : undefined,
    serverNames: Array.isArray(record.serverNames) ? record.serverNames : undefined,
    assistantAgentName:
      reportObj && typeof reportObj.assistantAgentName === 'string'
        ? reportObj.assistantAgentName
        : undefined,
    assistantAgentModel:
      reportObj && typeof reportObj.assistantAgentModel === 'string'
        ? reportObj.assistantAgentModel
        : undefined,
    modes:
      reportObj && typeof reportObj.modes === 'object' && !Array.isArray(reportObj.modes)
        ? reportObj.modes
        : undefined,
    summary:
      reportObj && typeof reportObj.summary === 'object' && !Array.isArray(reportObj.summary)
        ? reportObj.summary
        : undefined
  });
}

function listToolAnalysisReportsFromDisk(
  baseDir: string,
  limit: number | undefined
): Array<Record<string, unknown>> {
  if (!existsSync(baseDir)) return [];
  const ids = readdirSync(baseDir)
    .filter((name) => {
      try {
        return statSync(join(baseDir, name)).isDirectory();
      } catch {
        return false;
      }
    })
    .sort()
    .reverse();
  const cappedIds = typeof limit === 'number' ? ids.slice(0, limit) : ids;
  const out: Array<Record<string, unknown>> = [];
  for (const reportId of cappedIds) {
    try {
      const filePath = toolAnalysisReportFilePath(baseDir, reportId);
      if (!existsSync(filePath)) continue;
      const parsed = parseToolAnalysisRecord(readFileSync(filePath, 'utf8'));
      out.push(
        removeUndefined({
          report_id: reportId,
          path: toolAnalysisReportDirPath(baseDir, reportId),
          ...summarizeToolAnalysisRecord(parsed)
        })
      );
    } catch (error) {
      out.push({
        report_id: reportId,
        error: error instanceof Error ? error.message : String(error)
      });
    }
  }
  return out;
}

function listToolAnalysisReportsFromDiskWithFallback(
  baseDir: string,
  limit: number | undefined
): Array<Record<string, unknown>> {
  const merged = new Map<string, Record<string, unknown>>();
  for (const dir of toolAnalysisReadDirs(baseDir)) {
    for (const item of listToolAnalysisReportsFromDisk(dir, limit)) {
      const reportId = typeof item.report_id === 'string' ? item.report_id : '';
      if (!reportId || merged.has(reportId)) continue;
      merged.set(reportId, item);
    }
  }
  return Array.from(merged.values())
    .sort((a, b) => String(b.report_id ?? '').localeCompare(String(a.report_id ?? '')))
    .slice(0, typeof limit === 'number' ? limit : Number.MAX_SAFE_INTEGER);
}

function toolAnalysisReportDirPathWithFallback(baseDir: string, reportId: string): string {
  for (const dir of toolAnalysisReadDirs(baseDir)) {
    const candidate = toolAnalysisReportDirPath(dir, reportId);
    if (existsSync(candidate)) return candidate;
  }
  return toolAnalysisReportDirPath(baseDir, reportId);
}

function toolAnalysisReportFilePathWithFallback(baseDir: string, reportId: string): string {
  for (const dir of toolAnalysisReadDirs(baseDir)) {
    const candidate = toolAnalysisReportFilePath(dir, reportId);
    if (existsSync(candidate)) return candidate;
  }
  return toolAnalysisReportFilePath(baseDir, reportId);
}

type ReadScenarioRunTraceResult = {
  runId: string;
  tracePath: string;
  records: ScenarioRunTraceRecord[];
  legacyDetected: boolean;
};

function isTraceMessage(value: unknown): value is TraceMessage {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  if (v.role !== 'user' && v.role !== 'assistant' && v.role !== 'tool') return false;
  if (!Array.isArray(v.content)) return false;
  return true;
}

function isScenarioRunTraceRecord(value: unknown): value is ScenarioRunTraceRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return (
    v.type === 'scenario_run' &&
    v.trace_version === 3 &&
    typeof v.scenario_id === 'string' &&
    typeof v.agent === 'string' &&
    typeof v.provider === 'string' &&
    typeof v.model === 'string' &&
    typeof v.ts_start === 'string' &&
    typeof v.ts_end === 'string' &&
    typeof v.pass === 'boolean' &&
    Array.isArray(v.messages) &&
    v.messages.every(isTraceMessage)
  );
}

function readScenarioRunTraceRecordsForRun(runIdInput: string): ReadScenarioRunTraceResult {
  const base = resolveRunsDir();
  const readBase = resolveExistingRunReadDir(
    base,
    runIdInput === 'LATEST' ? undefined : runIdInput
  );
  const runId = runIdInput === 'LATEST' ? latestRunId(readBase) : runIdInput;
  if (!runId) throw new Error(`No runs found in ${base}`);
  const tracePath = resolveRunArtifactPath(readBase, runId, 'trace.jsonl');
  if (!existsSync(tracePath)) throw new Error(`Artifact not found: ${tracePath}`);
  const raw = readFileSync(tracePath, 'utf8');
  const lines = raw.split(/\r?\n/).filter(Boolean);
  const records: ScenarioRunTraceRecord[] = [];
  let legacyDetected = false;
  for (const line of lines) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (isScenarioRunTraceRecord(parsed)) {
      records.push(parsed);
      continue;
    }
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const p = parsed as Record<string, unknown>;
      if (typeof p.type === 'string' && p.type !== 'trace_meta') {
        legacyDetected = true;
      }
    }
  }
  return { runId, tracePath, records, legacyDetected };
}

function flattenScenarioRunTraceRecords(
  records: ScenarioRunTraceRecord[]
): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const [recordIndex, record] of records.entries()) {
    for (const [messageIndex, message] of record.messages.entries()) {
      out.push(
        removeUndefined({
          type: 'message',
          record_index: recordIndex,
          message_index: messageIndex,
          scenario_id: record.scenario_id,
          agent: record.agent,
          role: message.role,
          ts: message.ts,
          usage: message.usage
        })
      );
      for (const [blockIndex, block] of message.content.entries()) {
        if (block.type === 'text') {
          out.push({
            type: 'text',
            record_index: recordIndex,
            message_index: messageIndex,
            block_index: blockIndex,
            scenario_id: record.scenario_id,
            agent: record.agent,
            role: message.role,
            ts: message.ts,
            text: block.text
          });
          continue;
        }
        if (block.type === 'tool_use') {
          out.push({
            type: 'tool_use',
            record_index: recordIndex,
            message_index: messageIndex,
            block_index: blockIndex,
            scenario_id: record.scenario_id,
            agent: record.agent,
            role: message.role,
            ts: message.ts,
            id: block.id,
            name: block.name,
            server: block.server,
            input: block.input
          });
          continue;
        }
        if (block.type === 'image' || block.type === 'document') {
          out.push(
            removeUndefined({
              type: block.type,
              record_index: recordIndex,
              message_index: messageIndex,
              block_index: blockIndex,
              scenario_id: record.scenario_id,
              agent: record.agent,
              role: message.role,
              ts: message.ts,
              media_type: block.media_type,
              name: block.name
            })
          );
          continue;
        }
        out.push(
          removeUndefined({
            type: 'tool_result',
            record_index: recordIndex,
            message_index: messageIndex,
            block_index: blockIndex,
            scenario_id: record.scenario_id,
            agent: record.agent,
            role: message.role,
            ts: block.ts_end ?? block.ts_start ?? message.ts,
            tool_use_id: block.tool_use_id,
            name: block.name,
            server: block.server,
            is_error: block.is_error,
            duration_ms: block.duration_ms,
            content: block.content
          })
        );
      }
    }
  }
  return out;
}

function extractTextBlocks(blocks: TraceMessageContentBlock[]): string[] {
  return blocks
    .filter((b): b is Extract<TraceMessageContentBlock, { type: 'text' }> => b.type === 'text')
    .map((b) => b.text);
}

function isTraceToolResultBlock(
  block: TraceMessageContentBlock
): block is Extract<TraceMessageContentBlock, { type: 'tool_result' }> {
  return block.type === 'tool_result';
}

function extractFinalAssistantText(record: ScenarioRunTraceRecord): string {
  for (let i = record.messages.length - 1; i >= 0; i -= 1) {
    const message = record.messages[i];
    if (message.role !== 'assistant') continue;
    const text = extractTextBlocks(message.content).join('\n\n').trim();
    if (text) return text;
  }
  return '';
}

function buildConversationTimeline(
  record: ScenarioRunTraceRecord,
  textMax: number
): Array<Record<string, unknown>> {
  const timeline: Array<Record<string, unknown>> = [];
  for (const [messageIndex, message] of record.messages.entries()) {
    for (const [blockIndex, block] of message.content.entries()) {
      if (block.type === 'text') {
        timeline.push({
          index: timeline.length,
          type:
            message.role === 'assistant'
              ? 'agent_message'
              : message.role === 'user'
                ? 'user_message'
                : 'tool_text',
          role: message.role,
          ts: message.ts,
          message_index: messageIndex,
          block_index: blockIndex,
          text: truncate(block.text, textMax)
        });
        continue;
      }
      if (block.type === 'tool_use') {
        timeline.push({
          index: timeline.length,
          type: 'tool_call',
          role: message.role,
          ts: message.ts,
          message_index: messageIndex,
          block_index: blockIndex,
          id: block.id,
          server: block.server,
          tool: block.name,
          args: block.input
        });
        continue;
      }
      if (block.type === 'image' || block.type === 'document') {
        timeline.push({
          index: timeline.length,
          type: block.type,
          role: message.role,
          ts: message.ts,
          message_index: messageIndex,
          block_index: blockIndex,
          media_type: block.media_type,
          name: block.name
        });
        continue;
      }
      if (!isTraceToolResultBlock(block)) {
        continue;
      }
      timeline.push({
        index: timeline.length,
        type: 'tool_result',
        role: message.role,
        ts: block.ts_end ?? block.ts_start ?? message.ts,
        message_index: messageIndex,
        block_index: blockIndex,
        tool_use_id: block.tool_use_id,
        server: block.server,
        tool: block.name,
        ok: !block.is_error,
        duration_ms: block.duration_ms,
        content: block.content.map((c) => ({ ...c, text: truncate(c.text, textMax) }))
      });
    }
  }
  return timeline;
}

function resolvePathInsideWorkspace(pathInput: string): string {
  const workspaceRoot = resolve(process.cwd());
  const target = resolve(workspaceRoot, pathInput);
  const withinWorkspace = target === workspaceRoot || target.startsWith(`${workspaceRoot}${sep}`);
  if (!withinWorkspace) {
    throw new Error(`Path escapes workspace root: ${pathInput}`);
  }
  return target;
}

function validateWorkspaceRelativePath(value: string, fieldName: string): void {
  if (value.startsWith('/') || /^[A-Za-z]:/.test(value)) {
    throw new Error(`${fieldName} must be relative (absolute paths are not allowed)`);
  }
  if (value.split(/[\\/]/).some((part) => part === '..')) {
    throw new Error(`${fieldName} must not contain ".." path segments`);
  }
}

function ok(summary: string, structuredContent?: Record<string, unknown>): ToolResult {
  const payload = structuredContent ?? {};
  return {
    content: [
      {
        type: 'text',
        text: `${summary}\n\n${JSON.stringify(payload, null, 2)}`
      }
    ],
    structuredContent: payload
  };
}

function err(error: unknown): ToolResult {
  const message = error instanceof Error ? error.message : String(error);
  return {
    isError: true,
    content: [{ type: 'text', text: `Error: ${message}` }]
  };
}

async function withToolHandling(
  fn: () => Promise<ToolResult> | ToolResult,
  toolName = 'tool'
): Promise<ToolResult> {
  try {
    return await fn();
  } catch (error) {
    console.error(`[mcplab-mcp] ${toolName} error:`, error);
    return err(error);
  }
}

function removeUndefined<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}

function searchableText(value: unknown): string {
  const tokens: string[] = [];
  const visit = (node: unknown): void => {
    if (node === null || node === undefined) return;
    if (typeof node === 'string') {
      const trimmed = node.trim();
      if (trimmed) tokens.push(trimmed.toLowerCase());
      return;
    }
    if (typeof node === 'number' || typeof node === 'boolean') {
      tokens.push(String(node).toLowerCase());
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (typeof node === 'object') {
      for (const entryValue of Object.values(node as Record<string, unknown>)) {
        visit(entryValue);
      }
    }
  };
  visit(value);
  return tokens.join(' ');
}

function indentBlock(text: string, spaces: number): string {
  const prefix = ' '.repeat(spaces);
  return text
    .split('\n')
    .map((line) => `${prefix}${line}`)
    .join('\n');
}

function truncate(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}\n...[truncated ${text.length - maxChars} chars]`;
}

export async function handleMcplabMcpHttpRequest(
  req: IncomingMessage,
  res: ServerResponse,
  sessions: Map<string, SessionRuntime>,
  options?: { path?: string; logger?: Pick<Console, 'log' | 'error'> }
): Promise<void> {
  await handleHttpRequest(
    req,
    res,
    sessions,
    options?.path ?? DEFAULT_MCP_PATH,
    options?.logger ?? console
  );
}

async function handleHttpRequest(
  req: IncomingMessage,
  res: ServerResponse,
  sessions: Map<string, SessionRuntime>,
  mcpPath: string,
  logger: Pick<Console, 'log' | 'error'> = console
): Promise<void> {
  const method = req.method ?? 'GET';
  const pathname = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`).pathname;

  if (pathname === '/' && method === 'GET') {
    sendJson(res, 200, {
      name: 'mcplab-assistant-server',
      version: SERVER_VERSION,
      transport: 'streamable-http',
      mcp_endpoint: mcpPath
    });
    return;
  }

  if (pathname !== mcpPath) {
    sendPlain(res, 404, 'Not Found');
    return;
  }

  if (method === 'POST') {
    const body = await readJsonBody(req);
    const sessionId = getSessionId(req);
    if (sessionId && sessions.has(sessionId)) {
      const runtime = sessions.get(sessionId)!;
      await runtime.transport.handleRequest(req, res, body);
      return;
    }

    // Per the MCP Streamable HTTP transport, an unknown session indicates that
    // the server was restarted or the session expired. The client must receive
    // 404 so it can discard the stale session and initialize a new connection.
    if (sessionId) {
      sendPlain(res, 404, 'Not Found');
      return;
    }

    if (isInitializeRequest(body)) {
      const clientInfo =
        body.params && typeof body.params === 'object' && 'clientInfo' in body.params
          ? body.params.clientInfo
          : undefined;
      const clientName =
        clientInfo && typeof clientInfo === 'object' && 'name' in clientInfo
          ? String(clientInfo.name)
          : 'unknown';
      const clientVersion =
        clientInfo && typeof clientInfo === 'object' && 'version' in clientInfo
          ? String(clientInfo.version)
          : undefined;
      let runtime!: SessionRuntime;
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (sid) => {
          sessions.set(sid, runtime);
          logger.log(
            `[mcplab-mcp] client connected: ${clientName}${
              clientVersion ? `/${clientVersion}` : ''
            } (session ${sid})`
          );
        },
        onsessionclosed: (sid) => {
          sessions.delete(sid);
          logger.log(`[mcplab-mcp] client disconnected: session ${sid}`);
        }
      });
      const mcpServer = createConfiguredServer();
      runtime = { transport, server: mcpServer };
      transport.onclose = () => {
        const sid = transport.sessionId;
        if (sid) sessions.delete(sid);
      };
      await mcpServer.connect(transport);
      await transport.handleRequest(req, res, body);
      return;
    }

    sendJson(res, 400, {
      jsonrpc: '2.0',
      error: {
        code: -32000,
        message: 'Bad Request: missing/invalid MCP session or initialize request'
      },
      id: null
    });
    return;
  }

  if (method === 'GET' || method === 'DELETE') {
    const sessionId = getSessionId(req);
    if (sessionId && !sessions.has(sessionId)) {
      sendPlain(res, 404, 'Not Found');
      return;
    }
    if (!sessionId) {
      sendPlain(res, 400, 'Invalid or missing session ID');
      return;
    }
    const runtime = sessions.get(sessionId)!;
    await runtime.transport.handleRequest(req, res);
    if (method === 'DELETE') {
      sessions.delete(sessionId);
      try {
        await runtime.server.close();
      } catch {
        // Transport already handled protocol delete; ignore close errors.
      }
    }
    return;
  }

  sendPlain(res, 405, 'Method Not Allowed');
}

function getSessionId(req: IncomingMessage): string | undefined {
  const header = req.headers['mcp-session-id'];
  if (Array.isArray(header)) return header[0];
  return header;
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  if (chunks.length === 0) return undefined;
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return undefined;
  return JSON.parse(raw);
}

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('content-type', 'application/json');
  res.end(`${JSON.stringify(payload)}\n`);
}

function sendPlain(res: ServerResponse, statusCode: number, body: string): void {
  res.statusCode = statusCode;
  res.setHeader('content-type', 'text/plain; charset=utf-8');
  res.end(body);
}
