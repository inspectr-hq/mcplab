import { useState, type ComponentProps } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn } from 'storybook/test';
import { PromptCacheSettings } from '@/components/PromptCacheSettings';

function ControlledSettings({ value, onChange }: ComponentProps<typeof PromptCacheSettings>) {
  const [settings, setSettings] = useState(value);
  return (
    <PromptCacheSettings
      value={settings}
      onChange={(next) => {
        setSettings(next);
        onChange(next);
      }}
    />
  );
}

const meta = {
  component: PromptCacheSettings,
  parameters: { layout: 'padded' },
  args: { onChange: fn() },
  render: (args) => <ControlledSettings {...args} />
} satisfies Meta<typeof PromptCacheSettings>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Disabled: Story = {
  play: async ({ canvas, userEvent, args }) => {
    await userEvent.click(canvas.getByRole('switch', { name: 'Prompt caching' }));
    await expect(args.onChange).toHaveBeenCalledWith({ enabled: true, ttl: '5m' });
    await expect(canvas.getByRole('combobox', { name: 'Cache lifetime' })).toBeVisible();
    await userEvent.click(canvas.getByRole('switch', { name: 'Prompt caching' }));
  }
};

export const ExtendedLifetime: Story = {
  args: { value: { enabled: true, ttl: '1h' } }
};
