# Config Recipes

## MCP Authoring Flow

Use `mcplab_generate_scenario_entry` to draft a reusable Test Case, review the returned YAML, then call the confirmation-required `mcplab_create_test_case` to persist it under `mcplab/test-cases/`. Create evaluation files with `mcplab_create_evaluation_config`; it writes normalized YAML under `mcplab/evals/`. Set its optional `folder` argument to a relative path such as `mcp-dev/routines` to create the file in a nested folder. Verify the returned path and validate the resulting file before running it.

Use this as a schema-first guide for MCPLab config authoring.
Source of truth: `config-schema.json`.

## Schema Contract (Required, Enums, Constraints)

### Root Object

- Required keys: `agents`, `scenarios`
- Optional keys: `name`, `servers` (deprecated pool)

### `agents`

- Type: array
- Item shape:
  - library ref: `{ ref: "<agent-id>" }`
  - inline config: `{ id, provider, model, ... }`
- Inline required keys: `id`, `provider`, `model`
- `provider` enum: `openai`, `anthropic`, `azure_openai`
- Optional fields:
  - `temperature`: number `0..2`
  - `max_tokens`: integer `1..200000`
  - `system`: string

### `scenarios`

- Type: array
- Minimum items: `1`
- Item shape:
  - library ref: `{ ref: "<scenario-id>" }`
  - inline config
- Inline required keys: `id`, `servers`, `prompt`
- Optional: `agent`, `mcp_servers`, `eval`, `extract`
- `id` best practice: kebab-case and unique.
- `servers`: string array of server labels the scenario can use.
- `mcp_servers`: optional array of MCP server entries:
  - ref item: `{ ref: "<server-id>" }`
  - inline item: `{ id, transport, url, auth? }`

### Server Auth (`mcp_servers[].auth` or deprecated top-level `servers[].auth`)

- Bearer:
  - Required: `type: bearer`, `env`
- OAuth client credentials:
  - Required: `type: oauth_client_credentials`, `token_url`, `client_id_env`, `client_secret_env`
  - Optional: `scope`, `audience`, `token_params`
- OAuth authorization code:
  - Required: `type: oauth_authorization_code`, `client_id`, `redirect_url`
  - Optional: `client_secret`, `scope`

### `eval`

- `tool_constraints.required_tools`: string[]
- `tool_constraints.forbidden_tools`: string[]
- `tool_sequence`: string[]
- Every required tool entry is mandatory; `search | lookup` means either alternative satisfies that entry. All entries remain mandatory.
- Every sequence entry is a required ordered step; `search | lookup` accepts either tool for that step. Repeated steps are valid.
- `forbidden_tools` entries name one tool and reject `|` alternatives.
- `resource_constraints.required_resources` / `forbidden_resources`: (string | { uri: string, server?: string })[]
- `skill_constraints.required_skills` / `forbidden_skills`: same entry shape; each URI must end in `/SKILL.md`
- A required entry needs a successful read of that exact URI (skills: with nonempty text); a forbidden entry fails on any read request. Listing never counts. An unqualified URI matches any server selected for the scenario.
- `tool_input_assertions`:
  - contains assertion: `{ type: "contains", tool: string, value: string }`
  - regex assertion: `{ type: "regex", tool: string, pattern: string }`
  - jsonpath assertion: `{ type: "jsonpath", tool: string, path: string, equals?: string|number|boolean }`
- `response_assertions`:
  - contains assertion: `{ type: "contains", value: string }`
  - not_contains assertion: `{ type: "not_contains", value: string }`
  - starts_with assertion: `{ type: "starts_with", value: string }`
  - ends_with assertion: `{ type: "ends_with", value: string }`
  - equals assertion: `{ type: "equals", value: string }`
  - regex assertion: `{ type: "regex", pattern: string }`
  - jsonpath assertion: `{ type: "jsonpath", path: string, equals?: string|number|boolean }`
  - jsonpath_exists assertion: `{ type: "jsonpath_exists", path: string }`
  - jsonpath_not_exists assertion: `{ type: "jsonpath_not_exists", path: string }`
- String assertions (`contains`, `not_contains`, `starts_with`, `ends_with`, `equals`) are literal and case-insensitive.
- `tool_sequence` checks ordered appearance only; extra tools may occur between listed tools.
- Tool-input assertions target raw MCP tool names and pass when any matching call satisfies the rule.
- `contains` and `regex` inspect the serialized tool arguments; `contains` is case-insensitive.
- `jsonpath` checks a path in structured arguments; omit `equals` for existence.
- `agent_assertions` use `{ label, prompt }` for Judge checks. `agent_context` can include `include_prompt`, `include_tool_sequence`, and `include_tool_inputs`. Opt into bounded tool results with `include_tool_outputs: true` and tune them with `tool_output_options`: `tools` (allowlist, empty means all), `exclude_tools`, `max_chars_per_output` (default 4000), `max_chars_total` (default 30000, minimum 50), `prefer` (`structured` or `text`) and `include_errors` (`always`, `if_space` or `never`). Results that are cut, omitted or unavailable make the Judge return an inconclusive verdict, recorded as `not_evaluated`. Use `tool_output_assertions` instead when the expected value is fixed.

### `extract`

- Type: array
- Required per item: `name`, `from`, `regex`
- `from` enum: `final_text`
- Include a named capture group `(?<value>...)` in regex.

## Minimal Valid Config

```yaml
agents:
  - id: claude-haiku
    provider: anthropic
    model: claude-3-5-haiku-20241022
    temperature: 0

scenarios:
  - id: basic-check
    agent: claude-haiku
    servers: [demo-server]
    mcp_servers:
      - id: demo-server
        transport: http
        url: http://localhost:3000/mcp
    prompt: Use available tools to complete the task.
```

## Full Annotated Template

```yaml
name: OAuth eval sample

agents:
  - ref: claude-haiku
  - id: gpt-4o-mini
    provider: openai
    model: gpt-4o-mini
    temperature: 0

scenarios:
  - id: search-and-summarize
    agent: gpt-4o-mini
    servers: [orders-api]
    mcp_servers:
      - ref: orders-api
    prompt: Find matching items and summarize key outcomes.
    eval:
      tool_constraints:
        required_tools: [authenticate, search_items | lookup_items]
        forbidden_tools: [delete_item]
      tool_sequence:
        - search_items | lookup_items
        - summarize_items
      tool_input_assertions:
        - type: contains
          tool: search_items
          value: item-123
        - type: jsonpath
          tool: search_items
          path: $.limit
          equals: 10
      response_assertions:
        - type: contains
          value: Found
        - type: not_contains
          value: error
        - type: starts_with
          value: Found
        - type: ends_with
          value: items
        - type: equals
          value: Found 10 items
        - type: regex
          pattern: Found [0-9]+ items
        - type: jsonpath
          path: $.summary.count
          equals: 10
        - type: jsonpath_exists
          path: $.summary.items
        - type: jsonpath_not_exists
          path: $.error
      agent_context:
        include_prompt: true
        include_tool_sequence: true
        include_tool_inputs: true
        include_tool_outputs: true
        tool_output_options:
          tools: [search_orders]
          max_chars_per_output: 2000
      agent_assertions:
        - label: Complete answer
          prompt: Confirm that the final answer addresses the request and reports the order ids that search_orders returned.
      resource_constraints:
        required_resources: ["docs://orders/search-guide.md"]
        forbidden_resources: [{ uri: "docs://orders/internal.md", server: orders-api }]
      skill_constraints:
        required_skills: [{ uri: "skill://order-search/SKILL.md", server: orders-api }]
        forbidden_skills: ["skill://order-admin/SKILL.md"]
    extract:
      - name: item_count
        from: final_text
        regex: 'Found (?<value>[0-9]+) items'
```

## Auth Pattern Examples

### Bearer

```yaml
mcp_servers:
  - id: my-server
    transport: http
    url: https://api.example.com/mcp
    auth:
      type: bearer
      env: MY_SERVER_TOKEN
```

### OAuth Client Credentials

```yaml
mcp_servers:
  - id: my-server
    transport: http
    url: https://api.example.com/mcp
    auth:
      type: oauth_client_credentials
      token_url: https://auth.example.com/oauth/token
      client_id_env: MCP_CLIENT_ID
      client_secret_env: MCP_CLIENT_SECRET
      scope: mcp.read
```

### OAuth Authorization Code

```yaml
mcp_servers:
  - id: my-server
    transport: http
    url: https://api.example.com/mcp
    auth:
      type: oauth_authorization_code
      client_id: my-client-id
      redirect_url: http://127.0.0.1:8787/api/oauth-debugger/sessions/<session-id>/callback
      scope: openid profile
```

## Suite / Folder Organization

Config files placed in subfolders automatically derive a **suite path** from their folder hierarchy. For example, a file at `mcplab/evals/search/relevance.yaml` belongs to the `search` suite. This suite path is stored with the run results and is used to group and filter runs in the UI and MCP tools.

Organize configs in subfolders by product area, feature, or risk tier to make suite-level filtering and batch execution meaningful.

## Schema-Driven Authoring Order

1. Add one working `agents` entry.
2. Add one working `scenarios` entry with `servers`, `mcp_servers`, and `prompt`.
3. Run once with `mcplab run -c ...`.
4. Add optional `eval` and `extract` once baseline passes.
5. Add more agents/scenarios incrementally.

## Cross-Reference Checklist

1. Every inline `scenario.agent` exists in loaded agents (config and library).
2. Every scenario has at least one `servers` label and one reachable MCP server path.
3. Every scenario `id` is unique.
4. `auth` matches exactly one schema shape.
5. Numeric fields remain within schema bounds.
6. `extract[*].from` is `final_text`.

## Preflight Env Checklist

1. Provider credentials:
   - `anthropic` -> `ANTHROPIC_API_KEY`
   - `openai` -> `OPENAI_API_KEY`
   - `azure_openai` -> `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_API_KEY`, `AZURE_OPENAI_DEPLOYMENT`
2. Server auth credentials:
   - `bearer` -> variable named by `auth.env`
   - `oauth_client_credentials` -> vars named by `client_id_env` and `client_secret_env`
3. Endpoint sanity:
   - `mcp_servers[].url` is reachable and points to MCP HTTP endpoint
   - `auth.token_url` is reachable for OAuth flows
