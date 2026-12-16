import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { ScenarioSuggestions } from './scenario-suggestions/ScenarioSuggestions';
import { ScenarioForm } from './ScenarioForm';
import { renderEvalRulePreview } from './scenario-rule-preview';
import type { Scenario, AgentConfig, ServerConfig } from '@/types/eval';

const mockSource = {
  discoverToolsForAnalysis: vi.fn().mockResolvedValue({ servers: [] }),
  runScenarioPreview: vi.fn()
};
const mockEnsureOAuthForServers = vi.fn();
let mockScenarioAssistantDialogProps: Record<string, unknown> | null = null;

vi.mock('@/contexts/useDataSource', () => ({
  useDataSource: () => ({
    source: mockSource
  })
}));

vi.mock('@/lib/oauth-session-utils', () => ({
  ensureOAuthForServers: (...args: unknown[]) => mockEnsureOAuthForServers(...args)
}));

vi.mock('@/components/config-editor/ScenarioAssistantDialog', () => ({
  ScenarioAssistantDialog: (props: Record<string, unknown>) => {
    mockScenarioAssistantDialogProps = props;
    return null;
  }
}));

function baseScenario(): Scenario {
  return {
    id: 'scn-1',
    name: 'Scenario 1',
    serverIds: [],
    prompt: 'test prompt',
    evalRules: [],
    extractRules: []
  };
}

describe('ScenarioForm checks editor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockScenarioAssistantDialogProps = null;
    mockSource.discoverToolsForAnalysis.mockResolvedValue({ servers: [] });
    mockSource.runScenarioPreview.mockResolvedValue({
      runId: 'preview-1',
      scenarioId: 'scn-1',
      agentName: 'agent-1',
      run: {
        runIndex: 0,
        passed: true,
        toolCalls: [],
        finalAnswer: 'ok',
        conversation: [],
        duration: 10,
        extractedValues: {},
        failureReasons: []
      }
    });
    mockEnsureOAuthForServers.mockResolvedValue(undefined);
  });

  it('loads tools after ensuring OAuth for oauth2 servers', async () => {
    mockSource.discoverToolsForAnalysis.mockResolvedValue({ servers: [{ tools: [] }] });

    const onChange = vi.fn();
    render(
      <ScenarioForm
        scenarios={[{ ...baseScenario(), serverIds: ['oauth-server'] }]}
        agents={[] as AgentConfig[]}
        servers={
          [
            {
              id: 'oauth-server',
              name: 'OAuth Server',
              transport: 'streamable-http',
              url: 'https://example.com/mcp',
              authType: 'oauth2'
            }
          ] as ServerConfig[]
        }
        onChange={onChange}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Load tool suggestions' }));

    await waitFor(() =>
      expect(mockEnsureOAuthForServers).toHaveBeenCalledWith({
        serverNames: ['oauth-server'],
        source: mockSource
      })
    );
    await waitFor(() =>
      expect(mockSource.discoverToolsForAnalysis).toHaveBeenCalledWith({
        serverNames: ['oauth-server']
      })
    );
  });

  it('adds response_equals checks with literal value', async () => {
    const onChange = vi.fn();

    render(
      <ScenarioForm
        scenarios={[baseScenario()]}
        agents={[] as AgentConfig[]}
        servers={[] as ServerConfig[]}
        onChange={onChange}
      />
    );

    fireEvent.click(screen.getAllByRole('combobox')[1]);
    fireEvent.click(screen.getByText('Text equals'));
    fireEvent.change(screen.getByPlaceholderText('Value'), {
      target: { value: 'success' }
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add' })[0]);

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const updated = onChange.mock.calls.at(-1)?.[0] as Scenario[];
    expect(updated[0]?.evalRules).toEqual([{ type: 'response_equals', value: 'success' }]);
  });

  it('adds a required skill check pinned to a selected server', async () => {
    const onChange = vi.fn();
    render(
      <ScenarioForm
        scenarios={[{ ...baseScenario(), serverIds: ['tracker', 'billing'] }]}
        agents={[] as AgentConfig[]}
        servers={
          [
            {
              id: 'tracker',
              name: 'Tracker',
              transport: 'streamable-http',
              url: 'https://example.com/mcp'
            },
            {
              id: 'billing',
              name: 'Billing',
              transport: 'streamable-http',
              url: 'https://billing.example.com/mcp'
            }
          ] as ServerConfig[]
        }
        onChange={onChange}
      />
    );

    fireEvent.click(screen.getAllByRole('combobox')[1]);
    fireEvent.click(screen.getByText('Required Skill'));
    const uri = screen.getByRole('combobox', { name: 'Resource URI' });
    const add = () => screen.getAllByRole('button', { name: 'Add' })[0];
    fireEvent.change(uri, { target: { value: 'skill://issue-triage/routing.md' } });
    expect(add()).toBeDisabled();
    fireEvent.change(uri, { target: { value: 'skill://issue-triage/SKILL.md' } });
    fireEvent.click(screen.getByRole('combobox', { name: 'Server serving the resource' }));
    fireEvent.click(screen.getByRole('option', { name: 'tracker' }));
    fireEvent.click(add());

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const updated = onChange.mock.calls.at(-1)?.[0] as Scenario[];
    expect(updated[0]?.evalRules).toEqual([
      { type: 'required_skill', value: 'skill://issue-triage/SKILL.md', server: 'tracker' }
    ]);
  });

  it('does not ask for a server when the scenario has a single server', () => {
    render(
      <ScenarioForm
        scenarios={[{ ...baseScenario(), serverIds: ['tracker'] }]}
        agents={[] as AgentConfig[]}
        servers={
          [
            {
              id: 'tracker',
              name: 'Tracker',
              transport: 'streamable-http',
              url: 'https://example.com/mcp'
            }
          ] as ServerConfig[]
        }
        onChange={vi.fn()}
      />
    );

    fireEvent.click(screen.getAllByRole('combobox')[1]);
    fireEvent.click(screen.getByText('Required Skill'));
    expect(screen.getByRole('combobox', { name: 'Resource URI' })).toBeInTheDocument();
    expect(
      screen.queryByRole('combobox', { name: 'Server serving the resource' })
    ).not.toBeInTheDocument();
  });

  it('suggests skill and resource URIs from the selected servers', async () => {
    const resource = (uri: string) => ({ uri, name: uri });
    mockSource.discoverToolsForAnalysis.mockResolvedValue({
      servers: [
        {
          tools: [],
          catalog: {
            resources: {
              status: 'ready',
              items: [
                resource('skill://issue-triage/SKILL.md'),
                resource('skill://issue-triage/_manifest'),
                resource('skill://issue-triage/routing.md')
              ]
            },
            resourceTemplates: { status: 'ready', items: [] },
            prompts: { status: 'unsupported' }
          }
        }
      ]
    });
    const onChange = vi.fn();
    render(
      <ScenarioForm
        scenarios={[{ ...baseScenario(), serverIds: ['tracker'] }]}
        agents={[] as AgentConfig[]}
        servers={
          [
            { id: 'tracker', name: 'Tracker', transport: 'streamable-http', url: 'https://x/mcp' }
          ] as ServerConfig[]
        }
        onChange={onChange}
      />
    );

    fireEvent.click(screen.getAllByRole('combobox')[1]);
    fireEvent.click(screen.getByText('Required Skill'));
    fireEvent.click(screen.getByRole('button', { name: 'Load skill suggestions' }));
    await waitFor(() =>
      expect(mockSource.discoverToolsForAnalysis).toHaveBeenCalledWith({
        serverNames: ['tracker'],
        includeCatalog: true
      })
    );
    const skills = await screen.findByRole('listbox', { name: 'Available skills' });
    expect(
      within(skills)
        .getAllByRole('option')
        .map((option) => option.textContent)
    ).toEqual(['skill://issue-triage/SKILL.md']);
    fireEvent.click(within(skills).getByRole('option', { name: 'skill://issue-triage/SKILL.md' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Add' })[0]);

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const updated = onChange.mock.calls.at(-1)?.[0] as Scenario[];
    expect(updated[0]?.evalRules).toEqual([
      { type: 'required_skill', value: 'skill://issue-triage/SKILL.md' }
    ]);
  });

  it('discards suggestions that arrive after the selected servers changed', async () => {
    let finishDiscovery: (value: unknown) => void = () => undefined;
    mockSource.discoverToolsForAnalysis.mockReturnValue(
      new Promise((resolve) => {
        finishDiscovery = resolve;
      })
    );
    const servers = [
      { id: 'old', name: 'Old', transport: 'streamable-http', url: 'https://old/mcp' },
      { id: 'new', name: 'New', transport: 'streamable-http', url: 'https://new/mcp' }
    ] as ServerConfig[];
    const form = (serverIds: string[]) => (
      <ScenarioForm
        scenarios={[{ ...baseScenario(), serverIds }]}
        agents={[] as AgentConfig[]}
        servers={servers}
        onChange={vi.fn()}
      />
    );
    const { rerender } = render(form(['old']));

    fireEvent.click(screen.getAllByRole('combobox')[1]);
    fireEvent.click(screen.getByText('Required Skill'));
    fireEvent.click(screen.getByRole('button', { name: 'Load skill suggestions' }));
    await waitFor(() => expect(mockSource.discoverToolsForAnalysis).toHaveBeenCalled());

    rerender(form(['new']));
    finishDiscovery({
      servers: [
        {
          tools: [],
          catalog: {
            resources: {
              status: 'ready',
              items: [{ uri: 'skill://stale/SKILL.md', name: 'stale' }]
            },
            resourceTemplates: { status: 'ready', items: [] },
            prompts: { status: 'unsupported' }
          }
        }
      ]
    });

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Load skill suggestions' })).toBeInTheDocument()
    );
    expect(screen.queryByText('skill://stale/SKILL.md')).not.toBeInTheDocument();
  });

  it('drops a pinned server once the scenario no longer uses it', async () => {
    const onChange = vi.fn();
    const servers = [
      { id: 'tracker', name: 'Tracker', transport: 'streamable-http', url: 'https://t/mcp' },
      { id: 'docs', name: 'Docs', transport: 'streamable-http', url: 'https://d/mcp' }
    ] as ServerConfig[];
    const form = (serverIds: string[]) => (
      <ScenarioForm
        scenarios={[{ ...baseScenario(), serverIds }]}
        agents={[] as AgentConfig[]}
        servers={servers}
        onChange={onChange}
      />
    );
    const { rerender } = render(form(['tracker', 'docs']));
    fireEvent.click(screen.getAllByRole('combobox')[1]);
    fireEvent.click(screen.getByText('Required Resource'));
    fireEvent.click(screen.getByRole('combobox', { name: 'Server serving the resource' }));
    fireEvent.click(screen.getByRole('option', { name: 'tracker' }));

    rerender(form(['docs']));
    fireEvent.change(screen.getByRole('combobox', { name: 'Resource URI' }), {
      target: { value: 'docs://guide.md' }
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add' })[0]);

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const updated = onChange.mock.calls.at(-1)?.[0] as Scenario[];
    expect(updated[0]?.evalRules).toEqual([
      { type: 'required_resource', value: 'docs://guide.md' }
    ]);
  });

  it('adds a forbidden resource check for any selected server', async () => {
    const onChange = vi.fn();
    render(
      <ScenarioForm
        scenarios={[baseScenario()]}
        agents={[] as AgentConfig[]}
        servers={[] as ServerConfig[]}
        onChange={onChange}
      />
    );

    fireEvent.click(screen.getAllByRole('combobox')[1]);
    fireEvent.click(screen.getByText('Forbidden Resource'));
    fireEvent.change(screen.getByRole('combobox', { name: 'Resource URI' }), {
      target: { value: 'docs://internal' }
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add' })[0]);

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const updated = onChange.mock.calls.at(-1)?.[0] as Scenario[];
    expect(updated[0]?.evalRules).toEqual([
      { type: 'forbidden_resource', value: 'docs://internal' }
    ]);
  });

  it('lists tool input JSONPath checks in the rule type dropdown', () => {
    render(
      <ScenarioForm
        scenarios={[baseScenario()]}
        agents={[] as AgentConfig[]}
        servers={[] as ServerConfig[]}
        onChange={vi.fn()}
      />
    );

    fireEvent.click(screen.getAllByRole('combobox')[1]);
    expect(screen.getByText('Tool input JSONPath')).toBeInTheDocument();
  });

  it('shows tool output check types before response checks in the dropdown', () => {
    render(
      <ScenarioForm scenarios={[baseScenario()]} agents={[]} servers={[]} onChange={vi.fn()} />
    );
    fireEvent.click(screen.getAllByRole('combobox')[1]);
    const options = screen.getAllByRole('option').map((option) => option.textContent);
    expect(options).toContain('Tool output contains');
    expect(options).toContain('Tool output regex');
    expect(options).toContain('Tool output JSONPath');
  });

  it('displays assistant check suggestions as selectable checks without JSON', () => {
    const onApplyPatch = vi.fn();
    render(
      <ScenarioSuggestions
        messageId="message"
        scenario={baseScenario()}
        appliedKeys={new Set()}
        onApplied={() => {}}
        onApplyPatch={onApplyPatch}
        suggestions={{
          evalRules: {
            replacement: [
              { type: 'tool_output_contains', tool: 'search_tags', value: 'TM5-BP2' },
              { type: 'tool_output_regex', tool: 'search_tags', value: 'Paris.*' }
            ]
          }
        }}
      />
    );
    expect(screen.getByText('Output Contains')).toBeInTheDocument();
    expect(
      screen.getByText((_, element) => element?.textContent === 'search_tags contains TM5-BP2')
    ).toBeInTheDocument();
    expect(screen.queryByText(/"type"/)).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: 'Select Tool output · search_tags matches regex Paris.*'
      })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add selected' }));
    expect(onApplyPatch).toHaveBeenCalledWith({
      evalRules: [{ type: 'tool_output_contains', tool: 'search_tags', value: 'TM5-BP2' }]
    });
  });

  it('applies assistant output assertions with readable labels and edit controls', () => {
    function Editor() {
      const [scenario, setScenario] = useState(baseScenario());
      return (
        <>
          <ScenarioSuggestions
            messageId="assistant"
            scenario={scenario}
            appliedKeys={new Set()}
            onApplied={() => {}}
            onApplyPatch={(patch) => setScenario((current) => ({ ...current, ...patch }))}
            suggestions={{
              evalRules: {
                replacement: [
                  { type: 'tool_output_contains', tool: 'search_tags', value: 'TM5-BP2' },
                  { type: 'tool_output_regex', tool: 'search_tags', value: '\\b9\\b' }
                ]
              }
            }}
          />
          <ScenarioForm
            scenarios={[scenario]}
            agents={[]}
            servers={[]}
            onChange={(next) => setScenario(next[0])}
          />
        </>
      );
    }
    render(<Editor />);
    expect(
      screen.getByRole('checkbox', { name: 'Select Tool output · search_tags contains TM5-BP2' })
    ).toBeChecked();
    expect(
      screen.getByRole('checkbox', {
        name: 'Select Tool output · search_tags matches regex \\b9\\b'
      })
    ).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Add selected' }));
    expect(screen.getAllByText('Output Contains')).toHaveLength(2);
    expect(screen.getAllByText('Output Regex')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Edit check 1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit check 2' })).toBeInTheDocument();
  });

  it('shows labels and edit controls for tool output checks', () => {
    const scenario: Scenario = {
      ...baseScenario(),
      evalRules: [
        { type: 'tool_output_contains', tool: 'search_tags', value: 'TM5-BP2' },
        { type: 'tool_output_regex', tool: 'search_tags', value: 'Paris.*' },
        {
          type: 'tool_output_jsonpath',
          tool: 'search_tags',
          path: '$.structuredContent.has_more',
          equals: false
        }
      ]
    };
    render(<ScenarioForm scenarios={[scenario]} agents={[]} servers={[]} onChange={vi.fn()} />);
    expect(screen.getByText('Output Contains')).toBeInTheDocument();
    expect(screen.getByText('Output Regex')).toBeInTheDocument();
    expect(screen.getByText('Output JSONPath')).toBeInTheDocument();
    expect(
      screen.getByText((_, element) => element?.textContent === 'search_tags contains TM5-BP2')
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        (_, element) =>
          element?.textContent === 'search_tags · $.structuredContent.has_more · == false'
      )
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit check 1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit check 2' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit check 3' })).toBeInTheDocument();
  });

  it('includes the tool name in tool input previews', () => {
    expect(
      renderEvalRulePreview({ type: 'tool_input_contains', tool: 'search_tags', value: 'Paris' })
    ).toBe('tool_input_contains: search_tags: Paris');
  });

  it('adds tool input contains checks', async () => {
    const onChange = vi.fn();

    render(
      <ScenarioForm
        scenarios={[baseScenario()]}
        agents={[] as AgentConfig[]}
        servers={[] as ServerConfig[]}
        onChange={onChange}
      />
    );

    fireEvent.click(screen.getAllByRole('combobox')[1]);
    fireEvent.click(screen.getByText('Tool input contains'));
    fireEvent.change(screen.getByPlaceholderText('Tool name'), {
      target: { value: 'search_tags' }
    });
    fireEvent.change(screen.getByPlaceholderText('Text present in input'), {
      target: { value: 'TM5-BP2-CONC.1' }
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add' })[0]);

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const updated = onChange.mock.calls.at(-1)?.[0] as Scenario[];
    expect(updated[0]?.evalRules).toEqual([
      {
        type: 'tool_input_contains',
        tool: 'search_tags',
        value: 'TM5-BP2-CONC.1'
      }
    ]);
  });

  it('adds tool input regex checks', async () => {
    const onChange = vi.fn();

    render(
      <ScenarioForm
        scenarios={[baseScenario()]}
        agents={[] as AgentConfig[]}
        servers={[] as ServerConfig[]}
        onChange={onChange}
      />
    );

    fireEvent.click(screen.getAllByRole('combobox')[1]);
    fireEvent.click(screen.getByText('Tool input regex'));
    fireEvent.change(screen.getByPlaceholderText('Tool name'), {
      target: { value: 'search_tags' }
    });
    fireEvent.change(screen.getAllByPlaceholderText('Regex pattern')[0]!, {
      target: { value: 'TM5-BP2-\\d+' }
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add' })[0]);

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const updated = onChange.mock.calls.at(-1)?.[0] as Scenario[];
    expect(updated[0]?.evalRules).toEqual([
      {
        type: 'tool_input_regex',
        tool: 'search_tags',
        value: 'TM5-BP2-\\d+'
      }
    ]);
  });

  it('uses discovered tools for tool input rule selection', async () => {
    mockSource.discoverToolsForAnalysis.mockResolvedValue({
      servers: [{ tools: [{ name: 'search_tags' }] }]
    });
    const onChange = vi.fn();
    render(
      <ScenarioForm
        scenarios={[{ ...baseScenario(), serverIds: ['server-1'] }]}
        agents={[] as AgentConfig[]}
        servers={
          [{ id: 'server-1', name: 'Server', transport: 'streamable-http' }] as ServerConfig[]
        }
        onChange={onChange}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Load tool suggestions' }));
    await waitFor(() =>
      expect(mockSource.discoverToolsForAnalysis).toHaveBeenCalledWith({
        serverNames: ['server-1']
      })
    );
    await screen.findByRole('option', { name: 'search_tags' });
    fireEvent.click(screen.getAllByRole('combobox')[1]);
    fireEvent.click(screen.getByText('Tool input contains'));
    fireEvent.click(screen.getByLabelText('Tool input check tool name'));
    fireEvent.click(screen.getByRole('option', { name: 'search_tags' }));
    expect(screen.getByLabelText('Tool input check tool name')).toHaveValue('search_tags');
  });

  it('edits response_contains checks in place', async () => {
    const onChange = vi.fn();

    render(
      <ScenarioForm
        scenarios={[
          {
            ...baseScenario(),
            evalRules: [{ type: 'response_contains', value: 'success' }]
          }
        ]}
        agents={[] as AgentConfig[]}
        servers={[] as ServerConfig[]}
        onChange={onChange}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Edit check 1' }));
    fireEvent.change(screen.getByPlaceholderText('Value'), {
      target: { value: 'approved' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Update check' }));

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const updated = onChange.mock.calls.at(-1)?.[0] as Scenario[];
    expect(updated[0]?.evalRules).toEqual([{ type: 'response_contains', value: 'approved' }]);
  });

  it('adds ordered tool sequence checks as an ordered list', async () => {
    const onChange = vi.fn();

    render(
      <ScenarioForm
        scenarios={[baseScenario()]}
        agents={[] as AgentConfig[]}
        servers={[] as ServerConfig[]}
        onChange={onChange}
      />
    );

    fireEvent.click(screen.getAllByRole('combobox')[1]);
    fireEvent.click(screen.getByText('Tool Sequence'));
    expect(screen.getByText('Sequence steps')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add step' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Add$/ })[0]).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText('Tool name'), {
      target: { value: 'search' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add step' }));
    fireEvent.click(screen.getAllByRole('button', { name: /^Add$/ })[0]);

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const updated = onChange.mock.calls.at(-1)?.[0] as Scenario[];
    expect(updated[0]?.evalRules[0]).toEqual({
      type: 'tool_sequence',
      sequence: ['search']
    });
  });

  it('adds a forbidden tool when Enter is pressed in its named input', async () => {
    const onChange = vi.fn();

    render(
      <ScenarioForm
        scenarios={[baseScenario()]}
        agents={[] as AgentConfig[]}
        servers={[] as ServerConfig[]}
        onChange={onChange}
      />
    );

    fireEvent.click(screen.getAllByRole('combobox')[1]);
    fireEvent.click(screen.getByText('Forbidden Tool'));
    const input = screen.getByLabelText('Forbidden tool name');
    fireEvent.change(input, { target: { value: 'delete' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const updated = onChange.mock.calls.at(-1)?.[0] as Scenario[];
    expect(updated[0]?.evalRules[0]).toEqual({ type: 'forbidden_tool', value: 'delete' });
  });

  it('adds required tool alternatives as one OR group', async () => {
    const onChange = vi.fn();

    render(
      <ScenarioForm
        scenarios={[baseScenario()]}
        agents={[] as AgentConfig[]}
        servers={[] as ServerConfig[]}
        onChange={onChange}
      />
    );

    const requiredToolInput = screen.getByLabelText('Required tool alternatives 1');
    const requiredToolRow = requiredToolInput.closest('[aria-label="Required tool alternatives"]')
      ?.parentElement as HTMLElement;
    const addOrButton = within(requiredToolRow).getByRole('button', { name: 'OR' });
    const addButton = within(requiredToolRow).getByRole('button', { name: /^Add$/ });
    expect(addOrButton.parentElement).toBe(addButton.parentElement);
    expect(addOrButton).toHaveClass('border-input', 'bg-background', 'h-8', 'shrink-0');

    fireEvent.change(screen.getByLabelText('Required tool alternatives 1'), {
      target: { value: 'search' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'OR' }));
    expect(screen.getByText('OR', { selector: 'span' }).parentElement).not.toBe(
      screen.getByRole('button', { name: 'Remove search' }).parentElement
    );
    fireEvent.change(screen.getByLabelText('Required tool alternatives 2'), {
      target: { value: 'lookup|' }
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add' })[0]);

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const updated = onChange.mock.calls.at(-1)?.[0] as Scenario[];
    expect(updated[0]?.evalRules[0]).toEqual({ type: 'required_tool', value: 'search|lookup' });
  });

  it('preserves spaces while typing a tool alternative', () => {
    render(
      <ScenarioForm
        scenarios={[baseScenario()]}
        agents={[] as AgentConfig[]}
        servers={[] as ServerConfig[]}
        onChange={vi.fn()}
      />
    );

    const input = screen.getByLabelText('Required tool alternatives 1');
    fireEvent.change(input, { target: { value: 'custom tool' } });
    expect(input).toHaveValue('custom tool');
  });

  it('clears an OR expression when switching to a single-name rule', async () => {
    render(
      <ScenarioForm
        scenarios={[baseScenario()]}
        agents={[] as AgentConfig[]}
        servers={[] as ServerConfig[]}
        onChange={vi.fn()}
      />
    );

    fireEvent.change(screen.getByLabelText('Required tool alternatives 1'), {
      target: { value: 'search|lookup' }
    });
    fireEvent.click(screen.getAllByRole('combobox')[1]);
    fireEvent.click(screen.getByText('Forbidden Tool'));

    await waitFor(() => {
      expect(screen.getByLabelText('Forbidden tool name')).toHaveValue('');
      expect(screen.getAllByRole('button', { name: /^Add$/ })[0]).toBeDisabled();
    });
  });

  it('splits pasted required tool alternatives into separate inputs', async () => {
    const onChange = vi.fn();

    render(
      <ScenarioForm
        scenarios={[baseScenario()]}
        agents={[] as AgentConfig[]}
        servers={[] as ServerConfig[]}
        onChange={onChange}
      />
    );

    fireEvent.change(screen.getByLabelText('Required tool alternatives 1'), {
      target: { value: 'search|lookup' }
    });
    expect(screen.getByLabelText('Required tool alternatives 1')).toHaveValue('search');
    expect(screen.getByLabelText('Required tool alternatives 2')).toHaveValue('lookup');

    fireEvent.click(screen.getAllByRole('button', { name: /^Add$/ })[0]);
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const updated = onChange.mock.calls.at(-1)?.[0] as Scenario[];
    expect(updated[0]?.evalRules[0]).toEqual({ type: 'required_tool', value: 'search|lookup' });
  });

  it('saves the filled required tool when the trailing OR option is empty', async () => {
    const onChange = vi.fn();

    render(
      <ScenarioForm
        scenarios={[baseScenario()]}
        agents={[] as AgentConfig[]}
        servers={[] as ServerConfig[]}
        onChange={onChange}
      />
    );

    fireEvent.change(screen.getByLabelText('Required tool alternatives 1'), {
      target: { value: 'search' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'OR' }));
    const requiredToolRow = screen
      .getByLabelText('Required tool alternatives 1')
      .closest('[aria-label="Required tool alternatives"]')?.parentElement as HTMLElement;
    fireEvent.click(within(requiredToolRow).getByRole('button', { name: /^Add$/ }));

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const updated = onChange.mock.calls.at(-1)?.[0] as Scenario[];
    expect(updated[0]?.evalRules[0]).toEqual({ type: 'required_tool', value: 'search' });
  });

  it('renders a tool_sequence rule safely even when sequence data is missing', async () => {
    const onChange = vi.fn();

    render(
      <ScenarioForm
        scenarios={[
          {
            ...baseScenario(),
            evalRules: [{ type: 'tool_sequence' }]
          }
        ]}
        agents={[] as AgentConfig[]}
        servers={[] as ServerConfig[]}
        onChange={onChange}
      />
    );

    expect(screen.getByText('Sequence')).toBeInTheDocument();
  });

  it('hides sequence steps after saving and reopens them on edit', async () => {
    const onChange = vi.fn();

    const { rerender } = render(
      <ScenarioForm
        scenarios={[baseScenario()]}
        agents={[] as AgentConfig[]}
        servers={[] as ServerConfig[]}
        onChange={onChange}
      />
    );

    fireEvent.click(screen.getAllByRole('combobox')[1]);
    fireEvent.click(screen.getByText('Tool Sequence'));
    fireEvent.change(screen.getByPlaceholderText('Tool name'), {
      target: { value: 'search' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add step' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Add' })[0]);

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const updated = onChange.mock.calls.at(-1)?.[0] as Scenario[];

    rerender(
      <ScenarioForm
        scenarios={updated}
        agents={[] as AgentConfig[]}
        servers={[] as ServerConfig[]}
        onChange={onChange}
      />
    );

    expect(screen.queryByText('Sequence steps')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Sequence step alternatives')).not.toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('combobox')[1]);
    expect(screen.queryByText('Tool Sequence')).not.toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: 'Escape', code: 'Escape' });

    fireEvent.click(screen.getByRole('button', { name: 'Edit check 1' }));

    expect(screen.getAllByRole('combobox')[1]).toHaveTextContent('Tool Sequence');
    expect(screen.getByText('Sequence steps')).toBeInTheDocument();
    expect(screen.getByLabelText('Sequence step alternatives')).toBeInTheDocument();
  });

  it('includes the sequence step still being typed when updating', async () => {
    const onChange = vi.fn();

    render(
      <ScenarioForm
        scenarios={[
          {
            ...baseScenario(),
            evalRules: [{ type: 'tool_sequence', sequence: ['search'] }]
          }
        ]}
        agents={[] as AgentConfig[]}
        servers={[] as ServerConfig[]}
        onChange={onChange}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Edit check 1' }));
    fireEvent.change(screen.getByPlaceholderText('Tool name'), {
      target: { value: 'lookup' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Update sequence' }));

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const updated = onChange.mock.calls.at(-1)?.[0] as Scenario[];
    expect(updated[0]?.evalRules[0]).toEqual({
      type: 'tool_sequence',
      sequence: ['search', 'lookup']
    });
  });

  it('adds response_jsonpath checks with optional equals', async () => {
    const onChange = vi.fn();

    render(
      <ScenarioForm
        scenarios={[baseScenario()]}
        agents={[] as AgentConfig[]}
        servers={[] as ServerConfig[]}
        onChange={onChange}
      />
    );

    fireEvent.click(screen.getAllByRole('combobox')[1]);
    fireEvent.click(screen.getByText('JSONPath (optional equals)'));
    fireEvent.change(screen.getByPlaceholderText('JSONPath (e.g. $.status)'), {
      target: { value: '$.status' }
    });
    fireEvent.change(screen.getByPlaceholderText('Equals (optional)'), {
      target: { value: 'active' }
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add' })[0]);

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const updated = onChange.mock.calls.at(-1)?.[0] as Scenario[];
    expect(updated[0]?.evalRules).toEqual([
      { type: 'response_jsonpath', path: '$.status', equals: 'active' }
    ]);
  });

  it('clears agentContext when last agent_check rule is removed', async () => {
    const onChange = vi.fn();
    const scenario: Scenario = {
      ...baseScenario(),
      evalRules: [{ type: 'agent_check', label: 'Range', prompt: 'Check range.' }],
      agentContext: { include_prompt: true, include_tool_sequence: false }
    };

    render(
      <ScenarioForm
        scenarios={[scenario]}
        agents={[] as AgentConfig[]}
        servers={[] as ServerConfig[]}
        onChange={onChange}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Remove check 1' }));

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const updated = onChange.mock.calls.at(-1)?.[0] as Scenario[];
    expect(updated[0]?.evalRules).toEqual([]);
    expect(updated[0]?.agentContext).toBeUndefined();
  });

  it('preserves agentContext when a non-last agent_check rule is removed', async () => {
    const onChange = vi.fn();
    const scenario: Scenario = {
      ...baseScenario(),
      evalRules: [
        { type: 'agent_check', label: 'Range', prompt: 'Check range.' },
        { type: 'agent_check', label: 'Source', prompt: 'Check source.' }
      ],
      agentContext: { include_prompt: true }
    };

    render(
      <ScenarioForm
        scenarios={[scenario]}
        agents={[] as AgentConfig[]}
        servers={[] as ServerConfig[]}
        onChange={onChange}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Remove check 1' }));

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const updated = onChange.mock.calls.at(-1)?.[0] as Scenario[];
    expect(updated[0]?.evalRules).toHaveLength(1);
    expect(updated[0]?.agentContext).toEqual({ include_prompt: true });
  });

  it('adds agent checks with label and prompt', async () => {
    const onChange = vi.fn();

    render(
      <ScenarioForm
        scenarios={[baseScenario()]}
        agents={[] as AgentConfig[]}
        servers={[] as ServerConfig[]}
        onChange={onChange}
      />
    );

    fireEvent.click(screen.getAllByRole('combobox')[1]);
    fireEvent.click(screen.getByText('Judge Agent'));
    fireEvent.change(screen.getByPlaceholderText('Prompt name'), {
      target: { value: 'Logical range' }
    });
    fireEvent.change(
      screen.getByPlaceholderText(
        "Judge prompt. Example: Confirm the answer includes a valid earliest and latest timestamp range, and that neither is 'Not available'."
      ),
      {
        target: { value: 'Confirm the answer includes a valid logical time range.' }
      }
    );
    const agentEditorRow = screen.getByPlaceholderText('Prompt name').parentElement as HTMLElement;
    fireEvent.click(within(agentEditorRow).getByRole('button', { name: /^Add$/ }));

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const updated = onChange.mock.calls.at(-1)?.[0] as Scenario[];
    expect(updated[0]?.evalRules).toEqual([
      {
        type: 'agent_check',
        label: 'Logical range',
        prompt: 'Confirm the answer includes a valid logical time range.'
      }
    ]);
  });

  it('edits agent checks in place', async () => {
    const onChange = vi.fn();

    render(
      <ScenarioForm
        scenarios={[
          {
            ...baseScenario(),
            evalRules: [
              {
                type: 'agent_check',
                label: 'Logical range',
                prompt: 'Confirm the answer includes a valid logical time range.'
              }
            ]
          }
        ]}
        agents={[] as AgentConfig[]}
        servers={[] as ServerConfig[]}
        onChange={onChange}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Edit check 1' }));
    expect(
      screen.queryByLabelText('Tool outputs for this check, optional')
    ).not.toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Prompt name'), {
      target: { value: 'Time range' }
    });
    fireEvent.change(
      screen.getByPlaceholderText(
        "Judge prompt. Example: Confirm the answer includes a valid earliest and latest timestamp range, and that neither is 'Not available'."
      ),
      {
        target: { value: 'Confirm the answer includes a valid earliest and latest time range.' }
      }
    );
    fireEvent.click(screen.getByRole('button', { name: 'Update check' }));

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const updated = onChange.mock.calls.at(-1)?.[0] as Scenario[];
    expect(updated[0]?.evalRules).toEqual([
      {
        type: 'agent_check',
        label: 'Time range',
        prompt: 'Confirm the answer includes a valid earliest and latest time range.'
      }
    ]);
  });

  it('enables tool inputs in judge context', async () => {
    const onChange = vi.fn();

    render(
      <ScenarioForm
        scenarios={[
          {
            ...baseScenario(),
            evalRules: [{ type: 'agent_check', label: 'Check', prompt: 'Verify.' }]
          }
        ]}
        agents={[] as AgentConfig[]}
        servers={[] as ServerConfig[]}
        onChange={onChange}
      />
    );

    fireEvent.click(screen.getByLabelText('Include tool inputs'));

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const updated = onChange.mock.calls.at(-1)?.[0] as Scenario[];
    expect(updated[0]?.agentContext).toEqual({ include_tool_inputs: true });
  });

  it('ensures OAuth before running prompt preview', async () => {
    render(
      <ScenarioForm
        scenarios={[{ ...baseScenario(), serverIds: ['oauth-server'] }]}
        agents={
          [
            {
              id: 'agent-1',
              name: 'Agent 1',
              provider: 'openai',
              model: 'gpt-4o-mini',
              temperature: 0,
              maxTokens: 1024
            }
          ] as AgentConfig[]
        }
        servers={
          [
            {
              id: 'oauth-server',
              name: 'OAuth Server',
              transport: 'streamable-http',
              url: 'https://example.com/mcp',
              authType: 'oauth2'
            }
          ] as ServerConfig[]
        }
        onChange={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Run Prompt' }));

    await waitFor(() =>
      expect(mockEnsureOAuthForServers).toHaveBeenCalledWith({
        serverNames: ['oauth-server'],
        source: mockSource
      })
    );
    await waitFor(() => expect(mockSource.runScenarioPreview).toHaveBeenCalled());
  });

  it('includes attachments in prompt preview request', async () => {
    render(
      <ScenarioForm
        scenarios={[
          {
            ...baseScenario(),
            serverIds: ['server-1'],
            attachments: [
              {
                type: 'document',
                media_type: 'text/plain',
                data: 'aGVsbG8=',
                name: 'notes.txt'
              }
            ]
          }
        ]}
        agents={
          [
            {
              id: 'agent-1',
              name: 'Agent 1',
              provider: 'openai',
              model: 'gpt-4o-mini',
              temperature: 0,
              maxTokens: 1024
            }
          ] as AgentConfig[]
        }
        servers={
          [
            {
              id: 'server-1',
              name: 'Server 1',
              transport: 'streamable-http',
              url: 'https://example.com/mcp',
              authType: 'none'
            }
          ] as ServerConfig[]
        }
        onChange={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Run Prompt' }));

    await waitFor(() =>
      expect(mockSource.runScenarioPreview).toHaveBeenCalledWith({
        selectedAgentName: 'agent-1',
        scenario: expect.objectContaining({
          attachments: [
            {
              type: 'document',
              media_type: 'text/plain',
              data: 'aGVsbG8=',
              name: 'notes.txt'
            }
          ]
        })
      })
    );
  });
});
