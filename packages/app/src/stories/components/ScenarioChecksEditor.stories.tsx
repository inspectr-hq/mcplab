import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn } from 'storybook/test';
import { MemoryRouter } from 'react-router-dom';
import { ScenarioForm } from '@/components/config-editor/ScenarioForm';
import { TooltipProvider } from '@/components/ui/tooltip';
import { DataSourceContext } from '@/contexts/useDataSource';
import type { Scenario, ServerConfig } from '@/types/eval';
import { demoVersion, sourceFor } from '../fixture-data';

const servers: ServerConfig[] = [
  {
    id: 'issue-tracker',
    name: 'Issue tracker',
    transport: 'streamable-http',
    url: 'https://example.test/mcp'
  },
  {
    id: 'billing',
    name: 'Billing',
    transport: 'streamable-http',
    url: 'https://billing.example.test/mcp'
  }
];

const triageScenario: Scenario = {
  id: 'triage-issue',
  name: 'Triage an issue',
  serverIds: ['issue-tracker'],
  prompt: 'Triage issue ISSUE-42 and route it to the right team.',
  evalRules: [
    { type: 'required_skill', value: 'skill://issue-triage/SKILL.md', server: 'issue-tracker' },
    { type: 'required_resource', value: 'skill://issue-triage/routing.md' },
    { type: 'forbidden_skill', value: 'skill://billing/SKILL.md' }
  ],
  extractRules: []
};

const catalogResource = (uri: string) => ({ uri, name: uri });

/** Fixture source whose discovery returns a skill catalog, so suggestions need no network. */
const catalogSource = Object.assign(Object.create(sourceFor(true)), {
  discoverToolsForAnalysis: async () => ({
    servers: [
      {
        serverName: 'issue-tracker',
        tools: [],
        warnings: [],
        catalog: {
          resources: {
            status: 'ready',
            items: [
              catalogResource('skill://issue-triage/SKILL.md'),
              catalogResource('skill://issue-triage/_manifest'),
              catalogResource('skill://issue-triage/routing.md'),
              catalogResource('skill://billing/SKILL.md'),
              catalogResource('skill://billing/_manifest')
            ]
          },
          resourceTemplates: { status: 'ready', items: [] },
          prompts: { status: 'unsupported' }
        }
      }
    ]
  })
});

function ChecksEditor({
  scenario,
  onChange
}: {
  scenario: Scenario;
  onChange: (scenarios: Scenario[]) => void;
}) {
  const [scenarios, setScenarios] = useState([scenario]);
  return (
    <MemoryRouter>
      <TooltipProvider>
        <DataSourceContext.Provider
          value={{
            mode: 'workspace',
            connection: 'connected',
            version: demoVersion,
            source: catalogSource
          }}
        >
          <ScenarioForm
            scenarios={scenarios}
            agents={[]}
            servers={servers}
            onChange={(next) => {
              setScenarios(next);
              onChange(next);
            }}
          />
        </DataSourceContext.Provider>
      </TooltipProvider>
    </MemoryRouter>
  );
}

const meta = {
  component: ChecksEditor,
  parameters: { layout: 'padded' },
  args: { scenario: triageScenario, onChange: fn() }
} satisfies Meta<typeof ChecksEditor>;
export default meta;
type Story = StoryObj<typeof meta>;

export const WithResourceAndSkillChecks: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getAllByText('skill://issue-triage/SKILL.md')[0]).toBeVisible();
    await expect(canvas.getByText('on issue-tracker')).toBeVisible();
    await expect(canvas.getByText('Forbidden Skill')).toBeVisible();
  }
};

export const WithToolOutputContext: Story = {
  args: {
    scenario: {
      ...triageScenario,
      evalRules: [
        ...triageScenario.evalRules,
        {
          type: 'agent_check',
          label: 'Reports the saved id',
          prompt: 'The answer gives the saved id.'
        }
      ],
      agentContext: {
        include_tool_outputs: true,
        tool_output_options: { tools: ['save_item', 'whoami'] }
      }
    }
  },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByLabelText('Include tool outputs')).toBeChecked();
    await userEvent.click(canvas.getByText('Tool output settings'));
    await expect(canvas.getByRole('combobox', { name: 'Tool to include' })).toBeVisible();
    await expect(canvas.getByRole('combobox', { name: 'Tool to exclude' })).toBeVisible();
    await expect(canvas.getByText('save_item')).toBeVisible();
    await expect(canvas.getByText('whoami')).toBeVisible();
  }
};

export const AddRequiredSkill: Story = {
  args: { scenario: { ...triageScenario, evalRules: [] } },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getAllByRole('combobox')[1]);
    await userEvent.click(await canvas.findByRole('option', { name: 'Required Skill' }));
    const uri = canvas.getByRole('combobox', { name: 'Resource URI' });
    const add = () => canvas.getAllByRole('button', { name: 'Add' })[0];

    await userEvent.type(uri, 'skill://issue-triage/routing.md');
    await expect(add()).toBeDisabled();

    await userEvent.clear(uri);
    await userEvent.type(uri, 'skill://issue-triage/SKILL.md');
    await userEvent.click(add());

    await expect(args.onChange).toHaveBeenCalledWith([
      expect.objectContaining({
        evalRules: [{ type: 'required_skill', value: 'skill://issue-triage/SKILL.md' }]
      })
    ]);
    await expect(canvas.getByText('Required Skill')).toBeVisible();
  }
};

export const SingleServerHidesServerChoice: Story = {
  args: { scenario: { ...triageScenario, evalRules: [] } },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getAllByRole('combobox')[1]);
    await userEvent.click(await canvas.findByRole('option', { name: 'Required Resource' }));
    await expect(canvas.getByRole('combobox', { name: 'Resource URI' })).toBeVisible();
    await expect(
      canvas.queryByRole('combobox', { name: 'Server serving the resource' })
    ).toBeNull();
  }
};

export const MultipleServersChooseTheServer: Story = {
  args: {
    scenario: { ...triageScenario, serverIds: ['issue-tracker', 'billing'], evalRules: [] }
  },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getAllByRole('combobox')[1]);
    await userEvent.click(await canvas.findByRole('option', { name: 'Required Resource' }));
    await userEvent.type(canvas.getByRole('combobox', { name: 'Resource URI' }), 'docs://guide.md');
    await userEvent.click(canvas.getByRole('combobox', { name: 'Server serving the resource' }));
    await userEvent.click(await canvas.findByRole('option', { name: 'billing' }));
    await userEvent.click(canvas.getAllByRole('button', { name: 'Add' })[0]);
    await expect(args.onChange).toHaveBeenCalledWith([
      expect.objectContaining({
        evalRules: [{ type: 'required_resource', value: 'docs://guide.md', server: 'billing' }]
      })
    ]);
  }
};

export const JudgeCheckUsesScenarioSettings: Story = {
  args: { scenario: { ...triageScenario, evalRules: [] } },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getAllByRole('combobox')[1]);
    await userEvent.click(await canvas.findByRole('option', { name: 'Judge Agent' }));
    await expect(canvas.queryByLabelText('Tool outputs for this check, optional')).toBeNull();
    await expect(canvas.getByPlaceholderText(/Judge prompt/)).toBeVisible();
  }
};

export const SuggestSkillFromServer: Story = {
  args: { scenario: { ...triageScenario, evalRules: [] } },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getAllByRole('combobox')[1]);
    await userEvent.click(await canvas.findByRole('option', { name: 'Required Skill' }));
    await userEvent.click(canvas.getByRole('button', { name: 'Load skill suggestions' }));

    const skills = await canvas.findByRole('listbox', { name: 'Available skills' });
    await expect(skills).toBeVisible();
    await userEvent.click(await canvas.findByRole('option', { name: 'skill://billing/SKILL.md' }));
    await expect(canvas.getByRole('combobox', { name: 'Resource URI' })).toHaveValue(
      'skill://billing/SKILL.md'
    );
    await userEvent.click(canvas.getAllByRole('button', { name: 'Add' })[0]);
    await expect(args.onChange).toHaveBeenCalledWith([
      expect.objectContaining({
        evalRules: [{ type: 'required_skill', value: 'skill://billing/SKILL.md' }]
      })
    ]);
  }
};
