import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn } from 'storybook/test';
import { ToolOutputsEditor } from '@/components/config-editor/ToolOutputsEditor';

const meta = {
  component: ToolOutputsEditor,
  args: { id: 'scenario', enabled: true, onChange: fn() },
  parameters: { layout: 'padded' }
} satisfies Meta<typeof ToolOutputsEditor>;
export default meta;
type Story = StoryObj<typeof meta>;

export const AllToolsByDefault: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getByLabelText('Include tool outputs')).toBeChecked();
    await expect(canvas.getByLabelText('Tool names, one per line')).toHaveValue('');
  }
};

export const SelectedTools: Story = {
  args: {
    config: {
      tools: ['save_item', 'whoami'],
      exclude_tools: ['read_resource'],
      max_chars_per_output: 1200,
      max_chars_total: 6000
    }
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByLabelText('Tool names, one per line')).toHaveValue(
      'save_item\nwhoami'
    );
    await expect(canvas.getByLabelText('Exclude tools, one per line')).toHaveValue('read_resource');
  }
};

export const Disabled: Story = {
  args: { enabled: false },
  play: async ({ canvas }) => {
    await expect(canvas.getByLabelText('Include tool outputs')).not.toBeChecked();
    await expect(canvas.queryByLabelText('Tool names, one per line')).toBeNull();
  }
};

export const ReadOnly: Story = {
  args: { disabled: true },
  play: async ({ canvas }) => {
    await expect(canvas.getByLabelText('Include tool outputs')).toBeDisabled();
    await expect(canvas.getByLabelText('Tool names, one per line')).toBeDisabled();
  }
};
