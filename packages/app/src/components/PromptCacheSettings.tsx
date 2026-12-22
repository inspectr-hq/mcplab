import { useId } from 'react';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select';
import type { CoreLlmAgentConfig } from '@/lib/data-sources/types';

type PromptCache = CoreLlmAgentConfig['prompt_cache'];

export function PromptCacheSettings({
  value,
  onChange
}: {
  value?: PromptCache;
  onChange: (value: PromptCache) => void;
}) {
  const id = useId();
  const enabled = value?.enabled === true;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div className="space-y-1">
          <Label htmlFor={id}>Prompt caching</Label>
          <p className="text-xs text-muted-foreground">Cache stable Anthropic prompt prefixes.</p>
        </div>
        <Switch
          id={id}
          checked={enabled}
          onCheckedChange={(checked) =>
            onChange(checked ? { enabled: true, ttl: value?.ttl ?? '5m' } : undefined)
          }
        />
      </div>
      {enabled && (
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-ttl`}>Cache lifetime</Label>
          <Select
            value={value?.ttl ?? '5m'}
            onValueChange={(ttl: '5m' | '1h') => onChange({ enabled: true, ttl })}
          >
            <SelectTrigger id={`${id}-ttl`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="5m">5 minutes</SelectItem>
              <SelectItem value="1h">1 hour</SelectItem>
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">One-hour cache writes cost more.</p>
        </div>
      )}
    </div>
  );
}
