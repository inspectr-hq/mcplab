import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { PromptCacheSettings } from './PromptCacheSettings';
import { PromptCacheUsage } from './PromptCacheUsage';

it('enables caching with the default lifetime and removes the setting when disabled', () => {
  const onChange = vi.fn();
  const { rerender } = render(<PromptCacheSettings onChange={onChange} />);
  fireEvent.click(screen.getByRole('switch', { name: 'Prompt caching' }));
  expect(onChange).toHaveBeenLastCalledWith({ enabled: true, ttl: '5m' });
  rerender(<PromptCacheSettings value={{ enabled: true, ttl: '1h' }} onChange={onChange} />);
  expect(screen.getByRole('combobox', { name: 'Cache lifetime' })).toHaveTextContent('1 hour');
  fireEvent.click(screen.getByRole('switch', { name: 'Prompt caching' }));
  expect(onChange).toHaveBeenLastCalledWith(undefined);
});

it('shows reported cache counts including zero and hides unavailable metrics', () => {
  const { rerender } = render(
    <PromptCacheUsage usage={{ inputTokens: 10, outputTokens: 2, totalTokens: 12 }} />
  );
  expect(screen.queryByText('Prompt cache')).not.toBeInTheDocument();
  rerender(
    <PromptCacheUsage
      usage={{
        inputTokens: 10,
        outputTokens: 2,
        totalTokens: 12,
        cacheReadTokens: 0,
        cacheWriteTokens: 8
      }}
    />
  );
  expect(screen.getByText('Read tokens').nextElementSibling).toHaveTextContent('0');
  expect(screen.getByText('Write tokens').nextElementSibling).toHaveTextContent('8');
});

it('hides unavailable or unsupported caching and displays reported zero activity', () => {
  const { rerender } = render(<PromptCacheUsage availability="unavailable" />);
  expect(screen.queryByText('Prompt cache')).not.toBeInTheDocument();
  rerender(
    <PromptCacheUsage
      availability="unsupported"
      usage={{ inputTokens: 10, outputTokens: 2, totalTokens: 12, cacheReadTokens: 0 }}
    />
  );
  expect(screen.queryByText('Prompt cache')).not.toBeInTheDocument();
  rerender(
    <PromptCacheUsage
      usage={{
        inputTokens: 10,
        outputTokens: 2,
        totalTokens: 12,
        cacheReadTokens: 0,
        cacheWriteTokens: 0
      }}
    />
  );
  expect(screen.getByText('No cache activity')).toBeInTheDocument();
});

it('omits missing cache metrics while retaining reported zero counts', () => {
  render(
    <PromptCacheUsage
      usage={{ inputTokens: 500, outputTokens: 50, totalTokens: 550, cacheReadTokens: 0 }}
    />
  );
  expect(screen.getByText('Read tokens').nextElementSibling).toHaveTextContent('0');
  expect(screen.queryByText('Write tokens')).not.toBeInTheDocument();
  expect(screen.queryByText('n/a')).not.toBeInTheDocument();
});
