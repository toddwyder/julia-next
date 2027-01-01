import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const root = join(import.meta.dirname, '..');

type VerifyConfig = { distDir: string; hasTypescript: boolean; tsconfigPath: string | undefined };

/** Each read happens in a fresh process: an import is cached and the setting is read once. */
function configWith(verifyDistDir: string | undefined): VerifyConfig {
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (verifyDistDir === undefined) delete env.JULIA_VERIFY_DIST_DIR;
  else env.JULIA_VERIFY_DIST_DIR = verifyDistDir;
  const url = pathToFileURL(join(root, 'next.config.mjs')).href;
  const source = `const { default: config } = await import(${JSON.stringify(url)});
console.log(JSON.stringify({ distDir: config.distDir, hasTypescript: 'typescript' in config, tsconfigPath: config.typescript?.tsconfigPath }));`;
  const output = execFileSync(process.execPath, ['--input-type=module', '--eval', source], { cwd: root, env, encoding: 'utf8' });
  return JSON.parse(output) as VerifyConfig;
}

test('the committed tsconfig.json names no verify-julia run folder', () => {
  const tsconfig = JSON.parse(readFileSync(join(root, 'tsconfig.json'), 'utf8')) as { include: string[] };
  assert.deepEqual(tsconfig.include.filter(entry => entry.startsWith('.next/verify-julia/')), []);
});

test('without JULIA_VERIFY_DIST_DIR the config is the ordinary one', () => {
  const config = configWith(undefined);
  assert.equal(config.distDir, '.next');
  assert.equal(config.hasTypescript, false);
});

test('with JULIA_VERIFY_DIST_DIR the run gets its own tsconfig beside the run folder', () => {
  const config = configWith('.next/verify-julia/some-run');
  assert.equal(config.distDir, '.next/verify-julia/some-run');
  assert.equal(config.hasTypescript, true);
  assert.equal(config.tsconfigPath, '.next/verify-julia/tsconfig.json');
});
