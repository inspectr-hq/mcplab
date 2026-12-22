import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';
import { PromptCacheUsage } from '@/components/PromptCacheUsage';

const meta = {
  component: PromptCacheUsage,
  parameters: { layout: 'padded' }
} satisfies Meta<typeof PromptCacheUsage>;
export default meta;
type Story = StoryObj<typeof meta>;

export const WithCacheActivity: Story = {
  args: {
    usage: {
      inputTokens: 15000,
      outputTokens: 1200,
      totalTokens: 16200,
      cacheReadTokens: 11000,
      cacheWriteTokens: 3000
    }
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText('Read tokens')).toBeVisible();
    await expect(canvas.getByText('Write tokens')).toBeVisible();
  }
};

export const NoCacheHits: Story = {
  args: {
    usage: {
      inputTokens: 500,
      outputTokens: 50,
      totalTokens: 550,
      cacheReadTokens: 0,
      cacheWriteTokens: 0
    }
  }
};
