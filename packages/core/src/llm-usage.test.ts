import { describe, expect, it } from 'vitest';
import {
  anthropicTokenUsage,
  openAiTokenUsage,
  promptCacheHitRate,
  sumLlmTokenUsage,
  toLangfuseUsage,
  toLangSmithUsage
} from './llm-usage.js';

describe('LLM token accounting', () => {
  it('includes Anthropic cache reads and writes in full input and total counts', () => {
    const usage = anthropicTokenUsage({
      input_tokens: 10,
      output_tokens: 5,
      cache_read_input_tokens: 80,
      cache_creation_input_tokens: 20,
      cache_creation: { ephemeral_5m_input_tokens: 15, ephemeral_1h_input_tokens: 5 }
    });
    expect(usage).toEqual({
      input_tokens: 110,
      output_tokens: 5,
      total_tokens: 115,
      cache_read_tokens: 80,
      cache_write_tokens: 20,
      cache_write_5m_tokens: 15,
      cache_write_1h_tokens: 5
    });
    expect(toLangSmithUsage(usage)).toEqual({
      input_tokens: 110,
      output_tokens: 5,
      total_tokens: 115,
      input_token_details: { cache_read: 80, cache_creation: 20 }
    });
    expect(toLangfuseUsage(usage)).toEqual({
      input: 10,
      output: 5,
      total: 115,
      input_cached_tokens: 80,
      input_cache_write_5m: 15,
      input_cache_write_1h: 5
    });
  });

  it('keeps OpenAI cache counts within the reported input total', () => {
    const usage = openAiTokenUsage({
      prompt_tokens: 100,
      completion_tokens: 5,
      total_tokens: 105,
      prompt_tokens_details: { cached_tokens: 60, cache_write_tokens: 10 }
    });
    expect(usage.input_tokens).toBe(100);
    expect(toLangfuseUsage(usage)).toEqual({
      input: 30,
      output: 5,
      total: 105,
      input_cached_tokens: 60,
      input_cache_write: 10
    });
  });

  it('preserves missing and zero cache counts', () => {
    expect(anthropicTokenUsage({ input_tokens: 2, output_tokens: 1 })).toEqual({
      input_tokens: 2,
      output_tokens: 1,
      total_tokens: 3
    });
    expect(toLangfuseUsage({ input_tokens: 2, cache_read_tokens: 0 })).toEqual({
      input: 2,
      input_cached_tokens: 0
    });
  });

  it('weights hit rate by input tokens and omits it when counts are missing', () => {
    const usages = [
      { input_tokens: 100, cache_read_tokens: 80 },
      { input_tokens: 50, cache_read_tokens: 10 }
    ];
    expect(sumLlmTokenUsage(usages)).toEqual({ input_tokens: 150, cache_read_tokens: 90 });
    expect(promptCacheHitRate(usages)).toBe(0.6);
    expect(promptCacheHitRate([...usages, { input_tokens: 20 }])).toBeUndefined();
    expect(promptCacheHitRate([])).toBeUndefined();
  });
});
