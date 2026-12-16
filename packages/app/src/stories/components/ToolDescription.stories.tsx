import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';
import { ToolDescription } from '@/components/tool-analysis/ToolDescription';

const meta = {
  component: ToolDescription,
  parameters: { layout: 'padded' }
} satisfies Meta<typeof ToolDescription>;
export default meta;
type Story = StoryObj<typeof meta>;

export const SingleParagraph: Story = {
  args: {
    text: 'Compute statistics for up to 300 tags across a list of time periods, in one call.'
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/Compute statistics for up to 300 tags/)).toBeVisible();
  }
};

export const WithLineBreaksAndList: Story = {
  args: {
    text: [
      'Compute statistics for up to 300 tags across a list of time periods.',
      '',
      'Use this to compare periods:',
      '- month over month',
      '- before vs after a maintenance action',
      '',
      'Do NOT use this to find when something happened.'
    ].join('\n')
  },
  play: async ({ canvas }) => {
    const description = canvas.getByText(/Use this to compare periods/);
    await expect(description).toHaveStyle({ whiteSpace: 'pre-wrap' });
    await expect(description).toHaveTextContent('- month over month');
  }
};
