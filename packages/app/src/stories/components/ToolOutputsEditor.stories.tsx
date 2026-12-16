import { useState, type ComponentProps } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn } from 'storybook/test';
import { ToolOutputsEditor } from '@/components/config-editor/ToolOutputsEditor';

const toolSuggestions = {
  availableTools: ['save_item', 'whoami', 'read_resource'],
  loading: false,
  error: null,
  canLoadTools: true,
  onLoadTools: async () => {}
};

function EditableToolOutputs(args: ComponentProps<typeof ToolOutputsEditor>) {
  const [config, setConfig] = useState(args.config);
  return (
    <ToolOutputsEditor
      {...args}
      config={config}
      onChange={(patch) => {
        setConfig(patch.tool_output_options);
        args.onChange(patch);
      }}
    />
  );
}

const meta = {
  component: ToolOutputsEditor,
  args: { id: 'scenario', enabled: true, toolSuggestions, onChange: fn() },
  parameters: { layout: 'padded' }
} satisfies Meta<typeof ToolOutputsEditor>;
export default meta;
type Story = StoryObj<typeof meta>;

export const AllToolsByDefault: Story = {
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByLabelText('Include tool outputs')).toBeChecked();
    await expect(canvas.getByText('Included tools: all used tools')).toBeVisible();
    await expect(
      canvas.getByText(
        'Sends MCP tool results to the judge so it can verify what the tools returned.'
      )
    ).toBeVisible();
    await expect(canvas.getByText('Tool output settings').closest('details')).not.toHaveAttribute(
      'open'
    );
    await userEvent.click(canvas.getByText('Tool output settings'));
    await expect(canvas.getByText('All tools are included by default.')).toBeVisible();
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
  play: async ({ canvas, userEvent }) => {
    const preview = 'Included tools: save_item, whoami · Excluded tools: read_resource';
    await expect(canvas.getByText(preview)).toBeVisible();
    await userEvent.click(canvas.getByText('Tool output settings'));
    await expect(canvas.getByText('save_item')).toBeVisible();
    await expect(canvas.getByText('whoami')).toBeVisible();
    await expect(canvas.getByText('read_resource')).toBeVisible();
    await userEvent.click(canvas.getByText('Tool output settings'));
    await expect(canvas.getByText('save_item')).not.toBeVisible();
    await expect(canvas.getByText(preview)).toBeVisible();
    await userEvent.click(canvas.getByText('Tool output settings'));
    await expect(canvas.getByText('save_item')).toBeVisible();
  }
};

export const ExcludedToolsOnly: Story = {
  args: { config: { exclude_tools: ['read_resource', 'whoami'] } },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText('Included tools: all used tools · Excluded tools: read_resource, whoami')
    ).toBeVisible();
  }
};

export const WideLayout: Story = {
  args: { config: { tools: ['save_item'], exclude_tools: ['read_resource'] } },
  render: (args) => (
    <div className="w-full max-w-[90rem]">
      <EditableToolOutputs {...args} />
    </div>
  ),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByText('Tool output settings'));
    await expect(canvas.getByRole('combobox', { name: 'Tool to include' })).toBeVisible();
    await expect(canvas.getByRole('combobox', { name: 'Tool to exclude' })).toBeVisible();
  }
};

export const AddSeveralTools: Story = {
  args: {
    toolSuggestions: { ...toolSuggestions, availableTools: null, canLoadTools: false }
  },
  render: (args) => <EditableToolOutputs {...args} />,
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByText('Tool output settings'));
    const input = canvas.getByLabelText('Tool to include');
    await userEvent.type(input, 'save_item{Enter}');
    await userEvent.type(input, 'whoami{Enter}');
    await expect(canvas.getByText('save_item')).toBeVisible();
    await expect(canvas.getByText('whoami')).toBeVisible();
    await expect(canvas.queryByText('save_itemwhoami')).toBeNull();
    await expect(args.onChange).toHaveBeenLastCalledWith({
      tool_output_options: { tools: ['save_item', 'whoami'] }
    });
  }
};

export const SelectAndRemoveTools: Story = {
  render: (args) => <EditableToolOutputs {...args} />,
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByText('Tool output settings'));
    const include = canvas.getByRole('combobox', { name: 'Tool to include' });
    await userEvent.type(include, 'save');
    await expect(include).toHaveAttribute('aria-expanded', 'true');
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await expect(include).toHaveValue('save_item');
    await userEvent.click(canvas.getByRole('button', { name: 'Add tool to include' }));
    await expect(canvas.getByText('save_item')).toBeVisible();

    const exclude = canvas.getByRole('combobox', { name: 'Tool to exclude' });
    await userEvent.type(exclude, 'read');
    await expect(exclude).toHaveAttribute('aria-expanded', 'true');
    await userEvent.keyboard('{ArrowDown}{Enter}{Enter}');
    await expect(canvas.getByText('read_resource')).toBeVisible();
    await expect(args.onChange).toHaveBeenLastCalledWith({
      tool_output_options: { tools: ['save_item'], exclude_tools: ['read_resource'] }
    });

    await userEvent.click(
      canvas.getByRole('button', { name: 'Remove save_item from included tools' })
    );
    await expect(canvas.getByText('All tools are included by default.')).toBeVisible();
    await expect(args.onChange).toHaveBeenLastCalledWith({
      tool_output_options: { tools: [], exclude_tools: ['read_resource'] }
    });
  }
};

export const Disabled: Story = {
  args: { enabled: false },
  play: async ({ canvas }) => {
    await expect(canvas.getByLabelText('Include tool outputs')).not.toBeChecked();
    await expect(canvas.queryByLabelText('Tool to include')).toBeNull();
  }
};

export const ReadOnly: Story = {
  args: { disabled: true, config: { tools: ['save_item'] } },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByLabelText('Include tool outputs')).toBeDisabled();
    await userEvent.click(canvas.getByText('Tool output settings'));
    await expect(canvas.queryByLabelText('Tool to include')).toBeNull();
    await expect(canvas.getByText('save_item')).toBeVisible();
  }
};
