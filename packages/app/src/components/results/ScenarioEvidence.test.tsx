import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ToolEventRow } from './ScenarioEvidence';

describe('ToolEventRow', () => {
  it('shows the raw content control before the content toggle', () => {
    render(
      <ToolEventRow
        variant="result_ok"
        title="Tool result · search · ok"
        text='{"ok":true}'
        copyLabel="tool result search"
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Format JSON' }));

    const showRaw = screen.getByRole('button', { name: 'Show raw' });
    const showContent = screen.getByRole('button', { name: 'Show content' });
    expect(showRaw.compareDocumentPosition(showContent)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('offers Format JSON for a JSON tool call too, but not for plain text', () => {
    const { rerender } = render(
      <ToolEventRow
        variant="call"
        title="Tool call · search"
        text='{"query":"a"}'
        copyLabel="tool call search"
      />
    );
    expect(screen.getByRole('button', { name: 'Format JSON' })).toBeInTheDocument();

    rerender(
      <ToolEventRow
        variant="call"
        title="Tool call · search"
        text="not json"
        copyLabel="tool call search"
      />
    );
    expect(screen.queryByRole('button', { name: 'Format JSON' })).not.toBeInTheDocument();
  });
});
