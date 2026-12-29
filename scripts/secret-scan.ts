// Fails when a secret is committed or about to be. Output never holds a secret: each finding is
// a file, a line, a rule, at most the first four characters (a quarter of a short value) and a
// fingerprint.
//
//   pnpm secret-scan            every tracked file, and every line any commit HEAD reaches added
//   pnpm secret-scan --staged   what is staged for the next commit
//   pnpm secret-scan --history  every line any commit on any local ref ever added
//
// Exit 0 is clean, 1 found something, 2 could not scan. A real secret has to be revoked where it
// was issued: deleting the line leaves it in history. A false positive goes in the allowlist.
// CI runs the scan with no option through secret-scan.test.ts, and through check-branch-pr.mjs
// in the one job that also runs when only documents changed. A secret committed and then removed
// inside one push or pull request still fails it.
//
// Why not gitleaks or trufflehog (both free): CI would have to download their binary on every
// run, and a workflow step needs an edit this repository's builders cannot make. Their rule
// lists are longer than this one, so a one-off history scan with gitleaks is a useful second
// opinion.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdtempSync, readFileSync, readlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

export const ALLOWLIST = 'scripts/secret-scan-allowlist.txt';

interface Rule {
  id: string;
  /** Global. The first capture group is the secret; with no group, the whole match is. */
  pattern: RegExp;
  accepts?: (value: string, match: RegExpMatchArray) => boolean;
}

export interface Finding {
  rule: string;
  file: string;
  line: number;
  masked: string;
  fingerprint: string;
  commit?: string;
}

/** Shannon entropy in bits per character: words sit near 3, random tokens above 3.5. */
function entropy(value: string): number {
  const counts = new Map<string, number>();
  for (const character of value) counts.set(character, (counts.get(character) ?? 0) + 1);
  return [...counts.values()].reduce((sum, count) => sum - (count / value.length) * Math.log2(count / value.length), 0);
}

const mixed = (value: string) => /[A-Za-z]/.test(value) && /\d/.test(value);
const random = (value: string) => mixed(value) && entropy(value) >= 3.5;
// A value of letters alone is taken for a secret only where it is plainly a literal: in quotes,
// or given to an ENV_STYLE name. Elsewhere it is nearly always the name of a variable.
const lettersLiteral = (value: string, [match]: RegExpMatchArray) =>
  /^[A-Za-z]+$/.test(value) && (/["'`]$/.test(match.slice(0, -value.length)) || /^[A-Z0-9_]+["'`]?\s*[:=]/.test(match));
// "process.env.API_KEY" and "usage.inputTokens" are code that reads a value, not the value.
const propertyRead = /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+\.?$/;
// The words documentation puts where a password goes.
const placeholder = /^(?:(?:your[-_]?)?(?:password|passwd|pass|secret)|x+|\*+|\.+)$/i;

// A prefix only counts at the start of a word, so "task-..." is not an "sk-" key.
const prefixed = (id: string, body: string, accepts?: Rule['accepts']): Rule =>
  ({ id, pattern: new RegExp(`(?<![A-Za-z0-9])(?:${body})`, 'g'), accepts });

export const RULES: Rule[] = [
  // The marker alone is prose; a key has a body after it, on the next line or after a "\n".
  { id: 'private-key', pattern: /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----(?:\\[rn]|[\s"'+,])*(?:[A-Za-z-]+: [^\n\\]*(?:\\[rn]|\s)+)*([A-Za-z0-9+/=]{30,})/g },
  prefixed('google-api-key', 'AIza[0-9A-Za-z_-]{35}'),
  prefixed('gemini-api-key', 'AQ\\.[A-Za-z0-9_-]{30,}', random),
  prefixed('google-oauth-secret', 'GOCSPX-[A-Za-z0-9_-]{28}'),
  prefixed('google-oauth-token', 'ya29\\.[A-Za-z0-9_-]{30,}|1//0[A-Za-z0-9_-]{40,}', random),
  prefixed('google-play-token', 'aas_et/[A-Za-z0-9_+/=-]{40,}'),
  prefixed('model-provider-key', 'sk-[A-Za-z0-9_-]{20,}', mixed),
  prefixed('github-token', 'gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,}'),
  prefixed('slack-token', 'xox[abeoprs]-[A-Za-z0-9-]{10,}', mixed),
  { id: 'slack-webhook', pattern: /hooks\.slack\.com\/services\/(T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]{20,})/g },
  prefixed('aws-access-key', '(?:AKIA|ASIA)[0-9A-Z]{16}(?![0-9A-Za-z])'),
  prefixed('vercel-token', 'vc[pcark]_[A-Za-z0-9_-]{24,}', random),
  prefixed('sentry-token', 'sntrys_[A-Za-z0-9+/=_-]{40,}|sntryu_[a-f0-9]{64}'),
  prefixed('linear-token', 'lin_(?:api|oauth)_[A-Za-z0-9]{24,}', mixed),
  prefixed('axiom-token', 'xa[ap]t-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'),
  prefixed('1password-token', 'ops_eyJ[A-Za-z0-9+/=_-]{40,}'),
  { id: 'ifttt-key', pattern: /maker\.ifttt\.com\/(?:trigger\/[^/\s"']+\/(?:json\/)?with\/key|use)\/([A-Za-z0-9_-]{16,})/g },
  prefixed('jwt', 'eyJ[A-Za-z0-9_-]{10,}\\.eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{20,}'),
  { id: 'password-in-url', pattern: /\b[a-z][a-z0-9+.-]*:\/\/[^/\s:@"'`]*:([^/\s:@"'`${}<>]{3,})@[A-Za-z0-9[]/g, accepts: value => !placeholder.test(value) },
  // Secrets with no prefix of their own (a Vercel or IFTTT key in an env file): a random-looking
  // value given to a name that says it is secret, or that holds a connection string.
  {
    id: 'assigned-secret',
    pattern: /(?:secret|token|passwd|password|api[_-]?key|private[_-]?key|access[_-]?key|credential|webhook[_-]?key|ifttt[_-]?key|database|_url)[A-Za-z0-9_-]{0,30}["'`]?\s{0,8}(?::|=|=>)\s{0,8}["'`]?([A-Za-z0-9+/_=.-]{16,200})/gi,
    accepts: (value, match) => entropy(value) >= 3.5 && !propertyRead.test(value) && (mixed(value) || lettersLiteral(value, match)),
  },
];

const fingerprintOf = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 16);

const mask = (value: string) => `${value.slice(0, Math.min(4, Math.floor(value.length / 4)))}…(${value.length} characters)`;

/** Every value found so far, kept only to be blanked out of whatever else gets printed. */
const found = new Set<string>();

/** A file can be named after a key, so no path or message is printed as it is. */
function redact(text: string): string {
  findSecrets(text, '');
  return [...found].sort((a, b) => b.length - a.length).reduce((out, value) => out.replaceAll(value, mask(value)), text);
}

export function findSecrets(text: string, file: string, firstLine = 1): Finding[] {
  const findings: Finding[] = [];
  const seen = new Set<string>();
  // Rules run most specific first, so one value is reported once, under its own name.
  for (const { id, pattern, accepts } of RULES) {
    for (const match of text.matchAll(pattern)) {
      const value = match[1] ?? match[0];
      if (accepts && !accepts(value, match)) continue;
      found.add(value);
      const line = firstLine + text.slice(0, match.index).split('\n').length - 1;
      const key = `${line} ${value}`;
      if (seen.has(key)) continue;
      seen.add(key);
      findings.push({ rule: id, file, line, masked: mask(value), fingerprint: fingerprintOf(value) });
    }
  }
  return findings;
}

/**
 * Each line is a fingerprint, a path (in double quotes if it has spaces), and why that value is
 * not a secret. A malformed line is
 * named by number only: whatever was pasted there may be the secret itself.
 */
function readAllowlist(root: string): { allows: (finding: Finding) => boolean; problems: string[] } {
  const allowed = new Set<string>();
  const problems: string[] = [];
  const file = join(root, ALLOWLIST);
  const lines = existsSync(file) ? readFileSync(file, 'utf8').split('\n') : [];
  for (const [index, line] of lines.entries()) {
    const entry = line.trim();
    if (!entry || entry.startsWith('#')) continue;
    const [, fingerprint, quoted, bare] = /^(\S+)\s+(?:"([^"]+)"|([^"\s]\S*))\s+\S/.exec(entry) ?? [];
    if (fingerprint) allowed.add(`${fingerprint} ${quoted ?? bare}`);
    else problems.push(`${ALLOWLIST}:${index + 1}: an entry needs a fingerprint, a path and a reason`);
  }
  return { allows: finding => allowed.has(`${finding.fingerprint} ${finding.file}`), problems };
}

function git(root: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}

const paths = (output: string) => output.split('\0').filter(Boolean);

export function scanTracked(root: string): Finding[] {
  return paths(git(root, 'ls-files', '-z')).flatMap(file => {
    const path = join(root, file);
    const stats = lstatSync(path, { throwIfNoEntry: false });
    if (stats?.isSymbolicLink()) return findSecrets(readlinkSync(path), file);
    return stats?.isFile() ? findSecrets(readFileSync(path, 'utf8'), file) : [];
  });
}

/** Reads the index, not the working tree: that is what the next commit holds. */
export function scanStaged(root: string): Finding[] {
  return paths(git(root, 'diff', '--cached', '--name-only', '--no-renames', '--diff-filter=d', '-z'))
    .flatMap(file => findSecrets(git(root, 'cat-file', 'blob', `:${file}`), file));
}

type History = { findings: Finding[]; commits: number };

/**
 * Scans commit messages and added lines. A finding names the oldest commit that added it.
 *
 * CI clones one commit deep, which would leave out the other commits of a push. The history is
 * then fetched into a throwaway repository: other tests read the clone's refs and depth, so
 * it is left as it was. The fetch carries no credentials, which a public origin does not need.
 */
export async function scanHistory(root: string, revisions = '--all'): Promise<History> {
  if (git(root, 'rev-parse', '--is-shallow-repository').trim() !== 'true') return readHistory(root, revisions);
  const head = git(root, 'rev-parse', 'HEAD').trim();
  const copy = mkdtempSync(join(tmpdir(), 'julia-secret-scan-history-'));
  try {
    git(copy, 'init', '--quiet', '--bare');
    git(copy, 'fetch', '--quiet', '--no-tags', git(root, 'remote', 'get-url', 'origin').trim(), head);
    return await readHistory(copy, head);
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}

async function readHistory(root: string, revisions: string): Promise<History> {
  const child = spawn('git', [
    '-c', 'core.quotePath=false', 'log', '--ignore-missing', revisions, '--reverse', '--date-order', '-p', '-m', '--unified=0',
    '--no-renames', '--no-color', '--no-ext-diff', '--no-textconv', '--src-prefix=a/', '--dst-prefix=b/',
    '--format=%x01%H%n%B',
  ], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
  const exited = new Promise<number | null>((done, fail) => child.on('error', fail).on('close', done));

  const found = new Map<string, Finding>();
  const commits = new Set<string>();
  let commit = '';
  let file = '(commit message)';
  let inHeader = false;
  let block: string[] = [];
  let firstLine = 1;
  const flush = () => {
    for (const finding of findSecrets(block.join('\n'), file, firstLine)) {
      const key = `${finding.fingerprint} ${finding.file}`;
      if (!found.has(key)) found.set(key, { ...finding, commit });
    }
    block = [];
  };

  for await (const line of createInterface({ input: child.stdout, crlfDelay: Infinity })) {
    if (line.startsWith('\x01')) {
      flush();
      commit = line.slice(1);
      commits.add(commit);
      file = '(commit message)';
      inHeader = false;
      firstLine = 1;
    } else if (line.startsWith('diff --git ')) {
      flush();
      inHeader = true;
    } else if (inHeader && line.startsWith('+++ ')) {
      file = line.slice(4).replace(/^b\//, '').replace(/\t$/, '');
    } else if (line.startsWith('@@ ')) {
      flush();
      inHeader = false;
      firstLine = Number(/\+(\d+)/.exec(line)?.[1] ?? 1);
    } else if (!inHeader && file === '(commit message)') {
      block.push(line);
    } else if (!inHeader && line.startsWith('+')) {
      block.push(line.slice(1));
    }
  }
  flush();
  const status = await exited;
  if (status !== 0) throw new Error(`git log exited ${status}`);
  return { findings: [...found.values()], commits: commits.size };
}

export function describe({ rule, file, line, masked, fingerprint, commit }: Finding): string {
  return `${commit ? `${commit.slice(0, 12)} ` : ''}${redact(file)}:${line}: ${rule} ${masked} [${fingerprint}]`;
}

export async function main(args: string[], root: string): Promise<number> {
  const [mode, ...rest] = args;
  if (rest.length || (mode && mode !== '--staged' && mode !== '--history')) {
    console.error('usage: pnpm secret-scan [--staged | --history]');
    return 2;
  }
  const history = mode === '--staged' ? undefined : await scanHistory(root, mode ? '--all' : 'HEAD');
  const current = mode === '--staged' ? scanStaged(root) : mode ? [] : scanTracked(root);
  // A value still in a tracked file is reported there, not again at the commit that added it.
  const listed = new Set(current.map(finding => `${finding.fingerprint} ${finding.file}`));
  const all = [...current, ...(history?.findings ?? []).filter(finding => !listed.has(`${finding.fingerprint} ${finding.file}`))];
  const scanned = !history ? 'the staged changes' : `${mode ? '' : 'the tracked files and '}${history.commits} commits`;
  const { allows, problems } = readAllowlist(root);
  const findings = all.filter(finding => !allows(finding));
  if (!findings.length && !problems.length) {
    console.log(`No secrets in ${scanned}.`);
    return 0;
  }
  console.error([...problems, ...findings.map(describe)].join('\n'));
  if (findings.length) {
    console.error(`\n${findings.length} possible secret(s) in ${scanned}. Revoke a real one where it was issued, then remove it.`
      + ` For a false positive, add '<fingerprint in brackets> <path> <reason>' to ${ALLOWLIST}, with a path that has spaces in double quotes.`);
  }
  return 1;
}

/** `main` for the repository `directory` is in, with a failure to scan as exit 2. */
export async function run(args: string[], directory: string): Promise<number> {
  try {
    return await main(args, git(directory, 'rev-parse', '--show-toplevel').trim());
  } catch (error) {
    // The message of a failed git call can quote file contents, so only its first line is shown.
    console.error(`Could not scan: ${error instanceof Error ? redact(error.message.split('\n')[0]) : 'unknown error'}`);
    return 2;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await run(process.argv.slice(2), '.');
}
