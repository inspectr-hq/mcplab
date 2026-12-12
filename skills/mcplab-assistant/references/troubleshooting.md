# Troubleshooting

Use this table to map symptoms to likely causes and fastest fixes.

## Common Failures

| Symptom | Likely Cause | Fix |
| --- | --- | --- |
| `fetch failed` | Server unavailable, wrong URL, or auth missing | Verify server is running, confirm `mcp_servers[].url`, check auth env vars are set |
| `Unknown agents: ...` | `--agents` includes undefined agent id | Use only agent ids loaded from config/library |
| Scenario not found/selected | Wrong `-s/--scenario` id | Use exact scenario `id` from config |
| `Runs must be a positive number` | `-n/--runs` is `0`, negative, or non-numeric | Set `-n` to integer `>= 1` |
| `Port must be a positive number` | Invalid `--port` value for `mcplab app` | Use port integer `>= 1` |
| OAuth token retrieval failures | Wrong token URL or missing client env vars | Confirm `token_url`, `client_id_env`, `client_secret_env`, and optional scope/audience |
| `Required skill not read: <uri>` or `Required resource not read: <uri>` | The agent never requested that exact URI, or the URI differs (namespace, path, server) | Confirm the exact URI in the server catalog or trace (`read_mcp_resource` / `read_resource` calls); make the prompt give the agent a reason to consult it |
| `Required … read failed: <uri> (<error>)` | Every read of the URI errored on the server | Inspect the server; the scenario is not the problem |
| `Required skill instructions had no text` | The `SKILL.md` read succeeded but returned no text | Fix the skill content on the server |
| Resource or skill checks `not_evaluated`, run `incomplete` | The execution source cannot observe resource reads (for example browser runs) | Run the scenario with an LLM agent, or remove the read checks from browser-only scenarios |
| Validation error `must be a skill's SKILL.md URI` | A `skill_constraints` entry names a supporting file | Move supporting files to `resource_constraints.required_resources`; keep only `…/SKILL.md` under `skill_constraints` |
| Assertion failures with otherwise valid response | Literal/regex/jsonpath mismatch | Prefer literal assertions (`contains`, `equals`, etc.) for stable text, use regex only for variable text, and verify JSONPath against valid JSON output |

## Fast Triage Procedure

1. Capture exact command and full error text.
2. Confirm config references:
- scenario -> agent exists
- scenario server labels are present and mapped to reachable MCP server definitions
3. Validate auth env vars by name (never print secret values).
4. Re-run with minimal case:
- one scenario
- one agent
- one run
5. If failing, inspect `trace.jsonl` for last successful/failed tool step.

## Output-Driven Debugging

- `results.json`: check per-scenario fail reason, assertions, tool stats.
- `summary.md`: quick pass/fail and latency overview.
- `trace.jsonl`: exact sequence of LLM responses and tool calls.
- `report.html`: interactive filters for scenario and run analysis.
