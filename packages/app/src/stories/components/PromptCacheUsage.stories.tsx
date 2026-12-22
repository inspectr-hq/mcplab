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
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText('No cache activity')).toBeVisible();
  }
};

export const UsageUnavailable: Story = {
  args: { availability: 'unavailable' },
  parameters: {
    docs: { description: { story: 'The block is hidden when usage is unavailable.' } }
  },
  play: async ({ canvas }) => {
    await expect(canvas.queryByRole('heading', { name: 'Prompt cache' })).not.toBeInTheDocument();
  }
};

export const ModelUnsupported: Story = {
  args: { availability: 'unsupported' },
  parameters: {
    docs: { description: { story: 'The block is hidden for confirmed unsupported models.' } }
  },
  play: async ({ canvas }) => {
    await expect(canvas.queryByRole('heading', { name: 'Prompt cache' })).not.toBeInTheDocument();
  }
};

export const NoHitsWriteCountUnavailable: Story = {
  args: {
    usage: { inputTokens: 500, outputTokens: 50, totalTokens: 550, cacheReadTokens: 0 }
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText('Read tokens')).toBeVisible();
    await expect(canvas.queryByText('Write tokens')).not.toBeInTheDocument();
    await expect(canvas.queryByText('n/a')).not.toBeInTheDocument();
  }
};
