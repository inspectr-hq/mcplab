# MCPLab MCP Server

MCP server that exposes MCPLab authoring and execution helpers for other LLM clients.

## Focus

- Generate MCPLab YAML entries for `servers`, `agents`, and especially `scenarios`
- Validate configs via `@inspectr/mcplab-core` (`loadConfig`, `selectScenarios`)
- Run evaluations and inspect run artifacts
- Provide scenario-authoring prompts for MCP-capable clients

## Run (Streamable HTTP)

```bash
npm run build -w @inspectr/mcplab-mcp-server
node packages/mcp-server/dist/index.js
```

Defaults:

- Host: `127.0.0.1`
- Port: `3011`
- MCP endpoint: `/mcp`

Override with `MCP_HOST`, `MCP_PORT`, and `MCP_PATH`.

## Minimal Manual-Test MCP Servers (Dev Only)

These tiny servers are useful for manual testing in MCP Lab (connectivity, auth, OAuth Debugger).
They live outside the published package code in:

- `/Users/tim.haselaars/Sites/mcp-evaluation/dev/mcp-test-servers`

### 1) Public (no auth)

```bash
npm run mcp:test:public
```

Defaults:
- Base URL: `http://127.0.0.1:3111`
- MCP endpoint: `/mcp`

### 2) Bearer-protected

```bash
MCP_TEST_BEARER_TOKEN=demo-bearer-token npm run mcp:test:bearer
```

Defaults:
- Base URL: `http://127.0.0.1:3112`
- MCP endpoint: `/mcp`
- Protected probe endpoint: `/probe`

### 3) OAuth mock (for OAuth Debugger)

```bash
npm run mcp:test:oauth-mock
```

Defaults:
- Base URL: `http://127.0.0.1:3113`
- MCP endpoint: `/mcp` (bearer-protected after token exchange)
- OAuth endpoints:
  - `/.well-known/oauth-protected-resource`
  - `/.well-known/oauth-authorization-server`
  - `/authorize`
  - `/token`
  - `/register` (DCR)
  - `/client-metadata.json` (CIMD)
  - `/probe` (protected resource probe)

Default pre-registered client:
- `client_id`: `mcplab-debugger`
- `client_secret`: `mcplab-debugger-secret`
- `redirect_url`: `http://localhost:6274/oauth/`
- `scope`: `openid profile mcp`

## Useful Tools

- `mcplab_create_test_case` — persist a reviewed Test Case YAML file under `mcplab/test-cases/`
- `mcplab_create_evaluation_config` — persist a normalized evaluation YAML file under `mcplab/evals/`, optionally in a nested folder
- `mcplab_generate_scenario_entry`
- `mcplab_validate_config`
- `mcplab_list_library`
- `mcplab_get_library_item`
- `mcplab_run_eval`
- `mcplab_results_search`
- `mcplab_results_context`
- `mcplab_results_index`
- `mcplab_read_run_artifact`


## Skills

The server ships the `mcplab-assistant` skill (from the repository's `skills/` folder) in two compatible ways:

- **Resources** (FastMCP layout): `skill://mcplab-assistant/SKILL.md`, every supporting file under `skill://mcplab-assistant/<path>`, and `skill://mcplab-assistant/_manifest` with each file's size and SHA-256. Any MCP client can list and read them with `resources/list` and `resources/read`.
- **Native discovery** ([MCP Skills extension, beta](https://skills.extensions.modelcontextprotocol.io/specification/beta/skills)): the server advertises `io.modelcontextprotocol/skills` under `capabilities.extensions` and answers `skills/list` and `skills/get`. Each entry carries the `SKILL.md` URI, its frontmatter, and every file's `uri`, `size` and `sha256:` digest; files are still read with `resources/read`. Request `_meta` is accepted but not required, so clients on the current protocol can discover skills too.

The `mcplab_list_skills` and `mcplab_get_skill` tools remain available for clients that only use tools.

## Runtime server selection

Both `mcplab_run_eval` (immediate execution) and `mcplab_queue_run` (app queue) accept `servers` to use MCP servers together, or `server_sets` to compare sets in one evaluation result:

```json
{
  "config_path": "eval.yaml",
  "scenario_id": "basic-test",
  "runs_per_scenario": 1,
  "server_sets": [
    { "id": "baseline" },
    { "id": "candidate", "servers": ["server-v2"] }
  ]
}
```

Omit `servers` inside a set to use scenario defaults. For an override without comparison, use `"servers": ["server-v2"]` instead of `server_sets`. These two options are mutually exclusive; server sets also cannot be combined with per-scenario overrides.
