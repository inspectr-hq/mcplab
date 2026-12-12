import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

const originalEnv = { ...process.env };
const roots: string[] = [];

afterEach(() => {
  for (const key of Object.keys(process.env)) {
    if (!(key in originalEnv)) delete process.env[key];
  }
  Object.assign(process.env, originalEnv);
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function makeFixtureSkillsDir(): string {
  const root = mkdtempSync(join(tmpdir(), 'mcplab-skills-'));
  roots.push(root);
  const skillDir = join(root, 'demo-skill');
  mkdirSync(join(skillDir, 'references'), { recursive: true });
  writeFileSync(
    join(skillDir, 'SKILL.md'),
    '---\nname: demo-skill\ndescription: A demo skill for tests.\n---\n\n# Demo Skill\n'
  );
  writeFileSync(join(skillDir, 'references', 'notes.md'), '# Notes\n');
  process.env.MCPLAB_SKILLS_DIR = root;
  return root;
}

describe('loadSkills', () => {
  it('falls back to repository skills when running from source', async () => {
    delete process.env.MCPLAB_SKILLS_DIR;
    const { resolveSkillsDir } = await import('./skills.js');
    expect(resolveSkillsDir()).toMatch(/(?:^|\/)skills$/);
  });

  it('loads a skill with description parsed from frontmatter and SKILL.md listed first', async () => {
    makeFixtureSkillsDir();
    const { loadSkills } = await import('./skills.js');
    const skills = loadSkills();
    expect(skills).toHaveLength(1);
    expect(skills[0].name).toBe('demo-skill');
    expect(skills[0].description).toBe('A demo skill for tests.');
    expect(skills[0].files[0]).toBe('SKILL.md');
    expect(skills[0].files).toContain('references/notes.md');
  });

  it('computes a stable sha256 manifest across repeated loads', async () => {
    makeFixtureSkillsDir();
    const { loadSkills } = await import('./skills.js');
    const first = loadSkills();
    const second = loadSkills();
    expect(first[0].manifest).toEqual(second[0].manifest);
    const skillMdEntry = first[0].manifest.files.find((f) => f.path === 'SKILL.md');
    expect(skillMdEntry?.sha256).toMatch(/^[0-9a-f]{64}$/);
    const expectedHash = createHash('sha256')
      .update('---\nname: demo-skill\ndescription: A demo skill for tests.\n---\n\n# Demo Skill\n')
      .digest('hex');
    expect(skillMdEntry?.sha256).toBe(expectedHash);
  });

  it('returns an empty list and does not throw when the skills directory is missing', async () => {
    process.env.MCPLAB_SKILLS_DIR = join(tmpdir(), 'does-not-exist-mcplab-skills');
    const { loadSkills } = await import('./skills.js');
    expect(loadSkills({ error: () => {} })).toEqual([]);
  });

  it('returns an empty list and does not throw when the skills directory exists but has no subdirectories', async () => {
    const root = mkdtempSync(join(tmpdir(), 'mcplab-skills-empty-'));
    roots.push(root);
    process.env.MCPLAB_SKILLS_DIR = root;
    const { loadSkills } = await import('./skills.js');
    expect(loadSkills({ error: () => {} })).toEqual([]);
  });

  it('skips a skill subdirectory missing SKILL.md and still returns valid skills', async () => {
    const root = makeFixtureSkillsDir();
    mkdirSync(join(root, 'broken-skill'), { recursive: true });
    writeFileSync(join(root, 'broken-skill', 'notes.md'), 'no SKILL.md here\n');
    const { loadSkills } = await import('./skills.js');
    const skills = loadSkills({ error: () => {} });
    expect(skills).toHaveLength(1);
    expect(skills[0].name).toBe('demo-skill');
  });

  it('skips a skill directory whose name is unsafe for a skill:// resource URI, keeping other skills', async () => {
    const root = makeFixtureSkillsDir();
    mkdirSync(join(root, 'bad skill name'), { recursive: true });
    writeFileSync(
      join(root, 'bad skill name', 'SKILL.md'),
      '---\nname: bad skill name\ndescription: Should be skipped.\n---\n\n# Bad\n'
    );
    const { loadSkills } = await import('./skills.js');
    const skills = loadSkills({ error: () => {} });
    expect(skills).toHaveLength(1);
    expect(skills[0].name).toBe('demo-skill');
  });

  it('excludes a file whose relative path is unsafe for a skill:// resource URI, keeping the rest of the skill', async () => {
    const root = makeFixtureSkillsDir();
    writeFileSync(join(root, 'demo-skill', 'references', 'my notes.md'), '# My Notes\n');
    const { loadSkills } = await import('./skills.js');
    const skills = loadSkills({ error: () => {} });
    expect(skills).toHaveLength(1);
    expect(skills[0].name).toBe('demo-skill');
    expect(skills[0].files).not.toContain('references/my notes.md');
    expect(skills[0].files).toContain('references/notes.md');
    expect(skills[0].manifest.files.map((f) => f.path)).not.toContain('references/my notes.md');
  });

  it('does not false-positive on a normal kebab-case skill with ordinary filenames', async () => {
    makeFixtureSkillsDir();
    const { loadSkills } = await import('./skills.js');
    const skills = loadSkills({ error: () => {} });
    expect(skills).toHaveLength(1);
    expect(skills[0].name).toBe('demo-skill');
    expect(skills[0].files).toEqual(['SKILL.md', 'references/notes.md']);
  });
});

describe('registerSkills', () => {
  it('advertises the skill name and description in the resource listing', async () => {
    makeFixtureSkillsDir();
    const { registerSkills } = await import('./skills.js');
    const server = new McpServer({ name: 'skill-server', version: '1.0.0' });
    const client = new Client({ name: 'skill-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    registerSkills(server);
    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const { resources } = await client.listResources();
      expect(resources.find(({ uri }) => uri === 'skill://demo-skill/SKILL.md')).toMatchObject({
        name: 'demo-skill',
        description: 'A demo skill for tests.',
        mimeType: 'text/markdown'
      });
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe('registerSkillDiscovery', () => {
  async function connect(setup: (server: McpServer) => void) {
    const server = new McpServer({ name: 'skill-server', version: '1.0.0' });
    const client = new Client({ name: 'skill-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    setup(server);
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    return {
      client,
      close: async () => {
        await client.close();
        await server.close();
      }
    };
  }
  const anyResult = z.object({}).passthrough();

  it('advertises the extension and lists skills with sha256 digests and sizes', async () => {
    makeFixtureSkillsDir();
    const { registerSkillDiscovery, registerSkills, SKILLS_EXTENSION_ID } =
      await import('./skills.js');
    const { client, close } = await connect((server) =>
      registerSkillDiscovery(server.server, registerSkills(server))
    );
    try {
      expect(client.getServerCapabilities()?.extensions).toEqual({ [SKILLS_EXTENSION_ID]: {} });
      const listed: any = await client.request({ method: 'skills/list', params: {} }, anyResult);
      const skillBytes = Buffer.from(
        '---\nname: demo-skill\ndescription: A demo skill for tests.\n---\n\n# Demo Skill\n'
      );
      expect(listed).toEqual({
        resultType: 'complete',
        ttlMs: 300000,
        cacheScope: 'public',
        skills: [
          {
            uri: 'skill://demo-skill/SKILL.md',
            frontmatter: { name: 'demo-skill', description: 'A demo skill for tests.' },
            resources: [
              {
                uri: 'skill://demo-skill/SKILL.md',
                digest: `sha256:${createHash('sha256').update(skillBytes).digest('hex')}`,
                size: skillBytes.byteLength
              },
              {
                uri: 'skill://demo-skill/references/notes.md',
                digest: `sha256:${createHash('sha256').update('# Notes\n').digest('hex')}`,
                size: 8
              }
            ]
          }
        ]
      });
      // Every advertised file is readable through resources/read with matching bytes.
      for (const file of listed.skills[0].resources) {
        const { contents } = await client.readResource({ uri: file.uri });
        const text = (contents[0] as { text: string }).text;
        expect(`sha256:${createHash('sha256').update(text).digest('hex')}`).toBe(file.digest);
      }
    } finally {
      await close();
    }
  });

  it('gets one skill by its SKILL.md URI and rejects unknown URIs and cursors', async () => {
    makeFixtureSkillsDir();
    const { registerSkillDiscovery, registerSkills } = await import('./skills.js');
    const { client, close } = await connect((server) =>
      registerSkillDiscovery(server.server, registerSkills(server))
    );
    try {
      const got: any = await client.request(
        { method: 'skills/get', params: { uri: 'skill://demo-skill/SKILL.md' } },
        anyResult
      );
      expect(got).toMatchObject({
        resultType: 'complete',
        ttlMs: 300000,
        cacheScope: 'public',
        skill: { uri: 'skill://demo-skill/SKILL.md' }
      });
      await expect(
        client.request(
          { method: 'skills/get', params: { uri: 'skill://other/SKILL.md' } },
          anyResult
        )
      ).rejects.toMatchObject({ code: -32602 });
      await expect(
        client.request({ method: 'skills/list', params: { cursor: 'next' } }, anyResult)
      ).rejects.toMatchObject({ code: -32602 });
    } finally {
      await close();
    }
  });

  it('does not advertise a skill whose frontmatter name differs from its directory', async () => {
    const root = makeFixtureSkillsDir();
    mkdirSync(join(root, 'renamed'));
    writeFileSync(
      join(root, 'renamed', 'SKILL.md'),
      '---\nname: other-name\ndescription: Mismatched.\n---\n'
    );
    const { loadSkills, toSkillDiscoveryEntry } = await import('./skills.js');
    const byName = Object.fromEntries(loadSkills({ error: () => {} }).map((s) => [s.name, s]));
    expect(toSkillDiscoveryEntry(byName['renamed'])).toBeUndefined();
    expect(toSkillDiscoveryEntry(byName['demo-skill'])?.uri).toBe('skill://demo-skill/SKILL.md');
  });

  it('serves the bundled mcplab-assistant skill through the configured server', async () => {
    delete process.env.MCPLAB_SKILLS_DIR;
    const { registerSkillDiscovery, registerSkills } = await import('./skills.js');
    const { client, close } = await connect((server) =>
      registerSkillDiscovery(server.server, registerSkills(server))
    );
    try {
      const got: any = await client.request(
        { method: 'skills/get', params: { uri: 'skill://mcplab-assistant/SKILL.md' } },
        anyResult
      );
      expect(got.skill.frontmatter.name).toBe('mcplab-assistant');
      expect(got.skill.resources.map((file: { uri: string }) => file.uri)).toContain(
        'skill://mcplab-assistant/references/config-recipes.md'
      );
    } finally {
      await close();
    }
  });
});

describe('readSkillFile', () => {
  it('reads a file within a skill by relative path', async () => {
    makeFixtureSkillsDir();
    const { readSkillFile } = await import('./skills.js');
    expect(readSkillFile('demo-skill', 'references/notes.md')).toBe('# Notes\n');
  });

  it('throws for an unknown skill', async () => {
    makeFixtureSkillsDir();
    const { readSkillFile } = await import('./skills.js');
    expect(() => readSkillFile('missing-skill', 'SKILL.md')).toThrow(/Unknown skill/);
  });

  it('throws for an unknown file within a known skill', async () => {
    makeFixtureSkillsDir();
    const { readSkillFile } = await import('./skills.js');
    expect(() => readSkillFile('demo-skill', 'nope.md')).toThrow(/Unknown skill file/);
  });

  it('throws when the skill name traverses outside the skills root', async () => {
    makeFixtureSkillsDir();
    const { readSkillFile } = await import('./skills.js');
    expect(() => readSkillFile('..', 'package.json')).toThrow(/Unknown skill/);
    expect(() => readSkillFile('../../etc', 'passwd')).toThrow(/Unknown skill/);
  });

  it('throws rather than following a symlink that escapes the skill directory', async () => {
    const root = makeFixtureSkillsDir();
    const secretRoot = mkdtempSync(join(tmpdir(), 'mcplab-skills-secret-'));
    roots.push(secretRoot);
    const secretPath = join(secretRoot, 'secret.txt');
    writeFileSync(secretPath, 'TOP SECRET\n');
    const linkPath = join(root, 'demo-skill', 'leak.md');
    symlinkSync(secretPath, linkPath);
    const { readSkillFile } = await import('./skills.js');
    expect(() => readSkillFile('demo-skill', 'leak.md')).toThrow(/Unknown skill file/);
  });

  it('throws rather than following a symlinked subdirectory that escapes the skill directory', async () => {
    const root = makeFixtureSkillsDir();
    const secretRoot = mkdtempSync(join(tmpdir(), 'mcplab-skills-secret-dir-'));
    roots.push(secretRoot);
    writeFileSync(join(secretRoot, 'secret.txt'), 'TOP SECRET\n');
    const linkPath = join(root, 'demo-skill', 'shared');
    symlinkSync(secretRoot, linkPath, 'dir');
    const { readSkillFile } = await import('./skills.js');
    expect(() => readSkillFile('demo-skill', 'shared/secret.txt')).toThrow(/Unknown skill file/);
  });
});
