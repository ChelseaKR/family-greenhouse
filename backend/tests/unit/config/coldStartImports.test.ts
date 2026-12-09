/**
 * Cold-start guard for issue #730.
 *
 * Every API handler group ships as one esbuild bundle, and everything a bundle
 * imports STATICALLY is evaluated during the Lambda's init, before the first
 * request is answered. An AWS SDK client costs tens of milliseconds of CPU to
 * evaluate (measured with `node scripts/measure-cold-init.mjs`), so a client
 * that only a rare path needs is loaded with `await import()` at that path
 * instead. esbuild keeps a module reached only through `import()` out of the
 * init path.
 *
 * This test builds each handler group in memory and asserts the set of AWS SDK
 * clients reached by a static import from our own source. A new static import
 * of one of them fails here; if the bundle really does need it at init, add it
 * to the expected list for that group, and say why in the commit.
 */
import { readdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import * as esbuild from 'esbuild';
import { describe, expect, it } from 'vitest';

const backendDir = resolve(__dirname, '../../..');
const handlersDir = join(backendDir, 'src/handlers');

/**
 * AWS SDK packages each bundle may evaluate at init. DynamoDB is on every
 * request path. The rest are the clients whose bundle uses them on its main
 * routes (Cognito for auth/me/households, S3 for photo upload, Bedrock for
 * chat and leaf health).
 */
const EXPECTED_INIT_SDK: Record<string, string[]> = {
  api: ['client-dynamodb'],
  apiKeys: ['client-dynamodb'],
  auth: ['client-cognito-identity-provider', 'client-dynamodb'],
  billing: ['client-dynamodb'],
  chat: ['client-bedrock-runtime', 'client-dynamodb', 'client-secrets-manager'],
  checkoutRecovery: ['client-dynamodb'],
  climate: ['client-dynamodb'],
  digests: ['client-dynamodb'],
  emailEvents: ['client-dynamodb'],
  emailReplies: ['client-dynamodb', 'client-s3'],
  households: ['client-cognito-identity-provider', 'client-dynamodb'],
  me: ['client-cognito-identity-provider', 'client-dynamodb'],
  notifications: ['client-dynamodb'],
  plantTags: ['client-dynamodb'],
  plants: ['client-bedrock-runtime', 'client-dynamodb', 'client-s3', 's3-request-presigner'],
  reminders: ['client-cognito-identity-provider', 'client-dynamodb', 'client-sesv2'],
  species: ['client-dynamodb'],
  tasks: ['client-dynamodb', 'client-s3'],
};

const SDK_PACKAGE = /node_modules\/@aws-sdk\/((?:client-[a-z0-9-]+)|s3-request-presigner)\//;

function handlerGroups(): string[] {
  return readdirSync(handlersDir)
    .filter((group) => existsSync(join(handlersDir, group, 'handler.ts')))
    .sort();
}

async function staticSdkImports(group: string): Promise<string[]> {
  const result = await esbuild.build({
    absWorkingDir: backendDir,
    entryPoints: [join('src/handlers', group, 'handler.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    write: false,
    metafile: true,
    outdir: 'dist-cold-start-test',
    logLevel: 'silent',
  });
  const found = new Set<string>();
  for (const [file, input] of Object.entries(result.metafile.inputs)) {
    if (!file.startsWith('src/')) continue;
    for (const imported of input.imports) {
      if (imported.kind === 'dynamic-import') continue;
      const match = SDK_PACKAGE.exec(imported.path);
      if (match) found.add(match[1]);
    }
  }
  return [...found].sort();
}

describe('cold-start imports (issue #730)', () => {
  it('has an expectation for every handler group', () => {
    expect(Object.keys(EXPECTED_INIT_SDK).sort()).toEqual(handlerGroups());
  });

  it.each(handlerGroups())(
    '%s evaluates only its expected AWS SDK clients at init',
    async (group) => {
      expect(await staticSdkImports(group)).toEqual(EXPECTED_INIT_SDK[group]);
    },
    60_000
  );
});
