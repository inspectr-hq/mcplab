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
            source: sourceFor(true)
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

export const AddRequiredSkill: Story = {
  args: { scenario: { ...triageScenario, evalRules: [] } },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getAllByRole('combobox')[1]);
    await userEvent.click(await canvas.findByRole('option', { name: 'Required Skill' }));
    const uri = canvas.getByRole('textbox', { name: 'Resource URI' });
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
