import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatTokenCount } from '@/lib/format-duration';
import type { TokenUsage } from '@/types/eval';

export function PromptCacheUsage({
  usage,
  availability
}: {
  usage?: TokenUsage | null;
  availability?: 'unavailable' | 'unsupported';
}) {
  const hasMetrics = usage?.cacheReadTokens !== undefined || usage?.cacheWriteTokens !== undefined;
  if (availability || !hasMetrics) return null;
  const noActivity = usage?.cacheReadTokens === 0 && usage?.cacheWriteTokens === 0;

  return (
    <Card>
      <CardHeader className="p-2.5 pb-0">
        <CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
          Prompt cache
        </CardTitle>
      </CardHeader>
      {noActivity ? (
        <CardContent className="p-2.5 pt-2 text-sm text-muted-foreground">
          No cache activity
        </CardContent>
      ) : (
        <CardContent className="grid grid-cols-2 gap-3 p-2.5 pt-2">
          {usage?.cacheReadTokens !== undefined && (
            <div>
              <p className="text-xs text-muted-foreground">Read tokens</p>
              <p className="font-mono text-sm">{formatTokenCount(usage.cacheReadTokens)}</p>
            </div>
          )}
          {usage?.cacheWriteTokens !== undefined && (
            <div>
              <p className="text-xs text-muted-foreground">Write tokens</p>
              <p className="font-mono text-sm">{formatTokenCount(usage.cacheWriteTokens)}</p>
            </div>
          )}
        </CardContent>
      )}
    </Card>
  );
}
