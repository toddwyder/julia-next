// Which paths reach the household, the live site's address and the card a name says.
// Imports nothing that needs installing: a CI job that reads it installs nothing.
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
 * start commands (`ships` says when it does not). `pnpm may-auto-merge` asks this.
 */
export const reachesHousehold = (path: string) => isProductPath(path) || SERVER_RUNS.has(path) || path === 'package.json'
  || (path.startsWith('scripts/keep/') && !path.endsWith('.md'));

/** The two files that can change without changing what ships. */
export const PACKAGE_FILES = ['package.json', 'pnpm-lock.yaml'];

/**
 * What of those two files reaches the household: everything in `package.json` but its development
 * packages and the scripts no build or start runs, and every version the app's own dependencies
 * bring with them. Equal before and after a change means it needs no release yes.
 */
export function ships(manifest: string, lock: string): string {
  const { devDependencies: _, scripts = {}, ...rest } = JSON.parse(manifest);
  const run = Object.entries(scripts).filter(([name]) => /^((pre|post)?(build|start|install)|prepare|vercel-build)$/.test(name));
  const blocks = new Map((lock.split(/^snapshots:$/m)[1] ?? '').split(/\n(?=  \S)/)
    .map(block => [block.trim().split('\n')[0].replace(/:( \{\})?$/, '').replaceAll("'", ''), block]));
  const own = /^  \.:\n    dependencies:\n((?:      .*\n)+)/m.exec(lock)?.[1] ?? '';
  const wanted = [...own.matchAll(/^      '?([^':\n]+)'?:\n        specifier: .*\n        version: (.+)$/gm)].map(match => [match[1], match[2]]);
  if (!wanted.length) throw new Error('pnpm-lock.yaml lists no dependency of the app');
  const versions = new Set<string>();
  for (const [name, version] of wanted) {
    const key = blocks.has(`${name}@${version}`) ? `${name}@${version}` : version;
    if (versions.has(key)) continue;
    const block = blocks.get(key);
    if (block === undefined) throw new Error(`pnpm-lock.yaml holds no snapshot of ${key}`);
    versions.add(key);
    for (const match of block.matchAll(/^      '?([^':\n]+)'?: (.+)$/gm)) wanted.push([match[1], match[2].replaceAll("'", '')]);
  }
  // Without the peer suffix, which names development tools the app does not ship.
  return JSON.stringify([rest, run, [...new Set([...versions].map(key => key.replace(/\(.*$/, '')))].sort()]);
}

export const cardIn = (...names: string[]) => names.map(name => /\bJUL-\d+(?!\d)/i.exec(name)?.[0].toUpperCase()).find(Boolean) ?? null;
