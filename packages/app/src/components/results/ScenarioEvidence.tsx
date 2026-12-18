import { useState } from 'react';
import { ArrowUpRight, Bot, BookOpen, CheckCircle2, Wrench, User, XCircle } from 'lucide-react';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { CopyButton } from '@/components/CopyButton';
import { Button } from '@/components/ui/button';
import { MarkdownContent } from '@/components/MarkdownContent';
import { formatTokenCount } from '@/lib/format-duration';
import { resourceKindLabel, type ResourceRowInfo } from '@/lib/conversation-resource';
import type { ConversationItem } from '@/types/eval';

export function ConversationRow({
  item,
  fallbackUserPrompt,
  resource,
  tokenPrefix = ''
}: {
  item: ConversationItem;
  fallbackUserPrompt?: string;
  /** Text before the token count in a tool row title, e.g. `estimated `. */
  tokenPrefix?: string;
  /** Set when the row is a resource or skill read; it gets its own title and style. */
  resource?: ResourceRowInfo;
}) {
  const resourceTitle = resource ? `${resourceKindLabel(resource.kind)} · ${resource.label}` : '';
  if (item.kind === 'tool_call') {
    const tokenSuffix = formatEstimatedTokenSuffix(item, 'input', tokenPrefix);
    return (
      <ToolEventRow
        variant="call"
        tone={resource ? 'resource' : undefined}
        icon={resource ? <ArrowUpRight className="h-3.5 w-3.5" /> : undefined}
        title={
          resource
            ? `${resourceTitle} · request${tokenSuffix}`
            : `Tool call · ${item.toolName || 'unknown'}${tokenSuffix}`
        }
        text={item.text}
        copyLabel={`tool call ${item.toolName || 'unknown'}`}
      />
    );
  }
  if (item.kind === 'tool_result') {
    const tokenSuffix = formatEstimatedTokenSuffix(item, 'output', tokenPrefix);
    const statusIcon = item.ok ? (
      resource ? (
        <BookOpen className="h-3.5 w-3.5" />
      ) : (
        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-300" />
      )
    ) : (
      <XCircle className="h-3.5 w-3.5 text-rose-700 dark:text-rose-300" />
    );
    return (
      <ToolEventRow
        variant={item.ok ? 'result_ok' : 'result_error'}
        tone={resource ? 'resource' : undefined}
        title={`${resource ? resourceTitle : `Tool result · ${item.toolName || 'unknown'}`} · ${item.ok ? 'ok' : 'error'}${
          typeof item.durationMs === 'number' ? ` · ${item.durationMs}ms` : ''
        }${tokenSuffix}`}
        text={item.text}
        icon={statusIcon}
        copyLabel={`tool result ${item.toolName || 'unknown'}`}
      />
    );
  }

  const isUser = item.kind === 'user_prompt';
  const normalizedItemText = normalizeConversationText(item.text, item.kind);
  const normalizedFallbackUserPrompt = fallbackUserPrompt
    ? normalizeConversationText(fallbackUserPrompt, 'user_prompt')
    : '';
  const displayText =
    isUser && !normalizedItemText && normalizedFallbackUserPrompt
      ? normalizedFallbackUserPrompt
      : normalizedItemText;
  const label = isUser ? 'User prompt' : item.kind === 'assistant_final' ? 'Agent final' : 'Agent';
  const Icon = isUser ? User : Bot;
  return (
    <div
      className={`flex min-w-0 items-start gap-2 text-xs ${isUser ? 'justify-end' : 'justify-start'}`}
    >
      {!isUser && (
        <div className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
          <Icon className="h-3 w-3" />
        </div>
      )}
      <div
        className={`min-w-0 max-w-[90%] rounded-md p-2 [overflow-wrap:anywhere] ${isUser ? 'bg-primary/10' : 'bg-muted/50'}`}
      >
        <div className="mb-1 flex items-center justify-between gap-2">
          <p
            className={`text-[11px] font-semibold text-muted-foreground ${isUser ? 'text-right' : ''}`}
          >
            {label}
          </p>
          <CopyButton text={displayText} label={label} iconOnly />
        </div>
        {isUser ? (
          <ExpandableText text={displayText} maxLength={280} className="text-xs" />
        ) : (
          <ExpandableText text={displayText} maxLength={500} className="text-xs" />
        )}
      </div>
      {isUser && (
        <div className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-primary/30 bg-primary/15 text-primary">
          <Icon className="h-3 w-3" />
        </div>
      )}
    </div>
  );
}

function formatEstimatedTokenSuffix(
  item: ConversationItem,
  mode: 'input' | 'output',
  prefix: string
): string {
  const value =
    mode === 'input' ? item.estimatedTokens?.inputTokens : item.estimatedTokens?.outputTokens;
  if (typeof value !== 'number') return '';
  return ` · ${prefix}${formatTokenCount(value)} tokens`;
}

function normalizeConversationText(text: string, kind: ConversationItem['kind']): string {
  const raw = String(text ?? '');
  const trimmedStart = raw.replace(/^\s+/, '');
  if (kind === 'user_prompt') {
    return trimmedStart.replace(/^user:\s*/i, '');
  }
  if (kind === 'assistant_final' || kind === 'assistant_thought') {
    return trimmedStart.replace(/^assistant:\s*/i, '');
  }
  return trimmedStart;
}

export function ToolEventRow({
  variant,
  title,
  text,
  icon,
  copyLabel,
  tone
}: {
  variant: 'call' | 'result_ok' | 'result_error';
  /** `resource` colors a resource or skill read violet and renders its non-JSON result as markdown. */
  tone?: 'resource';
  title: string;
  text: string;
  icon?: React.ReactNode;
  copyLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const [jsonFormatted, setJsonFormatted] = useState(false);
  const formattedJson = tryFormatJson(text);
  // Resource and skill reads share one color (violet) for the request and an ok result.
  const resourceStyle =
    'border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300';
  const styleByVariant = {
    call:
      tone === 'resource'
        ? resourceStyle
        : 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300',
    result_ok:
      tone === 'resource'
        ? resourceStyle
        : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    result_error: 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
  } as const;

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="min-w-0">
      <div
        className={`min-w-0 max-w-full rounded-md border p-2 text-xs ${styleByVariant[variant]}`}
      >
        <div className="flex items-center gap-2">
          <CollapsibleTrigger asChild>
            <button
              type="button"
              className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-sm text-left font-mono text-[11px] outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {icon ?? <Wrench className="h-3.5 w-3.5" />}
              <span className="truncate">{title}</span>
            </button>
          </CollapsibleTrigger>
          {formattedJson !== null && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 shrink-0 cursor-pointer px-2 text-[11px]"
              aria-pressed={jsonFormatted}
              onClick={() => setJsonFormatted((formatted) => !formatted)}
            >
              {jsonFormatted ? 'Show raw' : 'Format JSON'}
            </Button>
          )}
          <CollapsibleTrigger asChild>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 shrink-0 cursor-pointer px-2 text-[11px] font-semibold"
            >
              {open ? 'Hide content' : 'Show content'}
            </Button>
          </CollapsibleTrigger>
          <CopyButton text={text} label={copyLabel} iconOnly />
        </div>
        <CollapsibleContent>
          {/* Content can be one huge unbroken string: wrap it and scroll instead of widening the row. */}
          <div className="mt-2 max-h-96 overflow-auto rounded-md border bg-background p-2 text-foreground [overflow-wrap:anywhere]">
            {jsonFormatted && formattedJson !== null ? (
              <pre className="font-mono whitespace-pre-wrap">{formattedJson}</pre>
            ) : tone === 'resource' && variant === 'result_ok' && formattedJson === null ? (
              <MarkdownContent text={text} className="text-xs" />
            ) : (
              <p className="font-mono whitespace-pre-wrap">{text}</p>
            )}
          </div>
        </CollapsibleContent>
      </div>
    </Collapsible>
  );
}

function tryFormatJson(text: string): string | null {
  try {
    return JSON.stringify(JSON.parse(text), null, 2) ?? null;
  } catch {
    return null;
  }
}

export function ExpandableText({
  text,
  maxLength,
  className
}: {
  text: string;
  maxLength: number;
  className?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const isLong = text.length > maxLength;
  const display = expanded || !isLong ? text : `${text.slice(0, maxLength)}...`;

  return (
    <div className="min-w-0 [overflow-wrap:anywhere]">
      <MarkdownContent text={display} className={className} />
      {isLong && (
        <button
          type="button"
          className="mt-1 text-[11px] font-medium text-primary hover:underline"
          onClick={() => setExpanded((prev) => !prev)}
        >
          {expanded ? 'Show less' : 'Show all'}
        </button>
      )}
    </div>
  );
}
