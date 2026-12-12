import { isResourceCheckType, type ResourceCheckType } from '@/lib/data-sources/types';

export const RESOURCE_RULE_OPTIONS: ReadonlyArray<{ type: ResourceCheckType; label: string }> = [
  { type: 'required_resource', label: 'Required Resource' },
  { type: 'forbidden_resource', label: 'Forbidden Resource' },
  { type: 'required_skill', label: 'Required Skill' },
  { type: 'forbidden_skill', label: 'Forbidden Skill' }
];

export const isResourceRuleType = (type: string): type is ResourceCheckType =>
  isResourceCheckType(type);

/** Mirrors core validation: one URI without spaces; skills name their `SKILL.md` file. */
export function isAddableResourceUri(type: ResourceCheckType, value: string): boolean {
  const uri = value.trim();
  if (!uri || /\s/.test(uri)) return false;
  return type === 'required_skill' || type === 'forbidden_skill' ? uri.endsWith('/SKILL.md') : true;
}

export function resourceUriPlaceholder(type: ResourceCheckType): string {
  return type === 'required_skill' || type === 'forbidden_skill'
    ? 'skill://name/SKILL.md'
    : 'Resource URI (e.g. docs://guide.md)';
}
