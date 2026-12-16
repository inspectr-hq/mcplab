# MCPLab 🧪

> **Test, debug and evaluate Model Context Protocol servers with LLMs**

Test how well LLM agents use your MCP tools, compare different models, and track quality over time with automated testing and detailed reports.

<p align="left">
  <a href="https://www.npmjs.com/package/@inspectr/mcplab"><img src="https://img.shields.io/npm/v/@inspectr/mcplab" alt="Latest Stable Version"></a>
  <a href="https://www.npmjs.com/package/@inspectr/mcplab"><img src="https://img.shields.io/npm/dw/@inspectr/mcplab" alt="Weekly Downloads"></a>
  <a href="https://www.npmjs.com/package/@inspectr/mcplab"><img src="https://img.shields.io/npm/dt/@inspectr/mcplab" alt="Total Downloads"></a>
</p>

---

## What is MCPLab?

MCPLab is a testing and evaluation framework for [MCP servers](https://modelcontextprotocol.io). It helps you:

- **Validate** that LLM agents correctly use your MCP tools
- **Compare** different LLMs (Claude, GPT-4, etc.) on the same tasks
- **Track** tool usage patterns, success rates, and performance metrics
- **Automate** quality assurance in CI/CD pipelines
- **Debug** agent behavior with detailed execution traces

Perfect for MCP server developers who want to ensure their tools work reliably across different AI models.

[![MCPLab](https://mcplab.inspectr.dev/screenshots/evaluation-results-assistance.png)](https://mcplab.inspectr.dev/)

Visit [mcplab.inspectr.dev](https://mcplab.inspectr.dev/) to learn more.

### Browser evaluations with Rover

[MCPLab Rover](https://github.com/inspectr-hq/mcplab-rover) is the browser extension for running scenarios in Claude, ChatGPT, and learned browser providers. MCPLab owns the evaluation queue, assertions, and results. Rover submits prompts in the chat page and returns completed responses for evaluation.

**Set up your first browser agent:**

1. Start the local app with `npx @inspectr/mcplab app --open`.
2. [Download Rover](https://github.com/inspectr-hq/mcplab-rover/releases/latest), unzip it, and load the folder through **Load unpacked** in `chrome://extensions` with **Developer mode** enabled.
3. In MCPLab, open **Agents → Browser → Add Agent**. Select the Claude or ChatGPT provider, enter the chat URL, and save.
4. Open that chat page, sign in, and click the Rover toolbar icon. Its default MCPLab endpoint is `http://127.0.0.1:8787`; use Rover's settings if your app uses another loopback port.
5. In **Run Evaluation**, select your config, scenarios, and browser agent. Choose the **Conversation behavior**, then start the run. Work waits until Rover is available on the matching provider. Review the captured responses and checks in MCPLab's results.

Claude and ChatGPT are built-in **provider profiles**, available even when Rover is disconnected. A profile defines how Rover interacts with the page; a saved **browser agent** makes that provider selectable for evaluations. Connecting Rover does not automatically create agents, and there is currently no setting to hide the built-in profiles.

**Learn another provider:** Open its chat page, start learning in Rover's **Learn** tab, type and send one message, and wait for its response. Review the detected composer, submission, response, and completion signals. If Rover finds a New Chat action, open a new conversation on the provider page to confirm it before saving with that capability. **Improve with MCPLab AI** uses the configured Evaluation Judge to refine the profile; Rover still validates the proposal before saving. Saving a new learned provider also creates its browser agent in MCPLab.

**Save without New Chat support** omits that action from the profile. To run that agent, select **Continue the same conversation** in MCPLab. Runs that request a new conversation require New Chat support. **Use agent default** starts a new conversation before the run and uses the agent's setting between scenarios.

Browser agents run through Rover in app mode. They use your signed-in browser session instead of an LLM API key, and cannot serve as the Evaluation Judge. API keys are still needed for any API-based judge or assistant you choose. Browser-only capture does not observe MCP tool calls, so tool-dependent checks are `not_evaluated`; a run with passing evaluated checks and unavailable checks is `incomplete`.

See the [Rover Browser Agents guide](https://mcplab.inspectr.dev/docs/app/rover/) for more detail.

---

## ✨ Features

### Core Capabilities
- **HTTP SSE Transport** - Test MCP servers over Streamable HTTP
- **Multi-LLM Support** - OpenAI, Anthropic Claude, Azure OpenAI, Azure Foundry
- **Browser Agents** - Run evaluations in browser chats through the MCPLab Rover extension
- **Rich Assertions** - Validate tool usage, sequences, and response content
- **Judge Agent Checks** - Semantic validation using an LLM judge for fuzzy, natural-language assertions
- **Variance Testing** - Run multiple iterations to measure stability
- **Detailed Traces** - JSONL logs of every tool call and LLM response

### Analysis & Reporting
- **Trend Analysis** - Track pass rates and performance over time
- **LLM Comparison** - Built-in tools to compare agent behavior
- **Multiple Outputs** - HTML report, JSON results, Markdown summary, JSONL trace
- **Custom Metrics** - Extract values and track domain-specific KPIs
- **Markdown Reports** - Store and browse custom analysis notes alongside runs

### AI-Powered Tools (App Mode)
- **Scenario Assistant** - AI chat to help design and refine eval scenarios
- **Result Assistant** - AI chat to analyze and explain completed run results
- **MCP Tool Analysis** - Automated review of MCP tool quality and safety
- **Judge Agent Checks** - Configure a judge LLM alongside your deterministic checks

### Developer Experience
- **Watch Mode** - Auto-rerun tests when configs change
- **YAML Configuration** - Declarative, version-controllable eval specs
- **Interactive Reports** - Self-contained HTML with filtering and drill-down
- **Multi-Agent Testing** - Compare LLMs with a single CLI flag
- **Scenario Isolation** - Run specific tests or full suites

---

## 🚀 Quick Start

### 1. Install

```bash
npx @inspectr/mcplab --help
```

Or install globally:

```bash
npm install -g @inspectr/mcplab
```

### 2. Set up environment

```bash
cp .env.example .env
# Edit .env and add your API keys:
# ANTHROPIC_API_KEY=sk-ant-...
# OPENAI_API_KEY=sk-...
```

Add your API keys to `.env`. See [Environment Variables](#-environment-variables) for full examples.

### 3. Run your first evaluation

```bash
# Run the app (frontend + local API bridge)
npx @inspectr/mcplab app --open

# Run an evaluation from a config file
npx @inspectr/mcplab run -c mcplab/evals/eval.yaml

# View the results
open mcplab/results/evaluation-runs/$(ls -t mcplab/results/evaluation-runs | head -1)/report.html
```

### 4. Create your own test

Create `my-eval.yaml`:

```yaml
servers:
  - id: my-server
    transport: "http"
    url: "http://localhost:3000/mcp"

agents:
  - id: claude
    provider: "anthropic"
    model: "claude-haiku-4-5-20251001"
    temperature: 0
    max_tokens: 2048

scenarios:
  - id: "basic-test"
    servers: ["my-server"]
    prompt: "Use the available tools to complete this task..."
    eval:
      tool_constraints:
        required_tools: ["my_tool"]
      response_assertions:
        - type: "regex"
          pattern: "success|completed"
```

Run it:

```bash
mcplab run -c my-eval.yaml
```

---

## 📖 Configuration Guide

### Structure Overview

Add this at the top of your eval file for editor validation/autocomplete:

```yaml
# yaml-language-server: $schema=./config-schema.json
```

```yaml
servers:     # MCP servers to test against
  - id: local-server
    transport: "http"
    url: "http://localhost:3000/mcp"
  - ref: "shared-server"

agents:      # API or browser agents to use for testing
  - id: local-agent
    provider: "anthropic"
    model: "claude-sonnet-4-6"
  - ref: "claude-sonnet-46"

scenarios:   # Test scenarios to run
  - id: "basic-test"
    servers: ["local-server"]
    prompt: "..."
  - ref: "scn-shared-basic"
```

### Servers

Define MCP servers with connection details and authentication:

```yaml
servers:
  - id: my-server
    transport: "http"
    url: "https://api.example.com/mcp"
    auth:
      type: "bearer"
      token: ${MCP_TOKEN}        # env var reference
      # token: my-secret-token   # or direct value
```

**Authentication types:**

**Bearer Token:**
```yaml
auth:
  type: "bearer"
  token: ${MCP_TOKEN}        # env var reference
  # token: my-secret-token   # or direct value
```

**API Key:**
```yaml
auth:
  type: "api_key"
  header_name: "X-API-Key"     # optional, defaults to X-API-Key
  value: ${MY_API_KEY}
```

**OAuth Client Credentials:**
```yaml
auth:
  type: "oauth_client_credentials"
  token_url: "https://auth.example.com/token"
  client_id_env: "CLIENT_ID"
  client_secret_env: "CLIENT_SECRET"
  scope: "read:data"              # Optional
  audience: "https://api.example.com"  # Optional
```

### Agents

Configure API-based LLM agents or browser agents with provider-specific settings:

**Anthropic (Claude):**
```yaml
agents:
  - id: claude-sonnet
    provider: "anthropic"
    model: "claude-sonnet-4-6"
    temperature: 0
    max_tokens: 2048
    system: "You are a helpful assistant."
```

**OpenAI (ChatGPT):**
```yaml
agents:
  - id: gpt-4
    provider: "openai"
    model: "gpt-4o-mini"
    temperature: 0
    max_tokens: 2048
    system: "You are a helpful assistant."
```

**Azure OpenAI (legacy):**
```yaml
agents:
  - id: azure-gpt
    provider: "azure_openai"
    model: "gpt-4o"  # Deployment name
    temperature: 0
    max_tokens: 2048
    system: "You are a helpful assistant."
```

The legacy Azure OpenAI provider uses `AZURE_OPENAI_DEPLOYMENT` at runtime. Existing configurations retain this behavior.

**Azure Foundry:**

```yaml
agents:
  - id: foundry-agent
    provider: azure_foundry
    model: my-chat-deployment
    max_tokens: 2048
```

Each Foundry agent uses its own `model` value as the deployment name. Configure `AZURE_FOUNDRY_ENDPOINT` with the resource endpoint, such as `https://your-resource.services.ai.azure.com`, and `AZURE_FOUNDRY_API_KEY` on the backend. If the dedicated key is absent, MCPLab uses `AZURE_OPENAI_API_KEY`; that key must belong to the same resource. The endpoint remains explicit. Restart MCPLab after changing environment variables.

In **Libraries → Agents**, choose **Azure Foundry**, enter the deployment name, and save. **Test Connection** sends a small inference request using the current provider and deployment, even before saving a new agent. It uses a 30-second timeout and clears or cancels the test when the draft changes. Success confirms basic inference access; it does not establish support for every tool or structured-output capability.

Optional `AZURE_FOUNDRY_DEPLOYMENTS` contains comma-separated deployment suggestions. **Load configured deployments** reads this backend environment variable and does not query Azure. Manual entry works without suggestions. Foundry agents can be selected for evaluation runs, assistants, or the Evaluation Judge. Decision Engine deployment and threshold settings remain independent.

V1 supports API-key authentication and deployments compatible with Foundry's `/openai/v1/chat/completions` API through the existing OpenAI SDK. Microsoft-Decision-1 uses the separate Decision Engine setting. Entra authentication, Responses API, and native Anthropic endpoints are outside this integration. See [Microsoft's v1 API documentation](https://learn.microsoft.com/en-us/azure/foundry/openai/api-version-lifecycle).

**Browser agents (Rover):**

Define a reusable browser agent in `mcplab/agents.yaml`:

```yaml
chatgpt-browser:
  name: ChatGPT browser
  type: browser
  provider: chatgpt-com
  url: https://chatgpt.com/
  new_conversation_between_scenarios: true
```

Reference it from an evaluation config:

```yaml
agents:
  - ref: chatgpt-browser
```

Use `claude` for Claude, `chatgpt-com` for ChatGPT, or the id of a learned provider. Browser agents use `url` instead of an API `model`. Select them in **Run Evaluation** in the app and run them through Rover. The agent's `new_conversation_between_scenarios` setting is used when **Conversation behavior** is **Use agent default**; the run can override it.

**Required environment variables for API-based LLM agents:**
- Anthropic: `ANTHROPIC_API_KEY`
- OpenAI: `OPENAI_API_KEY`
- Azure: `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_API_KEY`, `AZURE_OPENAI_DEPLOYMENT`
- Azure Foundry: `AZURE_FOUNDRY_ENDPOINT`, `AZURE_FOUNDRY_API_KEY` (or `AZURE_OPENAI_API_KEY` for the same resource)

### Scenarios

Define test scenarios with prompts and evaluation criteria:

```yaml
scenarios:
  - id: "search-and-analyze"
    servers: ["my-server"]
    prompt: |
      Search for items matching criteria X,
      then analyze the results and provide insights.

    eval:
      # Validate tool usage
      tool_constraints:
        required_tools: ["search", "analyze"]
        forbidden_tools: ["delete"]

      # Validate resource and skill reads
      resource_constraints:
        required_resources: ["skill://issue-triage/routing.md"]
      skill_constraints:
        required_skills:
          - uri: "skill://issue-triage/SKILL.md"
            server: "issue-tracker"

      # Validate tool order
      tool_sequence: ["search", "analyze"]

      # Validate response content
      response_assertions:
        - type: "contains"
          value: "found"
        - type: "not_contains"
          value: "error"
        - type: "regex"
          pattern: "found \\d+ items"
        - type: "jsonpath"
          path: "$.summary.count"
          equals: 10
        - type: "jsonpath_exists"
          path: "$.summary.items"

    # Semantic checks via LLM judge
    agent_assertions:
      - label: "response mentions a time range"
        prompt: "Does the response include a valid time range (e.g. start and end date)?"
      - label: "no error messages in response"
        prompt: "Is the response free of error messages or failure indicators?"

    # Optional: give the judge extra context
    agent_context:
      include_prompt: true           # send the scenario prompt to the judge
      include_tool_sequence: true    # send the list of tools called
      include_tool_outputs: true     # send what the tools returned (bounded)
      tool_output_options:
        tools: [search_items]        # only these tools' results; omit for all tools

    # Extract metrics
    extract:
      - name: "item_count"
        from: "final_text"
        regex: "found (?<value>\\d+) items"

run_defaults:
  selected_agents:
    - claude-sonnet
```

**Evaluation options:**

- **`tool_constraints`** - Which tools must/must not be used
  - `required_tools`: Tools that must be called
  - `forbidden_tools`: Tools that must not be called

- **`resource_constraints`** - Which MCP resources must/must not be read
  - `required_resources`: Resources the agent must read successfully (listing does not count)
  - `forbidden_resources`: Resources the agent must not request to read
  - Entries are an exact URI string, or `{ uri, server }` to require a specific server. An unqualified URI matches any server selected for the scenario.

- **`skill_constraints`** - Which skills' instructions must/must not be read
  - `required_skills`: `SKILL.md` URIs (for example `skill://issue-triage/SKILL.md`) the agent must read with nonempty text
  - `forbidden_skills`: `SKILL.md` URIs the agent must not request to read
  - Entries accept the same `{ uri, server }` form. MCPLab offers the agent read-only resource actions only in scenarios that declare one of these checks. When an execution source cannot observe resource reads (for example browser runs), the checks are `not_evaluated` and do not affect the run outcome, like tool checks.

- **`tool_sequence`** - Ordered tool list that must appear in the run in the same order
  - Example: `["search", "analyze"]` passes when the run contains `search` before `analyze`, even if other tools happen in between

- **`response_assertions`** - Validate the final response
  - `contains`: Final text must include a literal substring (case-insensitive)
  - `not_contains`: Final text must not include a literal substring (case-insensitive)
  - `starts_with`: Final text must start with a literal substring (case-insensitive)
  - `ends_with`: Final text must end with a literal substring (case-insensitive)
  - `equals`: Final text must exactly equal a literal string (case-insensitive)
  - `regex`: Pattern matching on response text
  - `jsonpath`: Query and validate JSON responses (with optional `equals`)
  - `jsonpath_exists`: JSONPath must resolve at least one value
  - `jsonpath_not_exists`: JSONPath must resolve no values

- **`agent_assertions`** - Semantic checks evaluated by an LLM judge
  - Each assertion has a `label` and a freeform `prompt` describing what to verify
  - All checks in a scenario are batched into a single judge request
  - Requires a default evaluation judge configured in workspace settings

- **`agent_context`** - Optional extra context sent to the judge alongside each check
  - `include_prompt`: sends the original scenario prompt to the judge
  - `include_tool_sequence`: sends the list of tool names called during the run
  - `include_tool_inputs`: sends called tool names and arguments to the judge
  - `include_tool_outputs`: sends the results of called tools, so checks can verify ids, errors or paging (defaults off)
  - `tool_output_options`: selects and bounds those results
    - `tools`: allowlist of tool names; empty or omitted means all tools
    - `exclude_tools`: tools whose results are never sent, such as long documentation reads
    - `max_chars_per_output`: cut each result to this length and mark it truncated (default 4,000)
    - `max_chars_total`: budget for everything sent for tool outputs, at least 50 (default 30,000); results that do not fit are listed as omitted
    - `prefer`: `structured` (default) or `text` content; falls back to the other format when empty
    - `include_errors`: `always` (default, errors are kept first), `if_space` or `never`
  - The context is shared by every Judge check in the scenario, so each check sees the same selected outputs.
  - Tool inputs and outputs are enabled independently. Selecting output tools does not send their arguments.
  - When output evidence is clipped, missing, or over budget, the Decision Engine is skipped for that batch and the conversational judge handles it so it can return an inconclusive verdict.

- **`extract`** - Extract metrics from responses
  - Capture values using regex named groups: `(?<value>...)`

---

### Optional Decision Engine

In **Settings**, configure an **Evaluation Judge**, then select a **Decision Engine** beside it. Decision engines evaluate semantic `agent_assertions` on the completed answers of API and browser agents. They do not run scenarios or replace conversational assistants.

Supported providers:

| Provider | Default model | Backend configuration |
| --- | --- | --- |
| OpenAI Decisions | `gpt-6-luna` | `OPENAI_API_KEY` |
| Cloudflare Clef | `clef-flash` | `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_AUTH_TOKEN` |
| TypeSafe Jev | `jev-1.13.0` | `TYPESAFE_API_KEY` |
| Ollama | `clef-flash` | Server URL, default `http://localhost:11434`; no API key |
| Azure Foundry | `Microsoft-Decision-1` (deployment name) | `AZURE_FOUNDRY_ENDPOINT`, `AZURE_FOUNDRY_API_KEY` (or `AZURE_OPENAI_API_KEY` for the same resource) |

For Azure Foundry, deploy Microsoft-Decision-1 and select **Azure Foundry** in Settings. Enter your actual **Deployment name**, which can differ from the model name. Set these variables in the backend's environment or `.env`, then restart MCPLab:

```env
AZURE_FOUNDRY_ENDPOINT=https://your-resource.services.ai.azure.com
AZURE_FOUNDRY_API_KEY=your-foundry-api-key
```

Use the Foundry **resource endpoint**. If you copy the deployment Target URI and it ends in `/models`, MCPLab removes that suffix before appending `/providers/microsoft/v1/systemone`. Requests authenticate with the `api-key` header. The dedicated key takes precedence; when absent, MCPLab uses `AZURE_OPENAI_API_KEY` for the same resource. The Foundry endpoint remains explicit, and the decision deployment is separate from conversational agents. This integration supports API keys; it does not acquire Microsoft Entra tokens. See [Microsoft's Decision API documentation](https://learn.microsoft.com/azure/foundry/foundry-models/how-to/use-foundry-models-microsoft-decision).

For Ollama, run `ollama pull clef-flash` yourself to install the default model. MCPLab calls the server's `/v1/systemone` endpoint from its backend. The server URL must be reachable from the machine running MCPLab. Other decision models, including `clef`, `nimble`, and `tev1`, can be selected by model name. MCPLab does not download models automatically. Clef and Clef Flash require Ollama 0.35.1 or later; Tev1 decision support requires 0.35 or later. Use Ollama 0.35.1 or later for the broadest compatibility.

The **Ollama model name** field is editable. Enter the exact installed model name and tag from `ollama list`, such as `tev1:4b` after running `ollama pull tev1:4b`, or `tev1:0.8b` for the smaller variant. Suggestions are examples, not a list of installed models. See the [Ollama decision documentation](https://docs.ollama.com/capabilities/decision) and [Tev1 model reference](https://ollama.com/library/tev1).

Set **Pass probability threshold** and **Fail probability threshold**, then click **Save Decision Engine**. Both refer to the probability that the answer satisfies a semantic assertion. By default, probabilities at or above `0.9` pass, probabilities at or below `0.1` fail, and probabilities between them use the Evaluation Judge. The settings must satisfy `0 ≤ failThreshold < passThreshold ≤ 1`. These are routing thresholds, not guarantees of correctness; check them against reviewed examples from your own scenarios.

Use **Test connection** to check the current provider, model, and Ollama URL before saving. MCPLab sends one small synthetic decision request using backend credentials and reports success or failure, including missing credentials. The test does not save settings or call the Evaluation Judge. Any valid probability counts as a successful connection; thresholds do not determine connection success. Hosted requests use a 10-second timeout, and Ollama uses 120 seconds. Changing the form clears the test result and cancels any pending test.

A valid LLM Evaluation Judge remains required as backup. Missing credentials, unavailable engines/models, invalid responses, and uncertain decisions fall back to that judge. Clear decision failures remain failures. Cancelling an evaluation stops pending evaluation requests. Ollama decisions run on your configured server, but judge fallback can send the answer to a hosted provider if that is how your judge is configured.

Turn **Use Decision Engine** off and click **Save Decision Engine** to use the LLM judge while keeping the provider, model, URL, and thresholds. Turn it back on and save to resume decision evaluation. **Test connection** remains available while off and sends an explicit test request. Existing configurations without an `enabled` flag remain on. Choosing **None** and saving clears the configuration instead.

Workspace settings are shared by CLI runs, queued app runs, Rover/live evaluations, and immediate MCP runs. They are stored in `mcplab/.mcplab-app-settings.yaml` (or the configured library directory).

Set **Default Evaluation Agent** on the Settings page to let evaluations without agents inherit an LLM library agent. The shared default must be an LLM agent so it works across the CLI, app, and immediate MCP runs. Browser agents remain available through explicit selections in the app's Rover queue. The evaluation's Agents tab shows the inherited agent, and the Run Evaluation page preselects it. Run selection takes precedence over evaluation defaults, then evaluation agents, then the workspace default. Evaluation defaults must name agents declared in that evaluation; invalid defaults produce an error. If no agents are available, the run requires an agent selection. Queued runs retain their selected agents and agent configurations even if the workspace default changes. The evaluation YAML is left unchanged.

```yaml
default_evaluation_agent_name: my-agent
```

Semantic evaluation settings use the same file:

```yaml
evaluation_judge_agent_name: my-judge
evaluation_decision:
  enabled: true
  provider: ollama
  model: clef-flash
  baseUrl: http://localhost:11434
  passThreshold: 0.9
  failThreshold: 0.1
```

In result details, checks decided by the engine show their assertion prompt alongside the decision probability, thresholds, model, and final evaluator. Checks evaluated by the judge retain the judge's explanation and fallback information where applicable. Required tools, tool sequences, and other deterministic assertions continue to use their existing checks. Browser captures still cannot establish tool use when telemetry is unavailable.

## 🔑 Environment Variables

Add your LLM Agent API keys to `.env` for each provider you want to use:

**Anthropic (Claude models):**
```env
# -----------------------------------------------------------------------------
# Anthropic Configuration
# -----------------------------------------------------------------------------
# Required for testing Claude models (claude-haiku-4, claude-sonnet-4)

ANTHROPIC_API_KEY=sk-ant-api03-XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX
```

**Azure OpenAI (GPT models):**
```env
# -----------------------------------------------------------------------------
# Azure OpenAI Configuration
# -----------------------------------------------------------------------------
# Required for testing GPT models (gpt-4o-mini, gpt-4o, etc.)

AZURE_OPENAI_API_KEY=XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX
AZURE_OPENAI_ENDPOINT=https://your-resource.openai.azure.com
AZURE_OPENAI_DEPLOYMENT="gpt-5.2-chat"
AZURE_OPENAI_API_VERSION="2025-04-01-preview"
```

**OpenAI:**
```env
# -----------------------------------------------------------------------------
# OpenAI Configuration
# -----------------------------------------------------------------------------
OPENAI_API_KEY=sk-XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX
```

**LangSmith evaluation traces (optional):**
```env
LANGSMITH_TRACING=true
LANGSMITH_API_KEY=lsv2_XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX
LANGSMITH_PROJECT=mcplab
# Optional for regional or self-hosted deployments
LANGSMITH_ENDPOINT=https://api.smith.langchain.com
# Optional when the API key is linked to multiple workspaces
LANGSMITH_WORKSPACE_ID=
```

When enabled, MCPLab sends each evaluation scenario to LangSmith as a parent trace with nested LLM and MCP tool spans. Prompts, model messages, tool inputs, and tool results are included. LangSmith delivery is best-effort; local `trace.jsonl` and `results.json` remain authoritative. Set `LANGSMITH_ENDPOINT` to the endpoint for your regional or self-hosted LangSmith instance when needed.

After a run completes, MCPLab prints direct LangSmith trace links in the CLI, includes them in `summary.md` and `results.json`, and exposes them from the Results page.

**Langfuse evaluation traces (optional):**

```env
LANGFUSE_TRACING=true
LANGFUSE_PUBLIC_KEY=pk-lf_...
LANGFUSE_SECRET_KEY=sk-lf_...
LANGFUSE_BASE_URL=https://cloud.langfuse.com
```

Set `LANGFUSE_BASE_URL` to your Langfuse Cloud region or self-hosted instance. MCPLab exports scenario, LLM generation, and MCP tool traces. Delivery is best-effort, while local run artifacts remain authoritative. Trace links appear in CLI output, `summary.md`, `results.json`, and the Results page.

---

## 💡 Usage Examples

### Basic Usage

```bash
# Run all scenarios
mcplab run -c mcplab/evals/eval.yaml

# Interactive mode (choose config + agents)
mcplab run --interactive

# Run specific scenario
mcplab run -c mcplab/evals/eval.yaml -s basic-test

# Run with variance testing (5 iterations)
mcplab run -c mcplab/evals/eval.yaml -n 5

# Runtime MCP server override for all selected scenarios
mcplab run -c mcplab/evals/eval.yaml --servers kpi-api-stage

# Runtime per-scenario override (wins over --servers)
mcplab run -c mcplab/evals/eval.yaml \
  --servers kpi-api-stage \
  --server-override add-calculations=kpi-api-dev
```

Compare server sets in one evaluation result:

```bash
mcplab run -c mcplab/evals/eval.yaml -n 3 \
  --server-set "baseline=default" \
  --server-set "candidate=kpi-api-stage"
```

Each set runs separately; multiple server IDs inside a set are available together. `default` uses each scenario's configured servers. Server sets cannot be combined with the existing runtime override flags. Results retain the set identity, effective servers, and repetition count.

In **Run Evaluation**, choose **MCP Servers > Compare MCP servers**, select at least two servers, and review the execution count before running. Each selected test runs separately against each selected server. Per-test overrides are disabled in this mode. One result contains all selected scenarios, agents, and servers. Comparisons of multi-server sets remain available through the CLI, MCP tools, and API. In **Compare Evaluations**, choose **Compare by > MCP servers** and hold the agent constant, or compare agents while holding the server set constant.

Both MCP tools, `mcplab_run_eval` and `mcplab_queue_run`, accept runtime `servers` or `server_sets`. The app API accepts the same fields on `POST /api/runs`. For comparison:

```json
{
  "config_path": "eval.yaml",
  "scenario_id": "basic-test",
  "runs_per_scenario": 1,
  "server_sets": [
    { "id": "baseline" },
    { "id": "candidate", "servers": ["kpi-api-stage"] }
  ]
}
```

For a global override without comparison, use `"servers": ["kpi-api-stage"]`. Multiple servers in one list are available together. Omit `servers` inside a set to use scenario defaults. `servers` and `server_sets` are mutually exclusive; server sets also cannot be combined with per-scenario overrides. Queued browser comparisons start a fresh conversation for each set.

Saved result metadata records the server set identity and effective server bindings for reruns and comparisons.

Runtime override server refs are resolved against the effective server set (eval config + `mcplab/servers.yaml`) consistently across CLI, app-server API, and MCP tools.

### App Mode

Serve the web app and local API in one process:

```bash
mcplab app --open

# Interactive startup (host/port/paths prompt + summary)
mcplab app --interactive
```

Optional custom paths:

```bash
mcplab app --evals-dir mcplab/evals --runs-dir mcplab/results/evaluation-runs --port 8787 --open
```

Optional development mode (proxy frontend to Vite, keep API local):

```bash
mcplab app --dev
```

### Multi-LLM Testing

Compare how different LLMs perform on the same tasks:

```bash
# Test with multiple agents
mcplab run -c examples/eval.yaml \
  --agents claude-haiku,gpt-4o-mini,gpt-4o

# This runs each scenario with each agent automatically
# 3 scenarios × 3 agents = 9 tests

# Compare results
node scripts/compare-llm-results.mjs mcplab/results/evaluation-runs/LATEST/results.json
```

Output:
```
📊 LLM Performance Comparison

LLM              | Pass Rate | Avg Tools/Run | Avg Duration (ms)
-----------------|-----------|---------------|------------------
claude-haiku     |    100.0% |           2.5 |               850
gpt-4o-mini      |     88.9% |           2.8 |               950
gpt-4o           |     88.9% |           3.2 |              1200

💡 Key Insights
• Highest Pass Rate: claude-haiku (100.0%)
• Fastest: claude-haiku (850ms avg)
• Most Efficient: claude-haiku (2.5 tools/run)
```

### Watch Mode

Auto-rerun tests when config changes:

```bash
mcplab watch -c examples/eval.yaml

# With multi-agent testing
mcplab watch -c examples/eval.yaml \
  --agents claude-haiku,gpt-4o-mini
```

### Generate Reports

```bash
# Regenerate HTML report from previous run
mcplab report --input mcplab/results/evaluation-runs/20260206-212239

# Interactive run selection from recent runs
mcplab report --interactive
```

---

## 🤖 AI-Powered Features

These features are available through the web app (`mcplab app`).

### Scenario Assistant

An interactive AI chat that helps you design and refine evaluation scenarios. Given a scenario, it can suggest improvements to the prompt, evaluation rules, and extraction patterns, and can call your MCP server's tools directly to demonstrate expected behavior.

Open the app, navigate to an eval, and open the **Scenario Assistant** panel on any scenario.

### Result Assistant

An AI chat that analyzes completed evaluation runs. Ask it to explain failures, identify patterns across scenarios, or summarize what went wrong in a specific run. It has read-only access to run artifacts, traces, and results.

Open a run in the app and click **Result Assistant**.

### MCP Tool Analysis

Automated quality review of your MCP server's tools. Connects to your server, discovers all tools, and produces a report covering:

- Name and description quality
- Schema completeness
- Safety classification (read-like vs. potentially destructive)
- Sample call behavior (optional, runs real calls against your server)

Reports are saved to `mcplab/results/tool-analysis/` and viewable in the app.

Navigate to **Tool Analysis** in the app sidebar to start an analysis job.

### Markdown Reports

Store and browse custom analysis notes, comparison docs, or generated reports alongside your eval runs. Place `.md` files in `mcplab/reports/` and they become accessible in the app under **Reports**.

---

## 📚 Reusable configurations

Define servers, agents, and scenarios once and reuse them across multiple eval files.

```
mcplab/
├── servers.yaml       # Shared MCP server definitions
├── agents.yaml        # Shared API and browser agent definitions
├── browser-providers/ # Learned browser interaction profiles
└── scenarios/
    ├── scenario-a.yaml
    └── scenario-b.yaml
```

Reference library items in eval configs:

```yaml
servers:
  - ref: "my-server"          # from servers.yaml
agents:
  - ref: "claude-sonnet"      # from agents.yaml
scenarios:
  - ref: "scenario-a"         # from scenarios/scenario-a.yaml
```

Libraries can be managed through the app's **Libraries** page.

---

## 📂 Output Structure

Each evaluation run creates a timestamped directory:

```
mcplab/results/evaluation-runs/20260206-212239/
├── trace.jsonl        # Detailed execution log (every tool call, LLM response)
├── results.json       # Structured results (pass/fail, metrics, aggregates)
├── summary.md         # Human-readable summary table
└── report.html        # Interactive HTML report (self-contained)
```

Other output directories:

```
mcplab/
├── evals/                          # Eval definition YAML files
├── results/
│   ├── evaluation-runs/            # Run artifacts
│   └── tool-analysis/              # Saved tool analysis reports
├── reports/                        # Custom markdown reports
├── servers.yaml                    # Library: shared server definitions
├── agents.yaml                     # Library: shared API and browser agents
├── browser-providers/              # Library: learned browser provider profiles
└── scenarios/                      # Library: shared scenario files
```

### Trace Format (JSONL)

```jsonl
{"type":"run_started","run_id":"...","ts":"2026-02-06T20:03:54.585Z"}
{"type":"scenario_started","scenario_id":"search-tags","agent":"claude-haiku","ts":"..."}
{"type":"llm_request","messages_summary":"user:Search for tags...","ts":"..."}
{"type":"llm_response","raw_or_summary":"tool_calls:search_tags","ts":"..."}
{"type":"tool_call","server":"demo","tool":"search_tags","args":{...},"ts_start":"..."}
{"type":"tool_result","server":"demo","tool":"search_tags","ok":true,"result_summary":"...","ts_end":"...","duration_ms":1114}
{"type":"final_answer","text":"Found 42 tags matching...","ts":"..."}
{"type":"scenario_finished","scenario_id":"search-tags","pass":true,"metrics":{...},"ts":"..."}
```

### Results Format (JSON)

```json
{
  "metadata": {
    "run_id": "20260206-212239",
    "timestamp": "2026-02-06T20:22:39.000Z",
    "config_hash": "abc123...",
    "git_commit": "def456..."
  },
  "summary": {
    "total_scenarios": 8,
    "total_runs": 8,
    "pass_rate": 1.0,
    "avg_tool_calls_per_run": 2.5,
    "avg_tool_latency_ms": 950
  },
  "scenarios": [...]
}
```

---

## 🎓 Real-World Examples

### Example 1: Weather MCP Server

Test a weather data MCP server:

```bash
# Run comprehensive test suite (9 scenarios)
mcplab run -c examples/eval-weather-comprehensive.yaml

# Test a specific scenario
mcplab run -c examples/eval-weather-comprehensive.yaml \
  -s forecast-accuracy

# Compare Claude vs GPT-4 on all scenarios
mcplab run -c examples/eval-weather-simple.yaml \
  --agents claude-haiku,gpt-4o-mini
```

**Included scenarios:**
- Current conditions lookup
- Multi-day forecast retrieval
- Location search and resolution
- Severe weather alerts
- Historical data queries
- Unit conversion (metric/imperial)

### Example 2: Multi-Agent Comparison

Create `multi-agent-eval.yaml` with one agent defined:

```yaml
agents:
  - id: claude-haiku
    provider: anthropic
    model: claude-haiku-4-5-20251001
  - id: gpt-4o-mini
    provider: openai
    model: gpt-4o-mini
  - id: gpt-4o
    provider: openai
    model: gpt-4o

scenarios:
  - id: "complex-task"
    prompt: "..."

run_defaults:
  selected_agents:
    - claude-haiku
```

Run with all agents:

```bash
mcplab run -c multi-agent-eval.yaml \
  --agents claude-haiku,gpt-4o-mini,gpt-4o \
  -n 5

# 1 scenario × 3 agents × 5 runs = 15 tests
```

### Example 3: CI/CD Integration

Add to `.github/workflows/mcp-eval.yml`:

```yaml
name: MCP Evaluation

on: [push, pull_request]

jobs:
  evaluate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '22'

      - run: npm install
      - run: npm run build

      - name: Run evaluations
        run: mcplab run -c examples/eval.yaml -n 3
        env:
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
          OPENAI_API_KEY: ${{ secrets.OPENAI_API_KEY }}

      - name: Upload results
        uses: actions/upload-artifact@v4
        with:
          name: evaluation-results
          path: mcplab/results/evaluation-runs/
```

---

## 🛠️ Advanced Features

### Custom Analysis Scripts

Analyze results with custom logic:

```javascript
// my-analysis.mjs
import { readFileSync } from 'fs';

const results = JSON.parse(readFileSync('mcplab/results/evaluation-runs/LATEST/results.json'));

// Calculate custom metrics
for (const scenario of results.scenarios) {
  const efficiency = scenario.pass_rate / scenario.runs[0].tool_call_count;
  console.log(`${scenario.scenario_id}: ${efficiency.toFixed(2)} success/tool`);
}
```

### Generate Multi-LLM Configs

Auto-generate multi-agent configs:

```bash
# Creates eval-weather-multi-llm.yaml
node scripts/generate-multi-llm-config.mjs examples/eval-weather.yaml
```

### Compare LLM Performance

Built-in comparison script:

```bash
node scripts/compare-llm-results.mjs mcplab/results/evaluation-runs/20260206-212239/results.json
```

Shows:
- Pass rates by LLM
- Tool usage efficiency
- Response times
- Scenario-by-scenario breakdown

---

## 🔧 Development

### Project Structure

```
mcp-evaluation/
├── packages/
│   ├── cli/           # CLI tool (run, watch, report, app commands)
│   ├── app/           # Web frontend (React)
│   ├── core/          # Evaluation engine, agent adapters, MCP client
│   └── reporting/     # HTML report generation
├── examples/          # Example evaluation configs
├── scripts/           # Utility scripts (multi-LLM, comparison)
├── mcplab/results/    # Evaluation results + analysis (gitignored)
└── .claude/           # Claude Code skills (optional)
```

### Run in Development Mode

```bash
# Build all packages
npm run build

# Run CLI directly with tsx (no build needed)
npm run dev -- app --dev

# Or run just the frontend dev server
npm run app:dev:ui
```

### Run Tests

```bash
npm test
```

---

## 🤝 Contributing

Contributions welcome! Please:

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

---

## License

MIT License - see [LICENSE](LICENSE) for details.

---

## Acknowledgments

Built with:
- [Model Context Protocol SDK](https://github.com/modelcontextprotocol/sdk)
- [Anthropic SDK](https://github.com/anthropics/anthropic-sdk-typescript)
- [OpenAI SDK](https://github.com/openai/openai-node)

---

## Support

- [Issue Tracker](https://github.com/inspectr-hq/mcplab/issues)
- [Discussions](https://github.com/inspectr-hq/mcplab/discussions)
- [MCP Protocol](https://modelcontextprotocol.io)

---

<div align="center">

**⭐ Star this repo if you find it useful!**

Made with ❤️ by [Inspectr](https://inspectr.dev) for the MCP community

</div>
