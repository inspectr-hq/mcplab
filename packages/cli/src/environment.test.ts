import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadEnvironment } from './environment.js';

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

describe('loadEnvironment', () => {
  it('fills missing values from the bundle after the project and existing environment', () => {
    const root = mkdtempSync(join(tmpdir(), 'mcplab-env-'));
    directories.push(root);
    mkdirSync(join(root, 'mcplab'));
    writeFileSync(join(root, '.env'), 'SHARED=project\nPROJECT=project\n');
    writeFileSync(join(root, 'mcplab', '.env'), 'SHARED=bundle\nBUNDLE=bundle\nEXISTING=bundle\n');
    const environment = { EXISTING: 'runtime' };

    loadEnvironment('mcplab', root, environment);

    expect(environment).toEqual({
      EXISTING: 'runtime',
      SHARED: 'project',
      PROJECT: 'project',
      BUNDLE: 'bundle'
    });
  });

  it('supports a custom bundle directory without a project .env', () => {
    const root = mkdtempSync(join(tmpdir(), 'mcplab-env-'));
    directories.push(root);
    mkdirSync(join(root, 'custom'));
    writeFileSync(join(root, 'custom', '.env'), 'TOKEN=bundle\n');
    const environment = {};

    loadEnvironment('custom', root, environment);

    expect(environment).toEqual({ TOKEN: 'bundle' });
  });
});
