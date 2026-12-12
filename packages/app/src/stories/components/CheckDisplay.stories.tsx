import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';
import { CheckDisplay } from '@/components/config-editor/CheckDisplay';

const meta = {
  component: CheckDisplay,
  parameters: { layout: 'padded' }
} satisfies Meta<typeof CheckDisplay>;
export default meta;
type Story = StoryObj<typeof meta>;

export const RequiredSkillOnServer: Story = {
  args: {
    rule: {
      type: 'required_skill',
      value: 'skill://issue-triage/SKILL.md',
      server: 'issue-tracker'
    }
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText('Required Skill')).toBeVisible();
    await expect(canvas.getByText('on issue-tracker')).toBeVisible();
  }
};

export const RequiredResourceAnyServer: Story = {
  args: { rule: { type: 'required_resource', value: 'skill://issue-triage/routing.md' } },
  play: async ({ canvas }) => {
    await expect(canvas.getByText('skill://issue-triage/routing.md')).toBeVisible();
    await expect(canvas.queryByText(/^on /)).toBeNull();
  }
};

export const ForbiddenSkill: Story = {
  args: { rule: { type: 'forbidden_skill', value: 'skill://billing/SKILL.md' } }
};

export const ForbiddenResourceOnServer: Story = {
  args: { rule: { type: 'forbidden_resource', value: 'docs://internal', server: 'docs' } }
};
