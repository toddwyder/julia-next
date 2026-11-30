import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scratchDir } from './scratch-dir.mjs';

export const MIRROR = 'https://github.com/backnotprop/pstack';
export const JULIA_SKILLS = new Set([
  'adversarial-review',
  'graphify',
  'impeccable',
  'playwright-cli',
  'tighten',
  'verify-julia',
  'verify-recipes-formally',
  'verify-slice-latch',
]);

const RELEASE_DIRECTORIES = [
  ['skills/', '.agents/skills/'],
  ['automations/benny/skills/', '.agents/skills/'],
  ['agents/', '.agents/agents/'],
  ['docs/', '.agents/docs/'],
];

const RELEASE_FILES = new Map([
  ['README.md', '.agents/README.md'],
  ['LICENSE', '.agents/skills/PSTACK-LICENSE.txt'],
]);

export const LEFT_OUT = new Map([
  ['.cursor-plugin', 'Cursor plugin manifest; skills load from .agents/skills here, not through Cursor\'s plugin loader.'],
  ['plugin.json', 'Cursor plugin manifest; same reason as .cursor-plugin.'],
  ['.gitignore', 'Git hygiene for a pstack checkout; an install has nothing to ignore.'],
  ['MIRROR.md', 'Instructions for maintaining pstack\'s own mirror; no installed file links to it.'],
  ['SYNC-LOG.md', 'Changelog of pstack mirror syncs; no installed file links to it.'],
  ['assets', 'Repository logo for the GitHub page; no installed file links to it.'],
  ['mirror-assets', 'Header and sponsor images for the README on the GitHub page; they do not affect how a skill runs.'],
  ['automations/benny/README.md', 'Setup notes for running Benny as a Cursor automation; our automations live in the app.'],
  ['automations/benny/FOR_AGENTS.md', 'Agent-facing notes for the Benny automation setup; only its skills are installed.'],
  ['automations/benny/templates', 'Cursor automation prompt templates; only the Benny skills are installed.'],
]);

const ALLOWED_LOCAL = new Set(['.agents/skills/PSTACK-SOURCE.md']);

export function readPin(root = process.cwd()) {
  const text = readFileSync(join(root, '.agents/skills/PSTACK-SOURCE.md'), 'utf8');
  const mirror = text.match(/^Mirror: (\S+)$/m)?.[1];
  const commit = text.match(/^Commit: ([0-9a-f]{40})$/m)?.[1];
  if (mirror !== MIRROR) throw new Error(`PSTACK-SOURCE.md must name ${MIRROR}, found ${mirror ?? 'nothing'}`);
  if (!commit) throw new Error('PSTACK-SOURCE.md must record a 40-character commit');
  return { mirror, commit };
}

function filesUnder(directory, prefix = '', skip = new Set()) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (skip.has(path)) continue;
    if (entry.isDirectory()) files.push(...filesUnder(join(directory, entry.name), path, skip));
    else files.push(path);
  }
  return files.sort();
}

function leftOutReason(releasePath) {
  for (const [leftOut, reason] of LEFT_OUT) {
    if (releasePath === leftOut || releasePath.startsWith(`${leftOut}/`)) return reason;
  }
  return null;
}

function installedPathFor(releasePath) {
  const file = RELEASE_FILES.get(releasePath);
  if (file) return file;
  for (const [releaseDirectory, installedDirectory] of RELEASE_DIRECTORIES) {
    if (releasePath.startsWith(releaseDirectory)) {
      return `${installedDirectory}${releasePath.slice(releaseDirectory.length)}`;
    }
  }
  return null;
}

function isAllowedLocal(installedPath) {
  if (ALLOWED_LOCAL.has(installedPath)) return true;
  const [scope, tree, skill] = installedPath.split('/');
  return scope === '.agents' && tree === 'skills' && JULIA_SKILLS.has(skill);
}

export function compareInstall(releaseRoot, root = process.cwd()) {
  const problems = [];
  const mapped = new Set();
  for (const releasePath of filesUnder(releaseRoot, '', new Set(['.git']))) {
    if (leftOutReason(releasePath)) continue;
    const installedPath = installedPathFor(releasePath);
    if (!installedPath) {
      problems.push(`release path not installed and not listed as left out: ${releasePath}`);
      continue;
    }
    mapped.add(installedPath);
    const source = join(releaseRoot, releasePath);
    const target = join(root, installedPath);
    if (lstatSync(source).isSymbolicLink()) {
      problems.push(`symlinked release path ${releasePath}`);
      continue;
    }
    if (!existsSync(target)) problems.push(`missing pstack file ${installedPath} (release ${releasePath})`);
    else if (!lstatSync(target).isFile()) problems.push(`symlinked pstack file ${installedPath} (release ${releasePath})`);
    else if (!readFileSync(source).equals(readFileSync(target))) problems.push(`changed pstack file ${installedPath} (release ${releasePath})`);
  }
  const installedRoot = join(root, '.agents');
  if (existsSync(installedRoot)) {
    for (const path of filesUnder(installedRoot)) {
      const installedPath = `.agents/${path}`;
      if (mapped.has(installedPath) || isAllowedLocal(installedPath)) continue;
      problems.push(`unexpected pstack file ${installedPath}`);
    }
  }
  return problems;
}

export function checkPstackPin(root = process.cwd(), { fetchMirror = cloneMirror } = {}) {
  const pin = readPin(root);

  mkdirSync(scratchDir, { recursive: true });
  const checkout = mkdtempSync(join(scratchDir, 'pstack-pin-'));
  try {
    fetchMirror(pin, checkout);
    return { pin, problems: compareInstall(checkout, root) };
  } finally {
    rmSync(checkout, { recursive: true, force: true });
  }
}

export function cloneMirror(pin, destination) {
  execFileSync('git', ['init', '-q', destination]);
  execFileSync('git', ['-C', destination, 'remote', 'add', 'origin', pin.mirror]);
  execFileSync('git', ['-C', destination, 'fetch', '--depth', '1', 'origin', pin.commit], { stdio: ['ignore', 'ignore', 'inherit'] });
  execFileSync('git', ['-C', destination, 'checkout', '-q', '--detach', 'FETCH_HEAD']);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { pin, problems } = checkPstackPin(resolve(process.argv[2] ?? '.'));
    if (problems.length) {
      console.error(`pstack pin check failed at ${pin.mirror}@${pin.commit}:\n${problems.join('\n')}`);
      process.exitCode = 1;
    } else console.log(`Installed pstack matches ${pin.mirror}@${pin.commit}.`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
