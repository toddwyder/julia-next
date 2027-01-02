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
 * (`isProductPath`), what the server runs for it, and all of `package.json`, which holds the app's
 * build and start commands. `pnpm may-auto-merge` asks this.
 */
export const reachesHousehold = (path: string) => isProductPath(path) || SERVER_RUNS.has(path) || path === 'package.json'
  || (path.startsWith('scripts/keep/') && !path.endsWith('.md'));

export const cardIn = (...names: string[]) => names.map(name => /\bJUL-\d+(?!\d)/i.exec(name)?.[0].toUpperCase()).find(Boolean) ?? null;
