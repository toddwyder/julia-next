// Requires an open pull request to main for every branch. CI asks it, where the branch and the
// checkout are the same thing. (The scorecard check that lived here was removed on 7 Nov 2026.)
//
// Run as a command, through check-branch-pr.mjs, it also runs the secret scan, the Proof check, the card-run check and the auto-merge guard. The CI job that runs this is the one that still
// runs when only documents changed, and builders cannot add a step of its own to the workflow.
import { readFile } from 'node:fs/promises';

import { run as checkCardRuns } from './check-card-runs.ts';
import { run as checkProof } from './check-proof.ts';
import { TEMP_BRANCH } from './live-check-plan.ts';
import { guard, realDeps } from './may-auto-merge.ts';
import { run as scanForSecrets } from './secret-scan.ts';

// `archive/` branches are kept on purpose as a record of finished or abandoned work.
// They never get a pull request, so they are not what this check is for.
const isArchive = (name: string) => name.startsWith('archive/');

// `preview/` branches are pushed only to get a Vercel preview and are deleted afterwards. Another builder's
// preview must never fail an unrelated pull request, so an old one is only warned about.
const isPreview = (name: string) => name.startsWith('preview/');
const PREVIEW_LIFETIME_MS = 24 * 60 * 60 * 1000;

// `julia-test` is the release line of the test site (JUL-511), built from main and never merged back.
const TEST_SITE_LINE = 'julia-test';

// `TEMP_BRANCH` is pushed by `pnpm live-check --from` and deleted when the run ends, so a run that is
// going must not fail the other pull requests. That one name only.
type Branch = { name: string; commit?: { sha: string } };
type Pull = { state: string; base?: { ref: string }; head?: { ref: string; repo?: { full_name: string } | null } };
type GitHub = { apiUrl: string; repository: string; token: string };

export function branchesWithoutOpenPullRequests({ branches, pulls, repository }: { branches: Branch[]; pulls: Pull[]; repository: string }): string[] {
  const covered = new Set(pulls
    .filter(pull => pull.state === 'open' && pull.base?.ref === 'main' && pull.head?.repo?.full_name === repository)
    .map(pull => pull.head!.ref));
  return branches.map(branch => branch.name).filter(name => name !== 'main' && name !== TEST_SITE_LINE && name !== TEMP_BRANCH && !isArchive(name) && !isPreview(name) && !covered.has(name)).sort();
}

async function github(path: string, { apiUrl, repository, token }: GitHub): Promise<unknown> {
  const response = await fetch(`${apiUrl}/repos/${repository}/${path}`, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
    },
  });
  if (!response.ok) throw new Error(`GitHub ${path} request failed with ${response.status}`);
  return response.json();
}

async function githubPages<T>(path: string, access: GitHub): Promise<T[]> {
  const values: T[] = [];
  for (let page = 1; ; page += 1) {
    const separator = path.includes('?') ? '&' : '?';
    const pageValues = await github(`${path}${separator}per_page=100&page=${page}`, access) as T[];
    values.push(...pageValues);
    if (pageValues.length < 100) return values;
  }
}

/** What to say about preview branches whose last commit is over a day old, or cannot be dated. */
export async function previewWarnings(branches: Branch[], lastCommitAt: (sha: string) => Promise<string>, now = Date.now()): Promise<string[]> {
  const warnings = await Promise.all(branches.filter(branch => isPreview(branch.name)).map(async ({ name, commit }) => {
    try {
      const age = now - Date.parse(await lastCommitAt(commit!.sha));
      if (age <= PREVIEW_LIFETIME_MS) return [];
      return [`${name} has had no commit for ${Math.floor(age / 3_600_000)} hours. Delete it once its preview is done with: git push origin --delete ${name}`];
    } catch (error) {
      return [`${name}: its age could not be read (${error instanceof Error ? error.message : String(error)}).`];
    }
  }));
  return warnings.flat().sort();
}

export async function checkBranchPullRequests({
  apiUrl = process.env.GITHUB_API_URL ?? 'https://api.github.com',
  repository = process.env.GITHUB_REPOSITORY,
  token = process.env.GITHUB_TOKEN,
} = {}) {
  if (!repository || !token) throw new Error('GITHUB_REPOSITORY and GITHUB_TOKEN are required');
  const access = { apiUrl, repository, token };
  const [branches, pulls] = await Promise.all([
    githubPages<Branch>('branches', access),
    githubPages<Pull>('pulls?state=open&base=main', access),
  ]);
  const lastCommitAt = async (sha: string) => (await github(`commits/${sha}`, access) as { commit: { committer: { date: string } } }).commit.committer.date;
  return {
    branches: branchesWithoutOpenPullRequests({ branches, pulls, repository }),
    warnings: await previewWarnings(branches, lastCommitAt),
  };
}

export async function main(): Promise<void> {
  // First, so that nothing the branch check does can keep the scan from running.
  process.exitCode = await scanForSecrets([], '.');
  if (await checkProof()) process.exitCode = 1;
  if (await checkCardRuns().catch(error => { console.error(error.message); return 1; })) process.exitCode = 1;
  if (process.env.GITHUB_EVENT_NAME === 'pull_request') {
    const event = JSON.parse(await readFile(process.env.GITHUB_EVENT_PATH!, 'utf8'));
    if (await guard(event, realDeps)) process.exitCode = 1;
  }
  try {
    const { branches, warnings } = await checkBranchPullRequests();
    for (const warning of warnings) console.log(`::warning title=Old preview branch::${warning}`);
    if (branches.length) {
      console.error(`Branches without an open pull request to main:\n${branches.join('\n')}`);
      process.exitCode = 1;
    } else console.log('Every non-main branch that needs one has an open pull request to main.');
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
