import { useState } from 'react';
import { ToolNameInput, type ToolNameInputProps } from '@/components/config-editor/ToolNameInput';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DEFAULT_AGENT_TOOL_OUTPUT_LIMITS } from '@/lib/data-sources/types';
import type { AgentContext } from '@/types/eval';

type ToolSuggestions = Pick<
  ToolNameInputProps,
  'availableTools' | 'loading' | 'error' | 'canLoadTools' | 'onLoadTools'
>;

export function ToolOutputsEditor({
  id,
  enabled,
  config,
  disabled,
  toolSuggestions,
  onChange
}: {
  id: string;
  enabled: boolean;
  config?: AgentContext['tool_output_options'];
  disabled?: boolean;
  toolSuggestions: ToolSuggestions;
  onChange: (patch: Partial<AgentContext>) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const summary = toolOutputSummary(config);
  const settingsId = `judge-ctx-output-settings-${id}`;
  const updateConfig = (patch: NonNullable<AgentContext['tool_output_options']>) => {
    onChange({ tool_output_options: { ...config, ...patch } });
  };
  return (
    <div className="flex items-start gap-2">
      <Checkbox
        id={`judge-ctx-outputs-${id}`}
        checked={enabled}
        disabled={disabled}
        className="mt-0.5"
        onCheckedChange={(checked) => {
          if (checked !== true) setExpanded(false);
          onChange({ include_tool_outputs: checked === true });
        }}
      />
      <div className="min-w-0 flex-1 space-y-1">
        <Label htmlFor={`judge-ctx-outputs-${id}`} className="cursor-pointer text-xs font-medium">
          Include tool outputs
        </Label>
        <p className="text-[11px] text-muted-foreground">
          Sends MCP tool results to the judge so it can verify what the tools returned.
        </p>
        {enabled && !expanded && summary && (
          <p className="break-words text-[11px] text-muted-foreground">{summary}</p>
        )}
        {enabled && (
          <details onToggle={(event) => setExpanded(event.currentTarget.open)}>
            <summary className="w-fit cursor-pointer text-xs text-muted-foreground hover:text-foreground">
              Tool output settings
            </summary>
            <div id={settingsId} className="space-y-2 pt-2">
              <ToolNameList
                label="Included tools"
                inputLabel="Tool to include"
                emptyText="All tools are included by default."
                value={config?.tools}
                disabled={disabled}
                toolSuggestions={toolSuggestions}
                onChange={(tools) => updateConfig({ tools })}
              />
              <ToolNameList
                label="Excluded tools"
                inputLabel="Tool to exclude"
                emptyText="No exclusions."
                value={config?.exclude_tools}
                disabled={disabled}
                toolSuggestions={toolSuggestions}
                onChange={(exclude_tools) => updateConfig({ exclude_tools })}
              />
              <div className="grid gap-2 sm:grid-cols-2">
                <CharacterLimit
                  id={`judge-ctx-per-output-${id}`}
                  label="Per output character limit"
                  min={1}
                  value={
                    config?.max_chars_per_output ??
                    DEFAULT_AGENT_TOOL_OUTPUT_LIMITS.maxCharsPerOutput
                  }
                  disabled={disabled}
                  onChange={(value) => updateConfig({ max_chars_per_output: value })}
                />
                <CharacterLimit
                  id={`judge-ctx-total-${id}`}
                  label="Total character limit"
                  min={DEFAULT_AGENT_TOOL_OUTPUT_LIMITS.minCharsTotal}
                  value={config?.max_chars_total ?? DEFAULT_AGENT_TOOL_OUTPUT_LIMITS.maxCharsTotal}
                  disabled={disabled}
                  onChange={(value) => updateConfig({ max_chars_total: value })}
                />
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <OptionSelect
                  id={`judge-ctx-prefer-${id}`}
                  label="Preferred result format"
                  value={config?.prefer ?? 'structured'}
                  disabled={disabled}
                  onChange={(value) => updateConfig({ prefer: value as 'structured' | 'text' })}
                  options={[
                    ['structured', 'Structured content when available'],
                    ['text', 'Text content']
                  ]}
                />
                <OptionSelect
                  id={`judge-ctx-errors-${id}`}
                  label="Error result handling"
                  value={config?.include_errors ?? 'always'}
                  disabled={disabled}
                  onChange={(value) =>
                    updateConfig({ include_errors: value as 'always' | 'if_space' | 'never' })
                  }
                  options={[
                    ['always', 'Prioritize errors'],
                    ['if_space', 'Include in call order'],
                    ['never', 'Exclude errors']
                  ]}
                />
              </div>
            </div>
          </details>
        )}
      </div>
    </div>
  );
}

function toolOutputSummary(config: AgentContext['tool_output_options']): string {
  const included = config?.tools?.join(', ') || 'all used tools';
  const excluded = config?.exclude_tools?.join(', ');
  return [`Included tools: ${included}`, ...(excluded ? [`Excluded tools: ${excluded}`] : [])].join(
    ' · '
  );
}

function ToolNameList({
  label,
  inputLabel,
  emptyText,
  value = [],
  disabled,
  toolSuggestions,
  onChange
}: {
  label: string;
  inputLabel: string;
  emptyText: string;
  value?: string[];
  disabled?: boolean;
  toolSuggestions: ToolSuggestions;
  onChange: (value: string[]) => void;
}) {
  const [draft, setDraft] = useState('');
  const name = draft.trim();
  const canAdd = Boolean(name) && !value.includes(name);
  const addTool = () => {
    if (!canAdd) return;
    onChange([...value, name]);
    setDraft('');
  };
  const availableTools = toolSuggestions.availableTools?.filter((tool) => !value.includes(tool));

  return (
    <fieldset className="min-w-0 space-y-1">
      <legend className="text-xs font-medium">{label}</legend>
      {value.length > 0 ? (
        <ul className="flex flex-wrap gap-1">
          {value.map((tool) => (
            <li
              key={tool}
              className="inline-flex max-w-full items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-xs"
            >
              <span className="break-all">{tool}</span>
              {!disabled && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-5 w-5 shrink-0"
                  aria-label={`Remove ${tool} from ${label.toLowerCase()}`}
                  onClick={() => onChange(value.filter((current) => current !== tool))}
                >
                  ×
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">{emptyText}</p>
      )}
      {!disabled && (
        <div className="flex w-full max-w-md items-center gap-2">
          <ToolNameInput
            {...toolSuggestions}
            availableTools={availableTools ?? null}
            value={draft}
            onChange={setDraft}
            onEnter={addTool}
            inputLabel={inputLabel}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 shrink-0"
            aria-label={`Add ${inputLabel.toLowerCase()}`}
            disabled={!canAdd}
            onClick={addTool}
          >
            Add
          </Button>
        </div>
      )}
    </fieldset>
  );
}

function CharacterLimit({
  id,
  label,
  min,
  value,
  disabled,
  onChange
}: {
  id: string;
  label: string;
  min: number;
  value: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      <Input
        id={id}
        type="number"
        min={min}
        value={value}
        disabled={disabled}
        onChange={(event) => {
          const next = Number(event.target.value);
          if (Number.isInteger(next) && next >= min) onChange(next);
        }}
      />
    </div>
  );
}

function OptionSelect({
  id,
  label,
  value,
  disabled,
  onChange,
  options
}: {
  id: string;
  label: string;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
  options: Array<[string, string]>;
}) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      <select
        id={id}
        className="h-8 w-full rounded-md border bg-background px-2 text-xs"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map(([optionValue, optionLabel]) => (
          <option key={optionValue} value={optionValue}>
            {optionLabel}
          </option>
        ))}
      </select>
    </div>
  );
}
