import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';
import { screenStory } from '../../screen-story';

const meta = { title: 'Screens/Execution/Evaluation Results/Result Detail' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const Populated: Story = screenStory('/results/20261123-085348-013', true);
export const Empty: Story = screenStory('/results/20261123-085348-013', false);

export const WithPromptCache: Story = {
  ...screenStory('/results/weather-run-london-001', true),
  play: async ({ canvas }) => {
    const cache = await canvas.findByRole('heading', { name: 'Prompt cache' });
    const scenarios = canvas.getByRole('heading', { name: 'Scenarios' });
    await expect(cache).toBeVisible();
    await expect(
      scenarios.compareDocumentPosition(cache) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    await expect(canvas.getByText('Read tokens')).toBeVisible();
    await expect(canvas.getByText('Write tokens')).toBeVisible();
  }
};
