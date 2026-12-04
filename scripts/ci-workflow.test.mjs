import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const root = join(import.meta.dirname, '..');
const ci = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8');

const jobs = Object.fromEntries(
  ci.split(/\r?\n  (?=[a-z-]+:\r?\n)/).slice(1).map(block => [block.slice(0, block.indexOf(':')), block]),
);

function stepNames(job) {
  return jobs[job].split(/\n      - /).slice(1).map(step => step.match(/name: (.+)/)?.[1] ?? '');
}

test('browser-tests container pins the Playwright version locked by every browser owner', () => {
  const image = ci.match(/image:\s*mcr\.microsoft\.com\/playwright:v(\d+\.\d+\.\d+)-/);
  assert.ok(image, 'expected mcr.microsoft.com/playwright:v<version>-<distro> in ci.yml');
  const lockLines = readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8').split('\n');
  const declared = lockLines.findIndex(line => line.trim() === "'@playwright/test':");
  assert.ok(declared > -1, 'pnpm-lock.yaml does not record @playwright/test');
  const locked = lockLines.slice(declared + 1, declared + 4).map(line => line.trim()).find(line => line.startsWith('version:'));
  assert.equal(image[1], locked?.slice('version:'.length).trim(), 'pnpm-lock.yaml Playwright version mismatch');
});

test('each test or build job runs at most one dependency install step', () => {
  for (const jobName of ['package-tests', 'browser-tests', 'web']) {
    assert.ok(jobs[jobName], `missing ${jobName} job`);
    const installs = jobs[jobName].match(/(?:pnpm install --frozen-lockfile|test-owners\.mjs --install\b)/g) ?? [];
    assert.equal(installs.length, 1, `${jobName} should install once, found: ${installs.join(', ')}`);
  }
});

test('every job that builds or runs tests blocks the font hosts first', () => {
  for (const [jobName, lastStep] of [['package-tests', "Run local owners' tests"], ['web', 'Build application']]) {
    const names = stepNames(jobName);
    const block = names.indexOf('Block the font hosts');
    assert.ok(block > -1, `${jobName} never blocks the font hosts`);
    assert.ok(names.includes(lastStep), `${jobName} lost its ${lastStep} step`);
    assert.ok(block < names.indexOf(lastStep), `${jobName} must block the font hosts before ${lastStep}`);
  }
});

test('repository hygiene fails a font loaded from an outside address', () => {
  assert.match(jobs['repository-hygiene'], /node scripts\/check-font-sources\.mjs --all/);
});
