import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { DEFAULT_AGENT_TOOL_OUTPUT_LIMITS } from '@/lib/data-sources/types';
import type { AgentContext } from '@/types/eval';

export function ToolOutputsEditor({
  id,
  enabled,
  config,
  disabled,
  onChange
}: {
  id: string;
  enabled: boolean;
  config?: AgentContext['tool_outputs'];
  disabled?: boolean;
  onChange: (patch: Partial<AgentContext>) => void;
}) {
  const updateConfig = (patch: NonNullable<AgentContext['tool_outputs']>) => {
    onChange({ tool_outputs: { ...config, ...patch } });
  };
  const updateNames = (field: 'tools' | 'exclude_tools', value: string) => {
    const names = [
      ...new Set(
        value
          .split('\n')
          .map((name) => name.trim())
          .filter(Boolean)
      )
    ];
    updateConfig({ [field]: names });
  };

  return (
    <div className="flex items-start gap-2">
      <Checkbox
        id={`judge-ctx-outputs-${id}`}
        checked={enabled}
        disabled={disabled}
        className="mt-0.5"
        onCheckedChange={(checked) => onChange({ include_tool_outputs: checked === true })}
      />
      <div className="min-w-0 flex-1 space-y-2">
        <Label htmlFor={`judge-ctx-outputs-${id}`} className="cursor-pointer text-xs font-medium">
          Include tool outputs
        </Label>
        <p className="text-[11px] text-muted-foreground">
          Sends results from selected tools to the judge. Leave the tool list blank to include all
          tools.
        </p>
        {enabled ? (
          <div className="space-y-2">
            <ToolNameList
              id={`judge-ctx-output-tools-${id}`}
              label="Tool names, one per line"
              value={config?.tools}
              disabled={disabled}
              onChange={(value) => updateNames('tools', value)}
            />
            <ToolNameList
              id={`judge-ctx-exclude-tools-${id}`}
              label="Exclude tools, one per line"
              value={config?.exclude_tools}
              disabled={disabled}
              onChange={(value) => updateNames('exclude_tools', value)}
            />
            <div className="grid gap-2 sm:grid-cols-2">
              <CharacterLimit
                id={`judge-ctx-per-output-${id}`}
                label="Per output character limit"
                min={1}
                value={
                  config?.max_chars_per_output ?? DEFAULT_AGENT_TOOL_OUTPUT_LIMITS.maxCharsPerOutput
                }
                disabled={disabled}
                onChange={(value) => updateConfig({ max_chars_per_output: value })}
              />
              <CharacterLimit
                id={`judge-ctx-total-${id}`}
                label="Total character limit"
                min={1}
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
        ) : null}
      </div>
    </div>
  );
}

function ToolNameList({
  id,
  label,
  value,
  disabled,
  onChange
}: {
  id: string;
  label: string;
  value?: string[];
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      <Textarea
        id={id}
        value={value?.join('\n') ?? ''}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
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
