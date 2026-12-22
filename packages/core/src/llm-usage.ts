import type { LlmTokenUsage } from './types.js';

export function sumLlmTokenUsage(
  usages: Array<LlmTokenUsage | undefined>
): LlmTokenUsage | undefined {
  const total: LlmTokenUsage = {};
  const fields = [
    'input_tokens',
    'output_tokens',
    'total_tokens',
    'cache_read_tokens',
    'cache_write_tokens',
    'cache_write_5m_tokens',
    'cache_write_1h_tokens'
  ] as const;
  for (const usage of usages) {
    if (!usage) continue;
    for (const field of fields) {
      const count = usage[field];
      if (typeof count === 'number') total[field] = (total[field] ?? 0) + count;
    }
  }
  return Object.keys(total).length ? total : undefined;
}

export function promptCacheHitRate(usages: Array<LlmTokenUsage | undefined>): number | undefined {
  if (
    usages.some(
      (usage) => usage?.input_tokens === undefined || usage.cache_read_tokens === undefined
    )
  )
    return undefined;
  const usage = sumLlmTokenUsage(usages);
  if (!usage?.input_tokens || usage.cache_read_tokens === undefined) return undefined;
  return usage.cache_read_tokens / usage.input_tokens;
}

export function openAiTokenUsage(usage: {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  prompt_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number } | null;
}): LlmTokenUsage {
  const details = usage.prompt_tokens_details;
  return {
    input_tokens: usage.prompt_tokens,
    output_tokens: usage.completion_tokens,
    total_tokens: usage.total_tokens,
    ...(typeof details?.cached_tokens === 'number'
      ? { cache_read_tokens: details.cached_tokens }
      : {}),
    ...(typeof details?.cache_write_tokens === 'number'
      ? { cache_write_tokens: details.cache_write_tokens }
      : {})
  };
}

export function anthropicTokenUsage(usage: {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_creation?: { ephemeral_5m_input_tokens: number; ephemeral_1h_input_tokens: number } | null;
}): LlmTokenUsage {
  const input =
    usage.input_tokens +
    (usage.cache_read_input_tokens ?? 0) +
    (usage.cache_creation_input_tokens ?? 0);
  return {
    input_tokens: input,
    output_tokens: usage.output_tokens,
    total_tokens: input + usage.output_tokens,
    ...(typeof usage.cache_read_input_tokens === 'number'
      ? { cache_read_tokens: usage.cache_read_input_tokens }
      : {}),
    ...(typeof usage.cache_creation_input_tokens === 'number'
      ? { cache_write_tokens: usage.cache_creation_input_tokens }
      : {}),
    ...(usage.cache_creation
      ? {
          cache_write_5m_tokens: usage.cache_creation.ephemeral_5m_input_tokens,
          cache_write_1h_tokens: usage.cache_creation.ephemeral_1h_input_tokens
        }
      : {})
  };
}

export function toLangSmithUsage(usage: LlmTokenUsage) {
  return {
    input_tokens: usage.input_tokens,
    output_tokens: usage.output_tokens,
    total_tokens: usage.total_tokens,
    ...((usage.cache_read_tokens !== undefined || usage.cache_write_tokens !== undefined) && {
      input_token_details: {
        ...(usage.cache_read_tokens !== undefined ? { cache_read: usage.cache_read_tokens } : {}),
        ...(usage.cache_write_tokens !== undefined
          ? { cache_creation: usage.cache_write_tokens }
          : {})
      }
    })
  };
}

export function toLangfuseUsage(usage: LlmTokenUsage): Record<string, number> {
  const {
    input_tokens,
    output_tokens,
    total_tokens,
    cache_read_tokens,
    cache_write_tokens,
    cache_write_5m_tokens,
    cache_write_1h_tokens
  } = usage;
  const counts: Record<string, number> = {};
  if (input_tokens !== undefined)
    counts.input = input_tokens - (cache_read_tokens ?? 0) - (cache_write_tokens ?? 0);
  if (output_tokens !== undefined) counts.output = output_tokens;
  if (total_tokens !== undefined) counts.total = total_tokens;
  if (cache_read_tokens !== undefined) counts.input_cached_tokens = cache_read_tokens;
  if (cache_write_tokens !== undefined) {
    if (cache_write_5m_tokens !== undefined) counts.input_cache_write_5m = cache_write_5m_tokens;
    if (cache_write_1h_tokens !== undefined) counts.input_cache_write_1h = cache_write_1h_tokens;
    const remaining =
      cache_write_tokens - (cache_write_5m_tokens ?? 0) - (cache_write_1h_tokens ?? 0);
    if (remaining > 0) counts.input_cache_write = remaining;
  }
  return counts;
}
