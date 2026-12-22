import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';

export type SkillManifestEntry = {
  path: string;
  bytes: number;
  sha256: string;
};

export type SkillManifest = {
  name: string;
  files: SkillManifestEntry[];
};

export type LoadedSkill = {
  name: string;
  frontmatterName?: string;
  description: string;
  /** All author-written frontmatter fields, passed through to Skills extension discovery. */
  frontmatter: Record<string, unknown>;
  /** Relative file paths within the skill directory, SKILL.md always first. */
  files: string[];
  manifest: SkillManifest;
};

export function resolveSkillsDir(): string {
  const override = process.env.MCPLAB_SKILLS_DIR?.trim();
  if (override) return resolve(override);
  const bundled = fileURLToPath(new URL('./skills', import.meta.url));
  if (existsSync(bundled)) return bundled;
  // Development runs load this module from src/, while production loads the
  // copied resources from dist/. Fall back to the repository skill source.
  const repositorySkills = fileURLToPath(new URL('../../../skills', import.meta.url));
  return existsSync(repositorySkills) ? repositorySkills : bundled;
}

function parseSkillFrontmatter(skillMdContent: string): {
  name?: string;
  description: string;
  fields: Record<string, unknown>;
} {
  const match = skillMdContent.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return { description: '', fields: {} };
  try {
    const frontmatter = parseYaml(match[1]);
    if (!frontmatter || typeof frontmatter !== 'object' || Array.isArray(frontmatter))
      return { description: '', fields: {} };
    const fields = frontmatter as Record<string, unknown>;
    const { name, description } = fields;
    return {
      name: typeof name === 'string' ? name.trim() || undefined : undefined,
      description: typeof description === 'string' ? description.trim() : '',
      fields
    };
  } catch {
    return { description: '', fields: {} };
  }
}

/** Lists files within a skill directory. Symlinks (files or directories) are skipped entirely. */
function listFilesRecursive(dir: string, base: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listFilesRecursive(abs, base));
    } else if (entry.isFile()) {
      out.push(relative(base, abs).split(sep).join('/'));
    }
  }
  return out.sort();
}

// Skill names and relative file paths are interpolated directly into `skill://<name>/<path>`
// resource URIs (see registerSkills below). Restricting both to a safe character set at load
// time guarantees every URI we build is parseable (e.g. `new URL('skill://my skill/SKILL.md')`
// throws) and avoids reserved/ambiguous characters, without needing to encode/decode later.
const SAFE_SKILL_NAME_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const SAFE_RELATIVE_FILE_PATH_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9._/-]*$/;

function loadSkill(skillsRoot: string, name: string, logger: Pick<Console, 'error'>): LoadedSkill {
  const dir = join(skillsRoot, name);
  const relativeFiles = listFilesRecursive(dir, dir).filter((relPath) => {
    if (SAFE_RELATIVE_FILE_PATH_PATTERN.test(relPath)) return true;
    logger.error(
      `[mcplab-mcp] skipping file '${relPath}' in skill '${name}': unsafe characters for a skill:// resource URI`
    );
    return false;
  });
  if (!relativeFiles.includes('SKILL.md')) {
    throw new Error(`Skill '${name}' is missing SKILL.md`);
  }
  const orderedFiles = ['SKILL.md', ...relativeFiles.filter((f) => f !== 'SKILL.md')];
  let skillMdContent = '';
  const manifestFiles: SkillManifestEntry[] = orderedFiles.map((relPath) => {
    const content = readFileSync(join(dir, relPath));
    if (relPath === 'SKILL.md') skillMdContent = content.toString('utf8');
    return {
      path: relPath,
      bytes: content.byteLength,
      sha256: createHash('sha256').update(content).digest('hex')
    };
  });
  const frontmatter = parseSkillFrontmatter(skillMdContent);
  return {
    name,
    frontmatterName: frontmatter.name,
    description: frontmatter.description,
    frontmatter: frontmatter.fields,
    files: orderedFiles,
    manifest: { name, files: manifestFiles }
  };
}

export function loadSkills(logger: Pick<Console, 'error'> = console): LoadedSkill[] {
  const skillsRoot = resolveSkillsDir();
  if (!existsSync(skillsRoot)) {
    logger.error(
      `[mcplab-mcp] skills directory not found at ${skillsRoot}; skipping skill registration. Reinstall the package or set MCPLAB_SKILLS_DIR.`
    );
    return [];
  }
  const names = readdirSync(skillsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const skills: LoadedSkill[] = [];
  for (const name of names) {
    if (!SAFE_SKILL_NAME_PATTERN.test(name)) {
      logger.error(
        `[mcplab-mcp] skipping skill '${name}': name contains characters unsafe for a skill:// resource URI`
      );
      continue;
    }
    try {
      skills.push(loadSkill(skillsRoot, name, logger));
    } catch (error) {
      logger.error(`[mcplab-mcp] failed to load skill '${name}':`, error);
    }
  }
  return skills;
}

export function readSkillFile(name: string, file: string): string {
  const skillsRoot = resolve(resolveSkillsDir());
  const dir = resolve(join(skillsRoot, name));
  const dirWithinRoot = dir === skillsRoot || dir.startsWith(skillsRoot + sep);
  if (!dirWithinRoot || !existsSync(dir) || !statSync(dir).isDirectory()) {
    throw new Error(`Unknown skill: ${name}`);
  }
  // Re-check containment against realpaths: `dir` itself, or any path segment
  // leading up to it, could be a symlink that lands outside `skillsRoot` even
  // though the lexical (pre-symlink-resolution) path above looked contained.
  const realSkillsRoot = realpathSync(skillsRoot);
  const realDir = realpathSync(dir);
  const dirReallyWithinRoot =
    realDir === realSkillsRoot || realDir.startsWith(realSkillsRoot + sep);
  if (!dirReallyWithinRoot) {
    throw new Error(`Unknown skill: ${name}`);
  }

  const target = resolve(join(dir, file));
  const withinDir = target === dir || target.startsWith(dir + sep);
  if (!withinDir || !existsSync(target)) {
    throw new Error(`Unknown skill file: ${name}/${file}`);
  }
  // Same idea as above: `target` may look lexically contained in `dir` while
  // actually resolving (via a symlinked leaf file OR a symlinked intermediate
  // directory, e.g. `shared/secret.txt` where `shared` is a symlink) to a
  // location outside `realDir`. Comparing realpaths catches both cases.
  const realTarget = realpathSync(target);
  const reallyWithinDir = realTarget === realDir || realTarget.startsWith(realDir + sep);
  if (!reallyWithinDir || !statSync(realTarget).isFile()) {
    throw new Error(`Unknown skill file: ${name}/${file}`);
  }
  return readFileSync(target, 'utf8');
}

export type MinimalResourceServer = {
  registerResource: (
    name: string,
    uri: string,
    config: { title?: string; description?: string; mimeType?: string },
    readCallback: (
      uri: URL
    ) => Promise<{ contents: Array<{ uri: string; mimeType?: string; text: string }> }>
  ) => unknown;
};

function mimeTypeFor(relPath: string): string {
  if (relPath === '_manifest') return 'application/json';
  if (relPath.endsWith('.md')) return 'text/markdown';
  if (relPath.endsWith('.json')) return 'application/json';
  return 'text/plain';
}

/**
 * Registers each loaded skill's files (plus a `_manifest` resource with sha256 hashes) as
 * MCP resources under `skill://<name>/<relative-path>` URIs, so MCP clients can fetch skill
 * content directly. Content is served via `readSkillFile`, which re-applies path-traversal
 * and symlink-escape protections on every read (the file list here is only used to build URIs).
 */
export function registerSkills(
  server: MinimalResourceServer,
  logger: Pick<Console, 'error'> = console
): LoadedSkill[] {
  const skills = loadSkills(logger);
  const registered: LoadedSkill[] = [];
  for (const skill of skills) {
    // Isolate one skill's resource registration from the rest, mirroring loadSkills' per-skill
    // try/catch above: a single bad skill (e.g. a URI collision from a file literally named
    // `_manifest`, which registerResource rejects as a duplicate) must not crash registration
    // for every other skill, or the whole server, since this runs from createConfiguredServer().
    try {
      for (const relPath of skill.files) {
        const uri = `skill://${skill.name}/${relPath}`;
        const mimeType = mimeTypeFor(relPath);
        const isSkillDocument = relPath === 'SKILL.md';
        server.registerResource(
          isSkillDocument
            ? (skill.frontmatterName ?? skill.name)
            : `skill-${skill.name}-${relPath}`,
          uri,
          isSkillDocument
            ? { description: skill.description || undefined, mimeType }
            : { title: `${skill.name}: ${relPath}`, mimeType },
          async () => ({
            contents: [{ uri, mimeType, text: readSkillFile(skill.name, relPath) }]
          })
        );
      }
      const manifestUri = `skill://${skill.name}/_manifest`;
      server.registerResource(
        `skill-${skill.name}-manifest`,
        manifestUri,
        { title: `${skill.name}: manifest`, mimeType: 'application/json' },
        async () => ({
          contents: [
            {
              uri: manifestUri,
              mimeType: 'application/json',
              text: JSON.stringify(skill.manifest, null, 2)
            }
          ]
        })
      );
      registered.push(skill);
    } catch (error) {
      logger.error(`[mcplab-mcp] failed to register resources for skill '${skill.name}':`, error);
    }
  }
  return registered;
}

/** MCP Skills extension (beta): https://skills.extensions.modelcontextprotocol.io/specification/beta/skills */
export const SKILLS_EXTENSION_ID = 'io.modelcontextprotocol/skills';
const SKILL_CACHE = { ttlMs: 300_000, cacheScope: 'public' } as const;
const MAX_SKILL_RESOURCES = 512;
const MAX_SKILL_BYTES = 16 * 1024 * 1024;

export type SkillDiscoveryEntry = {
  uri: string;
  frontmatter: Record<string, unknown> & { name: string; description: string };
  resources: Array<{ uri: string; digest: string; size: number }>;
};

/**
 * The Skills extension entry for a served skill, or undefined when the skill cannot be
 * advertised: its frontmatter must name the skill directory and describe it, and the files
 * must stay within the per-skill limits.
 */
export function toSkillDiscoveryEntry(skill: LoadedSkill): SkillDiscoveryEntry | undefined {
  const files = skill.manifest.files;
  const totalBytes = files.reduce((sum, file) => sum + file.bytes, 0);
  if (
    skill.frontmatterName !== skill.name ||
    !skill.description ||
    files.length > MAX_SKILL_RESOURCES ||
    totalBytes > MAX_SKILL_BYTES
  )
    return undefined;
  return {
    uri: `skill://${skill.name}/SKILL.md`,
    frontmatter: { ...skill.frontmatter, name: skill.name, description: skill.description },
    resources: files.map((file) => ({
      uri: `skill://${skill.name}/${file.path}`,
      digest: `sha256:${file.sha256}`,
      size: file.bytes
    }))
  };
}

export type MinimalRequestServer = Pick<Server, 'registerCapabilities' | 'setRequestHandler'>;

const SkillsListRequestSchema = z.object({
  method: z.literal('skills/list'),
  params: z.object({ cursor: z.string().optional() }).passthrough().optional()
});
const SkillsGetRequestSchema = z.object({
  method: z.literal('skills/get'),
  params: z.object({ uri: z.string() }).passthrough()
});

/**
 * Advertises the Skills extension and serves `skills/list` and `skills/get` for the skills whose
 * resources are registered. Files are still read through `resources/read`. Request `_meta` is
 * accepted when present but not required, so clients on the current protocol can discover skills.
 */
export function registerSkillDiscovery(
  server: MinimalRequestServer,
  skills: LoadedSkill[],
  logger: Pick<Console, 'error'> = console
): SkillDiscoveryEntry[] {
  const entries: SkillDiscoveryEntry[] = [];
  for (const skill of skills) {
    const entry = toSkillDiscoveryEntry(skill);
    if (entry) entries.push(entry);
    else
      logger.error(
        `[mcplab-mcp] not advertising skill '${skill.name}' via ${SKILLS_EXTENSION_ID}: frontmatter name/description or size limits do not meet the extension requirements`
      );
  }
  server.registerCapabilities({ extensions: { [SKILLS_EXTENSION_ID]: {} } });
  server.setRequestHandler(SkillsListRequestSchema, async (request) => {
    // All skills fit on one page; no cursor is ever issued.
    if (request.params?.cursor !== undefined)
      throw new McpError(ErrorCode.InvalidParams, 'Unknown skills/list cursor.');
    return { resultType: 'complete', skills: entries, ...SKILL_CACHE };
  });
  server.setRequestHandler(SkillsGetRequestSchema, async (request) => {
    const skill = entries.find((entry) => entry.uri === request.params.uri);
    if (!skill) throw new McpError(ErrorCode.InvalidParams, `Unknown skill: ${request.params.uri}`);
    return { resultType: 'complete', skill, ...SKILL_CACHE };
  });
  return entries;
}
