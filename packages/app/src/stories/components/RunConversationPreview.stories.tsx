import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';
import { RunConversationPreview } from '@/components/results/RunConversationPreview';
import type { ConversationItem, ScenarioRun } from '@/types/eval';
import { StorySection } from '../fixtures';

const readArguments = { server: 'trendminer', uri: 'skill://trendminer/tag-search/SKILL.md' };

const run: ScenarioRun = {
  runIndex: 0,
  passed: true,
  toolCalls: [
    {
      name: 'read_mcp_resource',
      arguments: readArguments,
      duration: 120,
      timestamp: '2026-12-18T10:00:01.000Z'
    },
    {
      name: 'search_tags',
      arguments: { query: 'reactor temperature' },
      duration: 704,
      timestamp: '2026-12-18T10:00:03.000Z'
    }
  ],
  finalAnswer: 'The tag **R101.TEMP** tracks the reactor temperature.',
  duration: 4200,
  extractedValues: {},
  failureReasons: [],
  conversation: [
    {
      id: 'user-1',
      kind: 'user_prompt',
      text: 'Which tag tracks the reactor temperature?'
    },
    {
      id: 'call-resource',
      kind: 'tool_call',
      toolName: 'read_mcp_resource',
      text: JSON.stringify(readArguments, null, 2),
      estimatedTokens: { inputTokens: 40, outputTokens: null, totalTokens: 40 }
    },
    {
      id: 'result-resource',
      kind: 'tool_result',
      toolName: 'read_mcp_resource',
      ok: true,
      durationMs: 120,
      text: '# Tag search\n\nUse `search_tags` with a free-text query to find tags by name or description.',
      estimatedTokens: { inputTokens: null, outputTokens: 310, totalTokens: 310 }
    },
    {
      id: 'call-tool',
      kind: 'tool_call',
      toolName: 'search_tags',
      text: JSON.stringify({ query: 'reactor temperature' }, null, 2),
      estimatedTokens: { inputTokens: 25, outputTokens: null, totalTokens: 25 }
    },
    {
      id: 'result-tool',
      kind: 'tool_result',
      toolName: 'search_tags',
      ok: true,
      durationMs: 704,
      text: JSON.stringify({
        hits: [{ name: 'R101.TEMP', description: 'Reactor 101 temperature' }]
      }),
      estimatedTokens: { inputTokens: null, outputTokens: 60, totalTokens: 60 }
    },
    {
      id: 'final-1',
      kind: 'assistant_final',
      text: 'The tag **R101.TEMP** tracks the reactor temperature.'
    }
  ]
};

const meta = {
  component: RunConversationPreview,
  parameters: { layout: 'padded' },
  decorators: [
    (Story) => (
      <StorySection>
        <div className="max-w-3xl">
          <Story />
        </div>
      </StorySection>
    )
  ]
} satisfies Meta<typeof RunConversationPreview>;
export default meta;
type Story = StoryObj<typeof meta>;

/** The agent loads a skill first, then calls a regular MCP tool. Skills and resources get their own style. */
export const ToolAndResourceCalls: Story = {
  args: { run },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: /conversation trace/i }));
    await expect(canvas.getByText(/Skill · tag-search · request/)).toBeVisible();
    await expect(canvas.getByText(/Skill · tag-search · ok · 120ms/)).toBeVisible();
    await expect(canvas.getByText(/Tool call · search_tags/)).toBeVisible();
    await expect(canvas.getByText(/Tool result · search_tags · ok · 704ms/)).toBeVisible();
  }
};

const resourceCalls: ConversationItem[] = [
  {
    id: 'call-list',
    kind: 'tool_call',
    toolName: 'list_mcp_resources',
    text: JSON.stringify({ server: 'trendminer' })
  },
  {
    id: 'result-list',
    kind: 'tool_result',
    toolName: 'list_mcp_resources',
    ok: true,
    durationMs: 85,
    text: JSON.stringify({ resources: [{ uri: 'docs://guide', name: 'Guide' }] })
  },
  {
    id: 'call-read',
    kind: 'tool_call',
    toolName: 'read_mcp_resource',
    text: JSON.stringify({ server: 'trendminer', uri: 'docs://missing' })
  },
  {
    id: 'result-read',
    kind: 'tool_result',
    toolName: 'read_mcp_resource',
    ok: false,
    durationMs: 40,
    text: 'Resource not found: docs://missing'
  }
];

const blob = 'A'.repeat(600);

/** Unbroken text in a tool call, resource result or answer wraps inside the trace instead of widening it. */
export const LongUnbrokenContent: Story = {
  args: {
    run: {
      ...run,
      finalAnswer: blob,
      conversation: [
        run.conversation[0],
        {
          id: 'call-blob',
          kind: 'tool_call',
          toolName: 'search_tags',
          text: JSON.stringify({ query: blob })
        },
        {
          id: 'result-blob',
          kind: 'tool_result',
          toolName: 'search_tags',
          ok: true,
          durationMs: 300,
          text: blob
        },
        {
          id: 'result-json',
          kind: 'tool_result',
          toolName: 'search_tags',
          ok: true,
          durationMs: 210,
          text: JSON.stringify({ hits: [{ name: blob, description: blob }] })
        },

        {
          id: 'call-skill',
          kind: 'tool_call',
          toolName: 'read_mcp_resource',
          text: JSON.stringify({
            server: 'trendminer',
            uri: 'skill://trendminer/tag-search/SKILL.md'
          })
        },
        {
          id: 'result-skill',
          kind: 'tool_result',
          toolName: 'read_mcp_resource',
          ok: true,
          durationMs: 90,
          text: `# Tag search\n\n${blob}`
        }
      ]
    }
  },
  play: async ({ canvas, userEvent, canvasElement }) => {
    await userEvent.click(canvas.getByRole('button', { name: /conversation trace/i }));
    for (const button of canvas.getAllByRole('button', { name: 'Show content' })) {
      await userEvent.click(button);
    }
    for (const button of canvas.getAllByRole('button', { name: 'Format JSON' })) {
      await userEvent.click(button);
    }
    const page = canvasElement.ownerDocument.documentElement;
    await expect(page.scrollWidth).toBeLessThanOrEqual(page.clientWidth);
  }
};

/** Listing resources, then a read that fails. Failed reads stay red like any failed tool result. */
export const ResourceListAndFailedRead: Story = {
  args: { run: { ...run, passed: false, conversation: [run.conversation[0], ...resourceCalls] } },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: /conversation trace/i }));
    await expect(canvas.getByText(/Resource list · trendminer · ok · 85ms/)).toBeVisible();
    await expect(canvas.getByText(/Resource · docs:\/\/missing · request/)).toBeVisible();
    await expect(canvas.getByText(/Resource · docs:\/\/missing · error · 40ms/)).toBeVisible();
  }
};
