// Which paths reach the household, the live site's address and the card a name says.
// Imports nothing that needs installing: a CI job that reads it installs nothing.
import { isDeepStrictEqual } from 'node:util';

export const LIVE = 'https://julia-next-hazel.vercel.app';

/**
 * Whether a change to this path could be noticed by the household. Tools, documents and tests cannot.
 * `package.json` is not counted here: a dependency change also changes the lockfile. For a merge it
 * does count, because it holds the build and start commands (`reachesHousehold`).
 */
export function isProductPath(path: string): boolean {
  return !(path.endsWith('.md')
    || /^(docs|formal|scripts|\.agents|\.claude|\.codex|\.github|\.impeccable)\//.test(path)
    || /\.(test|spec|e2e)\.[cm]?[jt]sx?$/.test(path)
    || /^(\.dependency-cruiser\.mjs|\.env\.example|\.gitattributes|\.gitignore|\.graphifyignore|\.mcp\.json|\.oxlintrc\.json|package\.json|renovate\.json)$/.test(path));
}

/** What this server runs for the household besides the app: the voice sync and what it imports from here. */
const SERVER_RUNS = new Set(['keep-sync.ts', 'keep-helper.ts', 'keep-firestore.ts', 'keep-account.ts', 'keep-report.ts',
  'backup-firestore.ts', 'backup-format.ts', 'firebase-session.mjs', 'observe-plan.ts', 'observe-read.ts', 'smoke-seed.ts', 'test-events.ts',
].map(file => `scripts/${file}`));

/**
 * Whether merging a change to this path reaches the household: the app and firestore.rules
 * (`isProductPath`), what the server runs for it, and `package.json`, which holds the app's build and
 * start commands (`onlyAdds` says when it does not). `pnpm may-auto-merge` asks this.
 */
export const reachesHousehold = (path: string) => isProductPath(path) || SERVER_RUNS.has(path) || path === 'package.json'
  || (path.startsWith('scripts/keep/') && !path.endsWith('.md'));

export const PACKAGE_FILES = ['package.json', 'pnpm-lock.yaml'];

/** The lockfile's entries: its paragraphs, with each package the app itself lists by itself. */
const entries = (lock: string) => lock.trim().split('\n\n')
  .flatMap(part => part.startsWith('  .:\n') ? part.split(/\n(?= {4}(?:  )?\S)/) : [part]);

/**
 * Whether a change to `PACKAGE_FILES` only adds: development packages, scripts pnpm and Vercel run
 * only when asked, and lockfile entries. Then it ships what was shipped and needs no release yes.
 */
export function onlyAdds([manifest, lock]: string[], [newManifest, newLock]: string[]): boolean {
  const was = { scripts: {}, devDependencies: {}, ...JSON.parse(manifest) };
  const now = { scripts: {}, devDependencies: {}, ...JSON.parse(newManifest) };
  for (const group of ['scripts', 'devDependencies']) {
    for (const name of Object.keys(now[group])) {
      if (name in was[group] || (group === 'scripts' && /^(pnpm:|pre|post)|^(install|prepare|vercel-build)$/.test(name))) continue;
      delete now[group][name];
    }
  }
  const kept = new Set(entries(newLock));
  return isDeepStrictEqual(now, was) && entries(lock).every(entry => kept.has(entry));
}

export const cardIn = (...names: string[]) => names.map(name => /\bJUL-\d+(?!\d)/i.exec(name)?.[0].toUpperCase()).find(Boolean) ?? null;

/** Whether `head` only adds to the two package files, against where its branch left main. */
export async function shipsSame(gh: (args: string[]) => Promise<string>, head: string): Promise<boolean> {
  const base = (await gh(['api', `repos/{owner}/{repo}/compare/main...${head}`, '-q', '.merge_base_commit.sha'])).trim();
  if (base === head) return false; // already in main (a merge commit): nothing to compare with
  const at = async (ref: string) => {
    const [manifest, lock] = await Promise.all(PACKAGE_FILES.map(path => gh(['api', '-H', 'Accept: application/vnd.github.raw+json', `repos/{owner}/{repo}/contents/${path}?ref=${ref}`])));
    return [manifest, lock];
  };
  return onlyAdds(await at(base), await at(head));
}

/** Whether these changed files need the release yes; `same` is what `shipsSame` found. Merging and closing both ask this. */
export const needsYes = (files: string[], same = false) => files.some(path => reachesHousehold(path) && !(same && PACKAGE_FILES.includes(path)));
