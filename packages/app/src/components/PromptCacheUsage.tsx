import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatTokenCount } from '@/lib/format-duration';
import type { TokenUsage } from '@/types/eval';

export function PromptCacheUsage({ usage }: { usage?: TokenUsage | null }) {
  if (usage?.cacheReadTokens === undefined && usage?.cacheWriteTokens === undefined) return null;

  return (
    <Card>
      <CardHeader className="p-2.5 pb-0">
        <CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
          Prompt cache
        </CardTitle>
      </CardHeader>
      <CardContent className="grid grid-cols-2 gap-3 p-2.5 pt-2">
        <div>
          <p className="text-xs text-muted-foreground">Read tokens</p>
          <p className="font-mono text-sm">{formatTokenCount(usage?.cacheReadTokens)}</p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">Write tokens</p>
          <p className="font-mono text-sm">{formatTokenCount(usage?.cacheWriteTokens)}</p>
        </div>
      </CardContent>
    </Card>
  );
}
