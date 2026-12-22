# @inspectr/mcplab-core

## 1.33.0

### Minor Changes

- feat: add prompt caching and usage tracking
- feat: support environment variables fallback
- build: upgrade to TypeScript 7.1

### Patch Changes

- Deliver separate system instructions to OpenAI and Azure chat requests. Semantic judgments, tool analysis, and browser profile learning may produce different results because their instructions now reach the model.

## 1.32.0

### Minor Changes

- feat: Include tool output for Judge checks

## 1.31.0

### Minor Changes

- feat: Add resource/skill checks

## 1.30.1

### Patch Changes

- feat: retry after OAuth invalid token

## 1.30.0

### Minor Changes

- feat: list MCP skill, resources and prompts
- feat: Langfuse evaluation tracing

## 1.29.1

### Patch Changes

- chore: provide ordered evaluation yaml
- fix: omit empty evaluation lists from yaml

## 1.29.0

### Minor Changes

- feat: add tool output assertions

## 1.28.0

### Minor Changes

- feat: compare MCP server sets in evaluation runs
- feat: add inline scenario comparison to result details

## 1.27.0

### Minor Changes

- feat: Add check with OR for required tools
- feat: add autocomplete ToolNameInput
- feat: add evaluation agent fallback
- feat: add copy buttons to result traces
- fix: support nested eval config folders
- fix: broadcast task progress in queue

## 1.26.0

### Minor Changes

- feat: add Inspectr for MCP request inspection

## 1.25.0

### Minor Changes

- feat: LangGraph Scenario & Result Assistants
- feat: Improved Chat actions & UI
- feat: render assistant and report markdown with react-markdown

## 1.24.0

### Minor Changes

- feat: add decision (Jev, Ollama, Clef, Microsoft-Decision-1) semantic evaluation
- feat: add Azure Foundry LLM agents
- feat: add configuration of decision engine

## 1.23.0

### Minor Changes

- feat: Rover browser agent execution, provider profiles, queue lifecycle handling, and browser agent library tools.

## 1.22.2

### Patch Changes

- feat: persist evaluation descriptions
- fix: expose library servers in inline evaluation scenarios
- fix: refresh client credentials tokens per turn

## 1.22.1

### Patch Changes

- fix: refine MCP tool descriptions
- fix: resolve OAuth environment placeholders in app runtime
- fix: hide disabled LangSmith startup status

## 1.22.0

### Minor Changes

- feat: add MCP YAML creation tools
- feat: expose additional MCP discovery tools
- feat: add MCP tool for queuing APP runs
- feat: add MCP evaluation config read and update tools
- feat: add MCP test case read and update tools
- feat: add MCP app-link builder tool
- feat: add MCP evaluation-config listing tool
- feat: add MCP run-listing tool
- feat: add MCP trace-conversation discovery tool
- feat: expose MCP skill listing and reading tools
- fix: return 404 for stale MCP sessions

## 1.21.0

### Minor Changes

- feat: add MCP tool input assertions
- feat: add tool input regex assertions
- feat: show check pass fail counts
- feat: pass tool inputs to judge checks
- feat: add LangSmith trace integration

## 1.20.0

### Minor Changes

- feat: Tool sequence check

## 1.19.0

### Minor Changes

- feat: Attach files to test cases

## 1.18.1

### Patch Changes

- refactor: Remove legacy servers field from scenarios

## 1.18.0

### Minor Changes

- feat: Agent Judge checks
- feat: Batch Judge checks
- feat: Provide extra context for Judge checks
- fix: Dashboard show limited recent results
- fix: SharedWorker guard + fallback, onerror handler and port cleanup

## 1.17.0

### Minor Changes

- chore: Improve evaluation error handling
- fix: resolve server request headers before listing tools
- chore: Bump dependencies

## 1.16.0

### Minor Changes

- feat: Queue workers

## 1.15.0

### Minor Changes

- feat: Show run duration

## 1.14.0

### Minor Changes

- feat: Add global run-queue indicator
- feat: Cleanup failed runs on startup

## 1.13.0

### Minor Changes

- chore: Store tool_tokens_total in results metadata

## 1.12.0

### Minor Changes

- feat: Override MCP server at runtime
- refactor: Remove snapshot logic
- refactor: Remove auto-check logic

## 1.11.1

### Patch Changes

- feat: Cancel running prompt

## 1.11.0

### Minor Changes

- feat: Improve OAuth callback message
- fix: Extend debug info for OAuth Debug
- fix: Improve MCP title and annotation handling

## 1.10.0

### Minor Changes

- feat: Result CLI commands
- docs: Update docs
- mcp: Clean up tools and update MCP schemas

## 1.9.1

### Patch Changes

- feat: Show path and eval name in Queue and Results
- fix: Filter evals on levels

## 1.9.0

### Minor Changes

- feat: support referenced scenario overrides
- fix: add navigation for the eval configuration

## 1.8.0

### Minor Changes

- feat: include model name in run summaries
- feat: Stream assistant turn events
- feat: Show estimated tool token usage
- fix: Align date format elements
- fix: Show scenario name in compare

## 1.7.0

### Minor Changes

- feat: enhance handling of config paths and suite organization
- feat: add MCP server connection details
- feat: improve MCP tooling for the MCPLab
- feat: Add snippets for the result overview assistant
- feat: introduce cross-run Result Assistant for historical trend analysis
- feat: add MCP tools for run aggregation and regression comparison
- feat: enhance run comparison view with within-run mode and sticky headers
- feat: support batch config runs via directory path with --bail flag
- refactor: add log prefix for consistent CLI output in MCPLab app server

## 1.6.0

### Minor Changes

- feat: Extend response assertions
- feat: Oauth flow for scenario assistant session
- feat: Introduce OAuth session management
- feat: Show MCP server info on server detail page
- feat: Add prompt preview functionality for scenarios
- fix: Prevent reloading in the Library edit screens when Window focus changes
- fix: Improve OAuthDebugger sort OAuth servers alphabetically

## 1.5.0

### Minor Changes

- feat: OAuth Debuggerfeat: OAuth Debugger
- feat: Support OAuth login flow on run MCP evaluations
- feat: Support OAuth login flow on run MCP analysis
- feat: Run evaluations with --oauth-token <server=token>
- feat: improved OAuth setup UX (clearer flow controls, endpoint hints/tooltips, token auth method selection)

## 1.4.0

### Minor Changes

- feat: add analysis of title, outputSchema in tool analysis
- ux: Show tool annotations in tool analysis
- ux: Add "Run" button on Evalutations overview
- fix: Improved safety classification mechanism

## 1.3.0

### Minor Changes

- feat: allow eval runs to select all workspace agents

## 1.2.0

### Minor Changes

- release 1.2.0

## 1.1.0

### Minor Changes

- feat: Add eval run notes

## 1.0.0

### Major Changes

- release 1.0.0

## 0.8.0

### Minor Changes

- - feat: support batch tool call approvals
  - feat: Improved error handling of eval runs
  - feat: normalize tool names in eval rule suggestions
  - fix: correct fallback display logic for user prompts

## 0.7.0

### Minor Changes

- fix: adjust default maxTurns to 30
  fix: refine component styling

## 0.6.0

### Minor Changes

- fix: increase default maxTurns from 8 to 15

## 0.5.0

### Minor Changes

- chore: Add request ID tracking

## 0.4.0

### Minor Changes

- release 0.4.0

## 0.3.0

### Minor Changes

- release 0.3.0

## 0.2.0

### Minor Changes

- release 0.2.0

## 0.1.0

### Minor Changes

- release 0.1.0
