import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';

const schema = JSON.parse(
  readFileSync(new URL('../../../config-schema.json', import.meta.url), 'utf8')
);
const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
const validate = ajv.compile(schema);

it('accepts evaluation configs without top-level agents or servers', () => {
  expect(validate({ scenarios: [] })).toBe(true);
});

it('validates inline agent cache settings and supported providers', () => {
  const withAgent = (agent: Record<string, unknown>) =>
    validate({ agents: [{ id: 'agent', model: 'model', ...agent }], scenarios: [] });
  expect(withAgent({ provider: 'azure_foundry', max_turns: 4 })).toBe(true);
  expect(withAgent({ provider: 'anthropic', prompt_cache: { enabled: true, ttl: '1h' } })).toBe(
    true
  );
  expect(withAgent({ provider: 'openai', prompt_cache: { enabled: true } })).toBe(false);
  expect(withAgent({ provider: 'anthropic', prompt_cache: { enabled: true, ttl: '2h' } })).toBe(
    false
  );
});

it('accepts bounded scenario-wide tool output context', () => {
  expect(
    validate({
      scenarios: [
        {
          id: 'tool-output-check',
          prompt: 'Save an item',
          mcp_servers: [{ ref: 'workspace' }],
          eval: {
            agent_context: {
              include_tool_outputs: true,
              tool_output_options: {
                tools: ['save_item'],
                exclude_tools: ['read_resource'],
                prefer: 'structured',
                include_errors: 'always',
                max_chars_per_output: 9000,
                max_chars_total: 50000
              }
            },
            agent_assertions: [
              {
                label: 'Reports saved identifier',
                prompt: 'Does the answer report the identifier?'
              }
            ]
          }
        }
      ]
    })
  ).toBe(true);
});

it('rejects per-check tool output selection', () => {
  expect(
    validate({
      scenarios: [
        {
          id: 'tool-output-check',
          prompt: 'Save an item',
          mcp_servers: [{ ref: 'workspace' }],
          eval: {
            agent_assertions: [
              { label: 'Saved', prompt: 'Was it saved?', context: { tool_outputs: ['save_item'] } }
            ]
          }
        }
      ]
    })
  ).toBe(false);
});

const valid = [
  { type: 'contains', tool: 'search', value: 'Paris' },
  { type: 'regex', tool: 'search', pattern: 'Par.*' },
  { type: 'jsonpath', tool: 'search', path: '$.value', equals: false },
  { type: 'jsonpath', tool: 'search', path: '$.value' }
];
const invalid = [
  { type: 'contains', tool: 'search' },
  { type: 'contains', tool: '', value: 'Paris' },
  { type: 'regex', tool: 'search', pattern: '' },
  { type: 'jsonpath', tool: 'search', path: '$.value', equals: null },
  { type: 'jsonpath', tool: 'search', path: '$.value', extra: true },
  { type: 'other', tool: 'search' }
];

describe.each(['tool_input_assertions', 'tool_output_assertions'])(
  '%s configuration schema',
  (field) => {
    it.each(valid)('accepts supported assertions', (assertion) => {
      expect(
        validate({
          agents: [],
          scenarios: [
            {
              id: 'example',
              prompt: 'Search',
              mcp_servers: [{ ref: 'server' }],
              eval: { [field]: [assertion] }
            }
          ]
        })
      ).toBe(true);
    });
    it.each(invalid)('rejects malformed assertions', (assertion) => {
      expect(
        validate({
          agents: [],
          scenarios: [
            {
              id: 'example',
              prompt: 'Search',
              mcp_servers: [{ ref: 'server' }],
              eval: { [field]: [assertion] }
            }
          ]
        })
      ).toBe(false);
    });
  }
);

describe('resource and skill constraint schema', () => {
  const withEval = (evalRules: unknown) =>
    validate({
      scenarios: [
        { id: 'triage', prompt: 'Triage', mcp_servers: [{ ref: 'tracker' }], eval: evalRules }
      ]
    });

  it('accepts URI strings and server-qualified entries', () => {
    expect(
      withEval({
        resource_constraints: {
          required_resources: ['skill://issue-triage/routing.md'],
          forbidden_resources: [{ uri: 'docs://internal', server: 'tracker' }]
        },
        skill_constraints: {
          required_skills: [{ uri: 'skill://acme/issue-triage/SKILL.md', server: 'tracker' }],
          forbidden_skills: ['skill://billing/SKILL.md']
        }
      })
    ).toBe(true);
  });

  it.each([
    { resource_constraints: { required_resources: [''] } },
    { resource_constraints: { required_resources: ['has space'] } },
    { resource_constraints: { required_resources: [{ uri: 'docs://a', extra: true }] } },
    { resource_constraints: { required_resources: [{ server: 'tracker' }] } },
    { resource_constraints: { other: [] } },
    { skill_constraints: { required_skills: ['skill://issue-triage/routing.md'] } },
    { skill_constraints: { forbidden_skills: [{ uri: 'skill://x/SKILL.md', server: '' }] } }
  ])('rejects malformed entries %#', (evalRules) => {
    expect(withEval(evalRules)).toBe(false);
  });
});
