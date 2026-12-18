import { useState } from 'react';
import { Bot, ChevronDown } from 'lucide-react';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Badge } from '@/components/ui/badge';
import type { ScenarioRun } from '@/types/eval';
import { resourceRowInfoByItemId } from '@/lib/conversation-resource';
import { ConversationRow, ExpandableText } from '@/components/results/ScenarioEvidence';
import { CopyButton } from '@/components/CopyButton';

export function RunConversationPreview({
  run,
  fallbackUserPrompt
}: {
  run: ScenarioRun;
  fallbackUserPrompt?: string;
}) {
  const [finalOpen, setFinalOpen] = useState(true);
  const [conversationOpen, setConversationOpen] = useState(false);
  const resourceRows = resourceRowInfoByItemId(run.conversation);

  return (
    <div className="space-y-2">
      <Collapsible open={finalOpen} onOpenChange={setFinalOpen}>
        <div className="rounded-md border border-muted-foreground/20 bg-card p-2">
          <div className="mb-2 flex items-center justify-between gap-2">
            <CollapsibleTrigger asChild>
              <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left">
                <p className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform ${finalOpen ? 'rotate-180' : ''}`}
                  />
                  <Bot className="h-3.5 w-3.5" />
                  Final answer
                </p>
              </button>
            </CollapsibleTrigger>
            <CopyButton text={run.finalAnswer || ''} label="Final answer" iconOnly />
          </div>
          <CollapsibleContent>
            <ExpandableText
              text={run.finalAnswer || 'No final answer captured.'}
              maxLength={1200}
              className="text-xs text-foreground"
            />
          </CollapsibleContent>
        </div>
      </Collapsible>
      <Collapsible open={conversationOpen} onOpenChange={setConversationOpen}>
        <div className="rounded-md border border-muted-foreground/20 bg-card p-2">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <CollapsibleTrigger asChild>
              <button type="button" className="flex min-w-0 items-center gap-2 text-left">
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform ${
                    conversationOpen ? 'rotate-180' : ''
                  }`}
                />
                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Conversation trace
                </p>
              </button>
            </CollapsibleTrigger>
            <Badge variant="outline" className="h-5 text-[10px]">
              {run.toolCalls.length} tool calls
            </Badge>
          </div>
          <CollapsibleContent>
            <div className="space-y-2 rounded-md border bg-muted/20 p-2">
              {run.conversation.length === 0 ? (
                <p className="text-xs text-muted-foreground">No conversation trace captured.</p>
              ) : (
                run.conversation.map((item) => (
                  <ConversationRow
                    key={item.id}
                    item={item}
                    fallbackUserPrompt={fallbackUserPrompt}
                    resource={resourceRows.get(item.id)}
                    tokenPrefix="estimated "
                  />
                ))
              )}
            </div>
          </CollapsibleContent>
        </div>
      </Collapsible>
    </div>
  );
}
