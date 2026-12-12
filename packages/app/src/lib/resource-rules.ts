import {
  discoverMcpCatalogSkills,
  isResourceCheckType,
  type McpServerCatalog,
  type ResourceCheckType
} from '@/lib/data-sources/types';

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

export interface ResourceSuggestions {
  /** Readable resource URIs, excluding skill manifests. */
  resources: string[];
  /** `SKILL.md` URIs of the skills the servers publish. */
  skills: string[];
}

/** Collects suggestion URIs from discovered server catalogs, sorted and without duplicates. */
export function collectResourceSuggestions(
  catalogs: Array<McpServerCatalog | undefined>
): ResourceSuggestions {
  const resources = new Set<string>();
  const skills = new Set<string>();
  for (const catalog of catalogs) {
    if (!catalog) continue;
    if (catalog.resources.status === 'ready') {
      for (const { uri } of catalog.resources.items)
        if (!uri.endsWith('/_manifest')) resources.add(uri);
    }
    for (const skill of discoverMcpCatalogSkills(catalog)) skills.add(skill.instructions.uri);
  }
  const sorted = (values: Set<string>) => [...values].sort((a, b) => a.localeCompare(b));
  return { resources: sorted(resources), skills: sorted(skills) };
}

export function isSkillRuleType(type: ResourceCheckType): boolean {
  return type === 'required_skill' || type === 'forbidden_skill';
}
