# @inspectr/mcplab

## 1.39.1

### Patch Changes

- fix: remove dialog slide animations
- chore: bump dependencies

## 1.39.0

### Minor Changes

- feat: add prompt caching and usage tracking
- feat: support environment variables fallback
- fix: include MCP skills in clean builds
- build: upgrade to TypeScript 7.1

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@1.33.0
  - @inspectr/mcplab-mcp-server@1.17.0
  - @inspectr/mcplab-reporting@1.6.2

## 1.38.1

### Patch Changes

- feat: display resource/skill in conversation trace
- feat: improve tool call JSON data in conversation trace

## 1.38.0

### Minor Changes

- feat: Include tool output for Judge checks
- fix: MCP analysis show multiline descriptions
- fix: Simplify configuring Resource/Skill check

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@1.32.0
  - @inspectr/mcplab-mcp-server@1.16.0
  - @inspectr/mcplab-reporting@1.6.1

## 1.37.0

### Minor Changes

- feat: Add resource/skill checks

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@1.31.0
  - @inspectr/mcplab-mcp-server@1.15.0
  - @inspectr/mcplab-reporting@1.6.0

## 1.36.1

### Patch Changes

- feat: retry after OAuth invalid token
- Updated dependencies
  - @inspectr/mcplab-core@1.30.1
  - @inspectr/mcplab-mcp-server@1.14.1
  - @inspectr/mcplab-reporting@1.5.4

## 1.36.0

### Minor Changes

- feat: list MCP skill, resources and prompts
- feat: Langfuse evaluation tracing
- feat: filter results by pass status
- feat: add run ID copy button
- chore: expand long tool descriptions
- chore: show scenario MCP servers above override toggle

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@1.30.0
  - @inspectr/mcplab-mcp-server@1.14.0
  - @inspectr/mcplab-reporting@1.5.3

## 1.35.2

### Patch Changes

- feat: make evaluation picker searchable
- feat: add optional JSON formatting for tool results
- feat: filter results by pass status
- feat: add run ID copy button
- chore: expand long tool descriptions
- chore: show scenario MCP servers per run
- fix: apply filters from evaluation results link
- fix: confirm queued runs with toast

## 1.35.1

### Patch Changes

- chore: provide ordered evaluation yaml
- fix: omit empty evaluation lists from yaml
- chore: bump dependencies
- chore: log MCP tool errors

- Updated dependencies
  - @inspectr/mcplab-core@1.29.1
  - @inspectr/mcplab-mcp-server@1.13.1
  - @inspectr/mcplab-reporting@1.5.2

## 1.35.0

### Minor Changes

- feat: add tool output assertions
- perf: load app routes on demand
- chore: Show check labels in assistant output
- chore: sort scenario server pills by name
- fix: ignore stale queue worker replays

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@1.29.0
  - @inspectr/mcplab-mcp-server@1.13.0
  - @inspectr/mcplab-reporting@1.5.1

## 1.34.0

### Minor Changes

- feat: compare MCP server sets in evaluation runs
- feat: add inline scenario comparison to result details

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@1.28.0
  - @inspectr/mcplab-mcp-server@1.12.0
  - @inspectr/mcplab-reporting@1.5.0

## 1.33.0

### Minor Changes

- feat: Add check with OR for required tools
- feat: add autocomplete ToolNameInput
- feat: add evaluation agent fallback
- feat: add copy buttons to result traces
- fix: support nested eval config folders
- fix: broadcast task progress in queue

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@1.27.0
  - @inspectr/mcplab-mcp-server@1.11.0
  - @inspectr/mcplab-reporting@1.4.0

## 1.32.0

### Minor Changes

- feat: add Inspectr for MCP request inspection

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@1.26.0
  - @inspectr/mcplab-mcp-server@1.10.2
  - @inspectr/mcplab-reporting@1.3.3

## 1.31.1

### Patch Changes

- fix: stop ResultDetail refetch loop caused by unstable assistant callbacks

## 1.31.0

### Minor Changes

- feat: LangGraph Scenario & Result Assistants
- feat: Improved Chat actions & UI
- feat: render assistant and report markdown with react-markdown

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@1.25.0
  - @inspectr/mcplab-mcp-server@1.10.1
  - @inspectr/mcplab-reporting@1.3.2

## 1.30.0

### Minor Changes

- feat: add decision (Jev, Ollama, Clef, Microsoft-Decision-1) semantic evaluation
- feat: add Azure Foundry LLM agents
- feat: add configuration of decision engine

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@1.24.0
  - @inspectr/mcplab-mcp-server@1.10.0
  - @inspectr/mcplab-reporting@1.3.1

## 1.29.0

### Minor Changes

- feat: Rover browser agent execution, provider profiles, queue lifecycle handling, and browser agent library tools.

### Patch Changes

- Updated dependencies
- Updated dependencies
  - @inspectr/mcplab-core@1.23.0
  - @inspectr/mcplab-mcp-server@1.9.0
  - @inspectr/mcplab-reporting@1.3.0

## 1.28.5

### Patch Changes

- fix: Result eval names clean-up

## 1.28.4

### Patch Changes

- feat: show MCP servers in evaluation results
- feat: show tokens on saved analysis results
- feat: add extended time filters
- style: fix results table columns width

## 1.28.3

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-mcp-server@1.8.3

## 1.28.2

### Patch Changes

- feat: persist evaluation descriptions
- fix: expose library servers in inline evaluation scenarios
- fix: update result after queued task is finished
- fix: refresh client credentials tokens per turn
- Updated dependencies
  - @inspectr/mcplab-core@1.22.2
  - @inspectr/mcplab-mcp-server@1.8.2
  - @inspectr/mcplab-reporting@1.2.4

## 1.28.1

### Patch Changes

- fix: refine MCP tool descriptions
- fix: resolve OAuth environment placeholders in app runtime
- fix: hide disabled LangSmith startup status

- Updated dependencies
  - @inspectr/mcplab-core@1.22.1
  - @inspectr/mcplab-mcp-server@1.8.1
  - @inspectr/mcplab-reporting@1.2.3

## 1.28.0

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
- feat: show MCP tool context token estimates
- fix: return 404 for stale MCP sessions

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@1.22.0
  - @inspectr/mcplab-mcp-server@1.8.0
  - @inspectr/mcplab-reporting@1.2.2

## 1.27.0

### Minor Changes

- feat: add MCP tool input assertions
- feat: add tool input regex assertions
- feat: show check pass fail counts
- feat: pass tool inputs to judge checks
- feat: add LangSmith trace integration
- feat: show LangSmith links on result details
- feat: add show hide toggles for secret fields
- fix: restore run queue status after reruns
- doc: Added LangSmith integration
- docs: document tool input assertions
- skill: update mcplab assistant skill guidance

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@1.21.0
  - @inspectr/mcplab-mcp-server@1.7.2
  - @inspectr/mcplab-reporting@1.2.1

## 1.26.0

### Minor Changes

- feat: JSON schema viewer- #104
- fix: fall back to inferred OAuth resource metadata

## 1.25.1

### Patch Changes

- feat: support multiple OAuth authorization servers
- fix: discover path-specific OAuth protected resource metadata
- fix: skip omitted agent temperature
- fix: sync results dashboard after refresh and delete

## 1.25.0

### Minor Changes

- feat: add results dashboard with aggregated metrics
- feat: refresh results after each completed evaluation
- feat: add scenario & test-case editing actions in the result page

## 1.24.3

### Patch Changes

- chore: Bump dependencies
- chore: Streamline CLI log output
- feat: App CLI show ASCII logo
- Updated dependencies
  - @inspectr/mcplab-mcp-server@1.7.1

## 1.24.2

### Patch Changes

- feat: Scenario assistent Add selected and Replace all
- fix: Scenario assistent insert tool sequence check

## 1.24.1

### Patch Changes

- fix: Apply tool_sequence rule safely

## 1.24.0

### Minor Changes

- feat: Tool sequence check
- feat: Edit checks
- UI: Tweak attachment elements

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@1.20.0
  - @inspectr/mcplab-mcp-server@1.7.0
  - @inspectr/mcplab-reporting@1.2.0

## 1.23.1

### Patch Changes

- feat: Download MCP tool info

## 1.23.0

### Minor Changes

- feat: Attach files to test cases

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@1.19.0
  - @inspectr/mcplab-mcp-server@1.6.0
  - @inspectr/mcplab-reporting@1.1.21

## 1.22.1

### Patch Changes

- refactor: Remove legacy servers field from scenarios
- Updated dependencies
  - @inspectr/mcplab-core@1.18.1
  - @inspectr/mcplab-mcp-server@1.5.3
  - @inspectr/mcplab-reporting@1.1.20

## 1.22.0

### Minor Changes

- feat: Agent Judge checks
- feat: Batch Judge checks
- feat: Provide extra context for Judge checks
- fix: Dashboard show limited recent results
- fix: SharedWorker guard + fallback, onerror handler and port cleanup

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@1.18.0
  - @inspectr/mcplab-mcp-server@1.5.2
  - @inspectr/mcplab-reporting@1.1.19

## 1.21.1

### Patch Changes

- feat: SSE browser worker
- fix: Result show agent counter
- fix: Change compare view height

## 1.21.0

### Minor Changes

- chore: Improve evaluation error handling
- fix: resolve server request headers before listing tools
- chore: Bump dependencies

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@1.17.0
  - @inspectr/mcplab-mcp-server@1.5.1
  - @inspectr/mcplab-reporting@1.1.18

## 1.20.2

### Patch Changes

- fix: Improve agent selection

## 1.20.1

### Patch Changes

- fix: Improve agent selection

## 1.20.0

### Minor Changes

- feat: Queue workers

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@1.16.0
  - @inspectr/mcplab-mcp-server@1.5.0
  - @inspectr/mcplab-reporting@1.1.17

## 1.19.0

### Minor Changes

- feat: Show run duration

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@1.15.0
  - @inspectr/mcplab-mcp-server@1.4.3
  - @inspectr/mcplab-reporting@1.1.16

## 1.18.0

### Minor Changes

- feat: Add global run-queue indicator
- feat: Cleanup failed runs on startup
- feat: Auto-refresh OAuth token during job turns
- feat: Reconnecting state
- chore: Capture MCP tool status code on Error
- chore: Keep date time filter on run history
- chore: Highlight active filters
- chore: Add "Edit test" option in scenario editor

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@1.14.0
  - @inspectr/mcplab-mcp-server@1.4.2
  - @inspectr/mcplab-reporting@1.1.15

## 1.17.0

### Minor Changes

- feat: Provide list endpoints
- feat: Show pass rate of last run
- feat: Rerun past runs
- chore: Store tool_tokens_total in results metadata

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@1.13.0
  - @inspectr/mcplab-mcp-server@1.4.1
  - @inspectr/mcplab-reporting@1.1.14

## 1.16.0

### Minor Changes

- feat: Override MCP server at runtime
- feat: Copy & Download MCP info
- feat: Add copy option on the tool list
- feat: Filter Compare list by date
- feat: Group Compare list by day
- feat: structured check suggestions and safe request abort handling
- chore: Add filter by "Last 14 days"
- chore: Show path in compare mode
- chore: Improve skill & MCP tool descriptions
- refactor: Remove snapshot logic
- refactor: Remove auto-check logic

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@1.12.0
  - @inspectr/mcplab-mcp-server@1.4.0
  - @inspectr/mcplab-reporting@1.1.13

## 1.15.0

### Minor Changes

- feat: Dashboard shows only data for past 30 days
- feat: Dashboard calculate WoW deltas
- fix: Preserve nested eval path when saving renamed config
- fix: Show paths for eval dropdown names

## 1.14.3

### Patch Changes

- feat: add date time filter for results
- feat: add day separator for results
- feat: Cancel running prompt
- fix: Align pass rate to the right

- Updated dependencies
  - @inspectr/mcplab-core@1.11.1
  - @inspectr/mcplab-mcp-server@1.3.2
  - @inspectr/mcplab-reporting@1.1.12

## 1.14.2

### Patch Changes

- fix: Keep YAML property hierarchy

## 1.14.1

### Patch Changes

- fix: Skip writing empty YAML configurations
- fix: Handle undefined intent values safely

## 1.14.0

### Minor Changes

- feat: Improve OAuth callback message
- fix: Extend debug info for OAuth Debug
- fix: Improve MCP title and annotation handling

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@1.11.0
  - @inspectr/mcplab-mcp-server@1.3.1
  - @inspectr/mcplab-reporting@1.1.11

## 1.13.0

### Minor Changes

- feat: Result CLI commands
- docs: Update docs
- mcp: Clean up tools and update MCP schemas

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-mcp-server@1.3.0
  - @inspectr/mcplab-core@1.10.0
  - @inspectr/mcplab-reporting@1.1.10

## 1.12.1

### Patch Changes

- feat: Show path and eval name in Queue and Results
- fix: Filter evals on levels

- Updated dependencies
  - @inspectr/mcplab-core@1.9.1
  - @inspectr/mcplab-mcp-server@1.2.3
  - @inspectr/mcplab-reporting@1.1.9

## 1.12.0

### Minor Changes

- feat: support referenced scenario overrides
- fix: add navigation for the eval configuration

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@1.9.0
  - @inspectr/mcplab-mcp-server@1.2.2
  - @inspectr/mcplab-reporting@1.1.8

## 1.11.0

### Minor Changes

- feat: OAuth-aware queue
- feat: Queue evaluation run
- feat: Navigate to eval results

## 1.10.0

### Minor Changes

- feat: include model name in run summaries
- feat: Stream assistant turn events
- feat: Show estimated tool token usage
- fix: Align date format elements
- fix: Show scenario name in compare

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@1.8.0
  - @inspectr/mcplab-mcp-server@1.2.1
  - @inspectr/mcplab-reporting@1.1.7

## 1.9.0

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

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@1.7.0
  - @inspectr/mcplab-mcp-server@1.2.0
  - @inspectr/mcplab-reporting@1.1.6

## 1.8.0

### Minor Changes

- feat: Extend response assertions
- feat: Oauth flow for scenario assistant session
- feat: Introduce OAuth session management
- feat: Show MCP server info on server detail page
- feat: Add prompt preview functionality for scenarios
- fix: Prevent reloading in the Library edit screens when Window focus changes
- fix: Improve OAuthDebugger sort OAuth servers alphabetically

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@1.6.0
  - @inspectr/mcplab-mcp-server@1.1.4
  - @inspectr/mcplab-reporting@1.1.5

## 1.7.0

### Minor Changes

- feat: OAuth Debuggerfeat: OAuth Debugger
- feat: Support OAuth login flow on run MCP evaluations
- feat: Support OAuth login flow on run MCP analysis
- feat: Run evaluations with --oauth-token <server=token>
- feat: improved OAuth setup UX (clearer flow controls, endpoint hints/tooltips, token auth method selection)

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@1.5.0
  - @inspectr/mcplab-mcp-server@1.1.3
  - @inspectr/mcplab-reporting@1.1.4

## 1.6.0

### Minor Changes

- feat: add analysis of title, outputSchema in tool analysis
  ux: Show tool annotations in tool analysis
  ux: Add "Run" button on Evalutations overview
  fix: Improved safety classification mechanism

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@1.4.0
  - @inspectr/mcplab-mcp-server@1.1.2
  - @inspectr/mcplab-reporting@1.1.3

## 1.5.1

### Patch Changes

- fix: use platform-specific path separator in ensureInsideRoot function (fixes #15)

## 1.5.0

### Minor Changes

- feat: add search capabilities and enhanced inputs across key page
- feat: enhance tool analysis report with severity and tool grouping, filters, and better UX controls

## 1.4.0

### Minor Changes

- feat: allow eval runs to select all workspace agents

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@1.3.0
  - @inspectr/mcplab-mcp-server@1.1.1
  - @inspectr/mcplab-reporting@1.1.2

## 1.3.0

### Minor Changes

- feat: add within-run side-by-side agent comparison mode
- feat: Show token consumption in results

## 1.2.0

### Minor Changes

- feat: persist MCP server versions in run results
- feat: refresh .env before each MCP server connection
- feat: add apiKeyHeaderName to app ServerConfig type
- feat: adapter support for bearer token field and api_key auth type
- docs: update auth examples for token field and api_key type
- fix: Toggle select all/clear for agent selection
- fix: List all configurations in the Eval run dropdown

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@1.2.0
  - @inspectr/mcplab-mcp-server@1.1.0
  - @inspectr/mcplab-reporting@1.1.1

## 1.1.0

### Minor Changes

- feat: Add eval run notes

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@1.1.0
  - @inspectr/mcplab-reporting@1.1.0
  - @inspectr/mcplab-mcp-server@1.0.1

## 1.0.1

### Patch Changes

- fix: increase auto-approved tool-call loop limit and remove redundant error check

## 1.0.0

### Major Changes

- Release 1.0.0
- feat: introduce run queuing system for job management
- feat: add "Add All Refs" button to import all library agent references
- feat: add run ID detection and link in MarkdownReports table
- fix: Ordering of test cases in scenario form

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@1.0.0
  - @inspectr/mcplab-mcp-server@1.0.0
  - @inspectr/mcplab-reporting@1.0.0

## 0.9.0

### Minor Changes

- - feat: support batch tool call approvals
  - feat: Improved error handling of eval runs
  - feat: normalize tool names in eval rule suggestions
  - fix: correct fallback display logic for user prompts

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@0.8.0
  - @inspectr/mcplab-mcp-server@0.3.4
  - @inspectr/mcplab-reporting@0.3.4

## 0.8.0

### Minor Changes

- fix: adjust default maxTurns to 30
  fix: refine component styling

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@0.7.0
  - @inspectr/mcplab-mcp-server@0.3.3
  - @inspectr/mcplab-reporting@0.3.3

## 0.7.0

### Minor Changes

- fix: increase default maxTurns from 8 to 15

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@0.6.0
  - @inspectr/mcplab-mcp-server@0.3.2
  - @inspectr/mcplab-reporting@0.3.2

## 0.6.2

### Minor Changes

- fix: simplify server name mapping in ScenarioAssistantDialog
- fix: unify server and agent ID usage across components

## 0.6.1

### Patch Changes

- fix: server name lookup in discoverToolsForAnalysis

## 0.6.0

### Minor Changes

- chore: Handle dangling tool calls in assistants
- fix: Improve config sorting

## 0.5.0

### Minor Changes

- chore: Add request ID tracking

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@0.5.0
  - @inspectr/mcplab-mcp-server@0.3.1
  - @inspectr/mcplab-reporting@0.3.1

## 0.4.0

### Minor Changes

- release 0.4.0

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@0.4.0
  - @inspectr/mcplab-mcp-server@0.3.0
  - @inspectr/mcplab-reporting@0.3.0

## 0.3.0

### Minor Changes

- release 0.3.0

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@0.3.0
  - @inspectr/mcplab-mcp-server@0.2.1
  - @inspectr/mcplab-reporting@0.2.1

## 0.2.0

### Minor Changes

- release 0.2.0

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@0.2.0
  - @inspectr/mcplab-mcp-server@0.2.0
  - @inspectr/mcplab-reporting@0.2.0

## 0.1.0

### Minor Changes

- release 0.1.0

### Patch Changes

- Updated dependencies
  - @inspectr/mcplab-core@0.1.0
  - @inspectr/mcplab-mcp-server@0.1.0
  - @inspectr/mcplab-reporting@0.1.0
