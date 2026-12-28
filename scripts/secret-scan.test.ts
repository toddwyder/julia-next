// The last test scans this repository's tracked files and the history of HEAD: the `package-tests` CI job runs every
// test file, so a committed secret turns it red. The fake secrets below are joined up at run
// time, so that no line of this file looks like one.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { ALLOWLIST, findSecrets } from './secret-scan.ts';

const root = join(import.meta.dirname, '..');
const script = join(import.meta.dirname, 'secret-scan.ts');

/** Random-looking, repeatable, and with both letters and digits. */
const noise = (length: number, alphabet = 'base64url') =>
  Array.from({ length: 8 }, (_, part) => createHash('sha512').update(`fake ${part}`).digest(alphabet as 'base64url'))
    .join('').replace(/[-_]/g, '7').slice(0, length);
const upper = (length: number) => noise(length).toUpperCase();
const hex = (length: number) => noise(length, 'hex');
const uuid = () => [8, 4, 4, 4, 12].map(hex).join('-');
const joined = (...parts: string[]) => parts.join('');

const marker = (kind: string) => joined('-----BEGIN ', kind, 'PRIVATE', ' KEY-----');

const BARE: [rule: string, secret: string][] = [
  ['google-api-key', joined('AI', 'za', noise(35))],
  ['gemini-api-key', joined('AQ', '.', noise(40))],
  ['google-oauth-secret', joined('GOC', 'SPX-', noise(28))],
  ['google-oauth-token', joined('1/', '/0', noise(60))],
  ['google-play-token', joined('aas_', 'et/', noise(80))],
  ['model-provider-key', joined('s', 'k-proj-', noise(40))],
  ['github-token', joined('gh', 'p_', noise(36))],
  ['github-token', joined('github_', 'pat_', noise(70))],
  ['slack-token', joined('xo', 'xb-', noise(30))],
  ['aws-access-key', joined('AK', 'IA', upper(16))],
  ['vercel-token', joined('vc', 'p_', noise(40))],
  ['sentry-token', joined('sntr', 'ys_', noise(60))],
  ['sentry-token', joined('sntr', 'yu_', hex(64))],
  ['linear-token', joined('li', 'n_api_', noise(40))],
  ['axiom-token', joined('xa', 'at-', uuid())],
  ['1password-token', joined('op', 's_ey', 'J', noise(80))],
  ['jwt', joined('ey', 'J', noise(20), '.ey', 'J', noise(30), '.', noise(40))],
];
const FAKES: [rule: string, line: string, secret: string][] = BARE.map(([rule, secret]) => [rule, `value ${secret} end`, secret]);

const inContext = (rule: string, secret: string, before: string, after = ''): [string, string, string] => [rule, `${before}${secret}${after}`, secret];
FAKES.push(
  inContext('slack-webhook', joined('T0', upper(8), '/B0', upper(8), '/', noise(24)), 'https://hooks.slack.com/services/'),
  inContext('ifttt-key', noise(22), 'https://maker.ifttt.com/trigger/dinner/with/key/'),
  inContext('password-in-url', noise(20), 'postgres://julia:', '@db.example.com/recipes'),
  inContext('assigned-secret', noise(24), 'VERCEL_TOKEN='),
  inContext('assigned-secret', noise(24), '{ "client_secret": "', '" }'),
  inContext('private-key', noise(64), `${marker('RSA ')}\n`),
  inContext('private-key', noise(64), `"private_key": "${marker('')}\\n`),
);

for (const [rule, text, secret] of FAKES) {
  test(`${rule} is found and never printed: ${text.slice(0, 12).replace(/\s+/g, ' ')}`, () => {
    const findings = findSecrets(`first line\n${text}`, 'file.txt');
    assert.deepEqual(findings.map(finding => finding.rule), [rule]);
    assert.ok(!JSON.stringify(findings).includes(secret.slice(0, 8)), 'the finding holds more than a masked prefix');
  });
}

test('a password in a connection string is found with or without digits', () => {
  const letters = joined('correct', 'horsebattery');
  for (const line of [
    `DATABASE_URL=postgres://julia:${letters}@db.internal:5432/recipes`,
    `redis://:${letters}@cache.internal`,
    `amqp://julia:${letters.slice(0, 6)}@queue.internal`,
  ]) {
    assert.deepEqual(findSecrets(line, '.env').map(finding => finding.rule), ['password-in-url'], line.slice(0, 16));
  }
});

test('a random value given to a database or URL name is found', () => {
  for (const name of ['DATABASE_URL', 'PROD_DATABASE', 'DEPLOY_HOOK_URL']) {
    assert.deepEqual(findSecrets(`${name}=${noise(32)}`, '.env').map(finding => finding.rule), ['assigned-secret'], name);
  }
});

test('a password of letters alone is found in an env file or in quotes, and a variable name is not', () => {
  const letters = joined('qhzKvTmWbXrN', 'pLdGsYfJcAeU');
  for (const line of [`DB_PASSWORD=${letters}`, `API_TOKEN: ${letters}`, `const password = '${letters}';`]) {
    assert.deepEqual(findSecrets(line, '.env').map(finding => finding.rule), ['assigned-secret'], line.slice(0, 16));
  }
  assert.deepEqual(findSecrets('const apiKey = sessionKeyFromTheVault;', 'a.ts'), []);
});

test('a short password is never shown whole', () => {
  for (const password of ['qzv', 'qzvk', 'qzvkjxw']) {
    const [finding] = findSecrets(`postgres://julia:${password}@db.internal/recipes`, '.env');
    assert.ok(!finding.masked.includes(password), password);
    assert.ok(finding.masked.startsWith(password.slice(0, Math.floor(password.length / 4))));
  }
});

test('names, code and prose about secrets are not secrets', () => {
  const harmless = [
    'const token = process.env.SENTRY_AUTH_TOKEN;',
    'inputTokens: v2Usage.inputTokens,',
    'API_KEY=your-api-key-goes-here',
    `a key begins with ${marker('')} and ends with a footer`,
    'https://user:password@example.com',
    'postgres://julia:${PASSWORD}@db.internal/recipes',
    'DATABASE_URL=postgres://localhost:5432/recipes',
    'BASE_URL=https://julia.example.com/recipes/42',
    `https://github.com/o/r/commit/${hex(40)}`,
    'run the task-runner-with-a-very-long-name-2 now',
  ];
  assert.deepEqual(findSecrets(harmless.join('\n'), 'file.txt'), []);
});

function run(directory: string, ...args: string[]) {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of Object.keys(env)) if (name.startsWith('GIT_')) delete env[name];
  const result = spawnSync(process.execPath, [script, ...args], { cwd: directory, env, encoding: 'utf8' });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

function repository(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'secret-scan-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: directory, stdio: 'pipe' });
  git('init', '--quiet', '--initial-branch=main');
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(directory, path)), { recursive: true });
    writeFileSync(join(directory, path), text);
    git('add', path);
  };
  const scan = (...args: string[]) => run(directory, ...args);
  return { directory, git, write, scan };
}

const key = joined('AI', 'za', noise(35));

test('the tracked, staged and history scans each look in their own place', t => {
  const { git, write, scan } = repository(t);
  write('config.ts', 'const ok = 1;\n');
  git('commit', '--quiet', '-m', 'start');
  assert.equal(scan().status, 0);

  write('config.ts', `const ok = 1;\nconst key = "${key}";\n`);
  for (const args of [[], ['--staged']]) {
    const { status, output } = scan(...args);
    assert.equal(status, 1);
    assert.match(output, /config\.ts:2: google-api-key AIza…/);
    assert.ok(!output.includes(key));
  }
  assert.equal(scan('--history').status, 0, 'nothing is committed yet');

  git('commit', '--quiet', '-m', 'add key');
  write('config.ts', 'const ok = 1;\n');
  git('commit', '--quiet', '-m', 'remove key');
  assert.equal(scan('--staged').status, 0);
  for (const args of [[], ['--history']]) {
    const { status, output } = scan(...args);
    assert.equal(status, 1);
    assert.match(output, /[0-9a-f]{12} config\.ts:2: google-api-key AIza…/);
    assert.ok(!output.includes(key));
  }
});

test('a one-commit clone, as CI makes, still finds a secret removed by a later commit, and is left as it was', t => {
  const { directory, git, write } = repository(t);
  write('config.ts', `const key = "${key}";\n`);
  git('commit', '--quiet', '-m', 'add key');
  write('config.ts', 'const ok = 1;\n');
  git('commit', '--quiet', '-m', 'remove key');
  const parent = mkdtempSync(join(tmpdir(), 'secret-scan-clone-'));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  git('clone', '--quiet', '--depth', '1', `file://${directory}`, join(parent, 'clone'));
  const clone = join(parent, 'clone');
  // Other tests run in the same checkout: the type check there fetches the base branch only
  // while the clone is still shallow, so a scan that deepens it leaves them without a base.
  const state = () => ['rev-parse --is-shallow-repository', 'for-each-ref', 'count-objects -v']
    .map(command => execFileSync('git', command.split(' '), { cwd: clone, encoding: 'utf8' }));
  const before = state();

  for (const args of [[], ['--history']]) {
    const { status, output } = run(clone, ...args);
    assert.equal(status, 1);
    assert.match(output, /config\.ts:1: google-api-key/);
  }
  assert.deepEqual(state(), before);
});

test('history includes other branches, merge results and commit messages', t => {
  const { git, write, scan } = repository(t);
  write('a.txt', 'a\n');
  git('commit', '--quiet', '-m', 'start');
  git('switch', '--quiet', '-c', 'side');
  write('b.txt', 'b\n');
  git('commit', '--quiet', '-m', `message holding ${joined('gh', 'p_', noise(36))}`);
  git('switch', '--quiet', 'main');
  git('merge', '--quiet', '--no-ff', '--no-commit', 'side');
  write('merged.txt', `${key}\n`);
  git('commit', '--quiet', '-m', 'merge');
  git('rm', '--quiet', 'merged.txt');
  git('commit', '--quiet', '-m', 'remove');
  const { output } = scan('--history');
  assert.match(output, /\(commit message\):\d+: github-token/);
  assert.match(output, /merged\.txt:1: google-api-key/);
});

test('an allowlist entry needs a reason and covers one value in one file', t => {
  const { write, scan } = repository(t);
  const [{ fingerprint }] = findSecrets(key, 'x');
  write('a.txt', `${key}\n`);
  write(ALLOWLIST, `${fingerprint} a.txt a public key\n`);
  assert.equal(scan().status, 0);

  write('b.txt', `${key}\n`);
  assert.match(scan().output, /b\.txt:1: google-api-key/);

  write(ALLOWLIST, `${fingerprint} a.txt\n${fingerprint} b.txt a public key\n`);
  const { status, output } = scan();
  assert.equal(status, 1);
  assert.match(output, /allowlist\.txt:1: an entry needs/);
  assert.match(output, /a\.txt:1: google-api-key/);
});

test('a malformed allowlist line is named by number and never echoed', t => {
  const { write, scan } = repository(t);
  write(ALLOWLIST, `# pasted by mistake\n${key}\n${key} a.txt\n`);
  const { status, output } = scan();
  assert.equal(status, 1);
  assert.match(output, /secret-scan-allowlist\.txt:2: an entry needs/);
  assert.match(output, /secret-scan-allowlist\.txt:3: an entry needs/);
  assert.ok(!output.includes(key));
});

test('a key in a file name is masked too', t => {
  const { git, write, scan } = repository(t);
  write(`backup/${key}.txt`, `${key}\n`);
  git('commit', '--quiet', '-m', 'add');
  const { status, output } = scan();
  assert.equal(status, 1);
  assert.match(output, /backup\/AIza…\(39 characters\)\.txt:1:/);
  assert.ok(!output.includes(key));
});

test('a path with spaces can be allowlisted in double quotes', t => {
  const { git, write, scan } = repository(t);
  const [{ fingerprint }] = findSecrets(key, 'x');
  write('my notes/a key.txt', `${key}\n`);
  write(ALLOWLIST, `${fingerprint} "my notes/a key.txt" a public key\n`);
  git('commit', '--quiet', '-m', 'add');
  assert.equal(scan().status, 0);

  write(ALLOWLIST, `${fingerprint} "my notes/a key.txt"\n`);
  assert.match(scan().output, /allowlist\.txt:1: an entry needs/);
});

// The job that runs this command is the only one a documents-only pull request gets.
test('the branch check command also scans, so a key in a README fails it', t => {
  const { directory, git, write } = repository(t);
  write('README.md', `${key}\n`);
  git('commit', '--quiet', '-m', 'docs only');
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of Object.keys(env)) if (name.startsWith('GIT')) delete env[name];
  const result = spawnSync(process.execPath, [join(import.meta.dirname, 'check-branch-pr.mjs')], { cwd: directory, env, encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /README\.md:1: google-api-key/);
  assert.ok(!`${result.stdout}${result.stderr}`.includes(key));

  const hygiene = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8').split('\n  repository-hygiene:')[1].split('\n  package-tests:')[0];
  assert.match(hygiene, /node scripts\/check-branch-pr\.mjs/);
});

test('an unknown option is not a clean scan', t => {
  assert.equal(repository(t).scan('--stagd').status, 2);
});

test('this repository holds no secret, in its files or in the commits HEAD reaches', () => {
  const result = spawnSync(process.execPath, [script], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);
});
