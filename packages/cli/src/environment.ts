import dotenv from 'dotenv';
import { resolve } from 'node:path';

export function loadEnvironment(
  bundleRoot = 'mcplab',
  cwd = process.cwd(),
  environment: Record<string, string> = process.env as Record<string, string>
): void {
  // Existing environment variables and the project .env take precedence.
  dotenv.config({
    path: [resolve(cwd, '.env'), resolve(cwd, bundleRoot, '.env')],
    processEnv: environment
  });
}
