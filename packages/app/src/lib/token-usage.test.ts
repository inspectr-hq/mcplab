import { describe, expect, it } from 'vitest';
import { sumTokenUsages } from './token-usage';

describe('token usage aggregation', () => {
  it('sums cache subsets without adding them to input totals again', () => {
    expect(
      sumTokenUsages([
        {
          inputTokens: 110,
          outputTokens: 5,
          totalTokens: 115,
          cacheReadTokens: 80,
          cacheWriteTokens: 20
        },
        { inputTokens: 90, outputTokens: 2, totalTokens: 92, cacheReadTokens: 70 }
      ])
    ).toEqual({
      inputTokens: 200,
      outputTokens: 7,
      totalTokens: 207,
      cacheReadTokens: 150,
      cacheWriteTokens: 20
    });
  });
});
