// What the smoke's session must never reach: another origin, the terminal or a run record.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';

import { LIVE, nameTheRun, smoke } from './smoke.ts';

const listen = async (handler: Parameters<typeof createServer>[1]) => {
  const server = createServer(handler);
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  return { server, origin: `http://127.0.0.1:${(server.address() as { port: number }).port}` };
};

test('a redirect of the app’s own request takes no credentials to another origin', async t => {
  const received: (string | undefined)[] = [];
  const open = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*, authorization', 'access-control-allow-methods': '*' };
  const other = await listen((request, response) => {
    if (request.method !== 'OPTIONS') received.push(request.headers.authorization);
    response.writeHead(200, open).end('{}');
  });
  const app = await listen((request, response) => {
    if (request.url === '/api/go') return void response.writeHead(307, { location: `${other.origin}/taken` }).end();
    response.end(request.url === '/api/ok' ? JSON.stringify([request.headers.authorization, request.headers['x-julia-run']]) : '<p>app</p>');
  });
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); app.server.close(); other.server.close(); });
  const page = await browser.newPage();
  await nameTheRun(page, app.origin, 'smoke-run-1');
  await page.goto(app.origin);
  const ask = (path: string) => page.evaluate(async path => fetch(path, { headers: { Authorization: 'Bearer token-1' } }).then(response => response.text(), () => 'stopped'), path);
  // The app's own server still gets both.
  assert.equal(await ask('/api/ok'), '["Bearer token-1","smoke-run-1"]');
  assert.equal(await ask('/api/go'), 'stopped');
  assert.deepEqual(received.filter(Boolean), []);
});

// Put together here, so that no line of this file reads as a credential.
const [ID, REFRESH, PRINTED] = ['id', 'refresh', 'printed'].map(kind => ['opaque', kind, 'value', '0001'].join('-'));
const SESSION = { idToken: ID, email: 'julia-smoke@julia-test.invalid', localId: 'u', refreshToken: REFRESH };

/** A repository whose one script runs the smoke until the session is in the browser. */
function repository() {
  const repo = mkdtempSync(join(tmpdir(), 'julia-smoke-test-'));
  writeFileSync(join(repo, 'run.mjs'), `
import { smoke, LIVE } from ${JSON.stringify(new URL('./smoke.ts', import.meta.url).href)};
const given = process.env.DEBUG;
const session = ${JSON.stringify(SESSION)};
// Read before the smoke starts, which turns the logging off for itself.
console.log('debugging is ' + (given ?? 'off'));
const send = async url => url === LIVE + '/api/health' ? Response.json({ status: 'ok', commit: process.env.JULIA_SMOKE_COMMIT })
  : url.includes('signInWithPassword') ? Response.json(session)
  : url.endsWith('/testHousehold/members') ? Response.json({ fields: { emails: { arrayValue: { values: [{ stringValue: session.email }] } } } })
  : url.includes('/testRecipes') ? Response.json({})
  : url.endsWith('/api/recipe-events') ? new Response(null, { status: 204 }) : new Response('', { status: 403 });
const page = words => ({ status: 200, contentType: 'text/html', body: '<p>' + words + '</p><input aria-label="Paste a link, or the recipe’s text">' });
await smoke(line => console.log(line), process.env.JULIA_SMOKE_REPORTS, {
  address: LIVE, send, secret: async () => 'a-password-that-is-long',
  onContext: context => context.route(LIVE + '/**', route => {
    context.setDefaultTimeout(2000);
    const path = new URL(route.request().url()).pathname;
    return route.fulfill(page(path === '/' ? 'what are we cooking today?' : 'Signed in as ' + session.email));
  }),
});
console.log('opaque: ' + JSON.stringify({ ['refresh' + 'Token']: ${JSON.stringify(PRINTED)} }));
`);
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.email=a@b.invalid', '-c', 'user.name=a', ...args], { cwd: repo });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'x');
  return repo;
}

const environment = (reports: string) => ({ ...process.env, DEBUG: 'pw:protocol', JULIA_SMOKE_REPORTS: reports, JULIA_SMOKE_COMMIT: 'a'.repeat(40) });
const LEAK = /opaque-(id|refresh)-value/;

test('with Playwright’s protocol logging asked for, the smoke prints no token', t => {
  const repo = repository();
  const reports = mkdtempSync(join(tmpdir(), 'julia-smoke-test-'));
  t.after(() => { rmSync(repo, { recursive: true, force: true }); rmSync(reports, { recursive: true, force: true }); });
  const run = spawnSync(process.execPath, ['run.mjs'], { cwd: repo, encoding: 'utf8', env: environment(reports), maxBuffer: 64 * 1024 * 1024, timeout: 120_000 });
  assert.match(run.stdout, /ok {4}the site opens the test household/, run.stderr.slice(-2000));
  assert.doesNotMatch(run.stdout, LEAK);
  assert.doesNotMatch(run.stderr, LEAK);
});

test('a recorded run keeps no token, turns debug logging off and is for its owner only, under umask 000', t => {
  const repo = repository();
  const reports = mkdtempSync(join(tmpdir(), 'julia-smoke-test-'));
  const out = join(mkdtempSync(join(tmpdir(), 'julia-smoke-test-')), 'records');
  t.after(() => [repo, reports, join(out, '..')].forEach(path => rmSync(path, { recursive: true, force: true })));
  const recorder = fileURLToPath(new URL('./proof-record.ts', import.meta.url));
  const run = spawnSync('sh', ['-c', 'umask 000; exec "$0" "$@"', process.execPath, recorder, '--out', out, '--', 'node', 'run.mjs'], { cwd: repo, encoding: 'utf8', env: environment(reports), maxBuffer: 64 * 1024 * 1024, timeout: 120_000 });
  assert.equal(run.status, 0, `${run.stdout.slice(-2000)}${run.stderr.slice(-2000)}`);
  const [name] = readdirSync(out);
  const kept = readFileSync(join(out, name), 'utf8');
  for (const text of [run.stdout, run.stderr, kept]) assert.doesNotMatch(text, /opaque-(id|refresh|printed)-value/);
  assert.match(kept, /debugging is off/);
  assert.equal(statSync(join(out, name)).mode & 0o777, 0o600);
  assert.equal(statSync(out).mode & 0o777, 0o700);
  const log = join(reports, 'smoke.jsonl');
  assert.equal(statSync(log).mode & 0o777, 0o600);
});

const script = (name: string) => fileURLToPath(new URL(name, import.meta.url));

test('under Node’s own tracing nothing is started, so no password is printed', t => {
  const repo = mkdtempSync(join(tmpdir(), 'julia-smoke-test-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  writeFileSync(join(repo, 'fixture.mjs'), "console.log('fixture ran');\n");
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.email=a@b.invalid', '-c', 'user.name=a', ...args], { cwd: repo });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'x');
  const secret = ['opaque', 'password', 'value', '0001'].join('-');
  const commands = [
    [script('./proof-record.ts'), '--out', join(repo, 'unused'), '--', 'node', 'fixture.mjs'],
    [script('./smoke.ts')],
    [script('./close-card.ts'), 'JUL-1', '--check'],
  ];
  for (const tracing of [{ NODE_DEBUG: 'child_process' }, { NODE_OPTIONS: '--trace-warnings' }]) {
    for (const command of commands) {
      const run = spawnSync(process.execPath, command, {
        cwd: repo, encoding: 'utf8', timeout: 60_000,
        env: { PATH: process.env.PATH, HOME: repo, JULIA_TEST_PASSWORD: secret, JULIA_VERIFY_URL: 'http://127.0.0.1:9', JULIA_SMOKE_REPORTS: join(repo, 'reports'), JULIA_CLOSE_CARD_LOG: join(repo, 'gate.jsonl'), ...tracing } as unknown as NodeJS.ProcessEnv,
      });
      const where = `${command[0]} ${JSON.stringify(tracing)}`;
      assert.equal(run.status, 2, `${where}: ${run.stdout}`);
      assert.match(run.stdout + run.stderr, /would print what is passed to other programs/, where);
      assert.doesNotMatch(run.stdout + run.stderr, new RegExp(`${secret}|fixture ran`), where);
    }
  }
});

test('every folder and file the smoke writes is for its owner only, under umask 000', t => {
  const root = mkdtempSync(join(tmpdir(), 'julia-smoke-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const smoke = (reports: string, env: Record<string, string>) => spawnSync('sh', ['-c', 'umask 000; exec "$0" "$@"', process.execPath, script('./smoke.ts')], {
    encoding: 'utf8', timeout: 60_000, env: { PATH: process.env.PATH, HOME: root, JULIA_SMOKE_REPORTS: reports, ...env } as unknown as NodeJS.ProcessEnv,
  });
  const mode = (path: string) => statSync(path).mode & 0o777;
  // A refusal writes only the log, so the log's own folder is made here.
  const refused = join(root, 'refused');
  assert.equal(smoke(refused, {}).status, 2);
  assert.deepEqual([mode(refused), mode(join(refused, 'smoke.jsonl'))], [0o700, 0o600]);
  // A run that reaches a step makes a folder for its report and screenshots.
  const ran = join(root, 'ran');
  smoke(ran, { JULIA_VERIFY_URL: 'http://127.0.0.1:9', JULIA_SMOKE_COMMIT: 'a'.repeat(40), NEXT_PUBLIC_FIREBASE_EMULATOR: '1', NEXT_PUBLIC_AUTH_EMULATOR_HOST: '127.0.0.1:9', NEXT_PUBLIC_FIRESTORE_EMULATOR_HOST: '127.0.0.1:9', JULIA_TEST_PASSWORD: 'long-enough-password-here' });
  const [shots] = readdirSync(ran).filter(name => name !== 'smoke.jsonl');
  assert.ok(existsSync(join(ran, shots, 'report.txt')));
  assert.deepEqual([mode(ran), mode(join(ran, shots)), mode(join(ran, shots, 'report.txt'))], [0o700, 0o700, 0o600]);
});

test('through pnpm, under Node’s tracing, the password is printed no times at all', t => {
  const home = mkdtempSync(join(tmpdir(), 'julia-smoke-test-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const root = fileURLToPath(new URL('..', import.meta.url));
  const secret = ['opaque', 'password', 'value', '0002'].join('-');
  const commands = [['smoke'], ['-s', 'smoke'], ['run', 'smoke'], ['exec', 'node', 'scripts/smoke.ts'], ['proof-run', '--', 'pnpm', 'smoke'], ['close-card', 'JUL-1', '--check']];
  const runs = [...commands.map(command => ({ command, cwd: root })), { command: ['smoke'], cwd: join(root, 'scripts') }];
  for (const tracing of [{ NODE_DEBUG: 'child_process' }, { NODE_OPTIONS: '--trace-warnings' }]) {
    for (const { command, cwd } of runs) {
      const run = spawnSync('pnpm', command, {
        cwd, encoding: 'utf8', timeout: 90_000, maxBuffer: 16 * 1024 * 1024,
        env: { PATH: process.env.PATH, HOME: home, JULIA_TEST_PASSWORD: secret, JULIA_VERIFY_URL: 'http://127.0.0.1:9', JULIA_SMOKE_REPORTS: join(home, 'reports'), JULIA_CLOSE_CARD_LOG: join(home, 'gate.jsonl'), ...tracing } as unknown as NodeJS.ProcessEnv,
      });
      const where = `pnpm ${command.join(' ')} ${JSON.stringify(tracing)}`;
      assert.equal((run.stdout + run.stderr).split(secret).length - 1, 0, `${where} printed the password`);
      assert.equal(run.status, 2, `${where}: ${run.stdout}`);
      assert.match(run.stderr, /would print what is passed to other programs/, where);
    }
  }
});

/** Fails with the names of the variables that leaked and nothing of what they hold: a real leak is a real value. */
function assertNoLeak(environments: string[]) {
  const names = environments.flatMap(environment => environment.split('\0'))
    .filter(entry => /synthetic-|LINEAR_API_KEY|JULIA_TEST_PASSWORD|GH_TOKEN/.test(entry))
    .map(entry => /^(\w+)=/.exec(entry)?.[1] ?? 'an unnamed entry');
  assert.deepEqual([...new Set(names)], [], 'the browser holds variables it should not');
}

test('a leak into the browser is reported by the variable’s name, never its value', () => {
  const environment = ['PATH=/bin', 'LINEAR_API_KEY=value-of-the-key', 'OTHER=synthetic-value-of-other', ''].join('\0');
  assert.throws(() => assertNoLeak([environment]), (error: Error) => {
    const text = inspect(error, { depth: 10 });
    assert.match(text, /LINEAR_API_KEY/);
    assert.match(text, /OTHER/);
    assert.ok(!/value-of-the-key|synthetic-value-of-other|\/bin/.test(text), 'the failure text holds a value');
    return true;
  });
});

test('the browser the smoke starts holds no token or password of the shell’s', async t => {
  const reports = mkdtempSync(join(tmpdir(), 'julia-smoke-test-'));
  const held = { LINEAR_API_KEY: 'synthetic-linear-value', JULIA_TEST_PASSWORD: 'synthetic-password-value', GH_TOKEN: 'synthetic-gh-value', JULIA_SMOKE_REPORTS: reports, JULIA_SMOKE_COMMIT: 'a'.repeat(40) };
  const before = Object.fromEntries(Object.keys(held).map(name => [name, process.env[name]]));
  t.after(() => {
    for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
    rmSync(reports, { recursive: true, force: true });
  });
  Object.assign(process.env, held);
  const send = (async (url: string) => url === `${LIVE}/api/health` ? Response.json({ status: 'ok', commit: 'a'.repeat(40) })
    : url.includes('signInWithPassword') ? Response.json(SESSION)
    : url.endsWith('/testHousehold/members') ? Response.json({ fields: { emails: { arrayValue: { values: [{ stringValue: SESSION.email }] } } } })
    : new Response('{}')) as typeof fetch;

  /** The environment of every browser process under this one, as the system holds it. */
  const browsers = () => {
    const parents = new Map(readdirSync('/proc').filter(name => /^\d+$/.test(name)).flatMap(pid => {
      try { return [[Number(pid), Number(/^\d+ \(.*\) \S (\d+)/s.exec(readFileSync(`/proc/${pid}/stat`, 'utf8'))![1])] as const]; } catch { return []; }
    }));
    const under = (pid: number): boolean => { const parent = parents.get(pid); return parent === process.pid || (!!parent && parent > 1 && under(parent)); };
    return [...parents.keys()].filter(under).flatMap(pid => {
      try { return /chrom|headless_shell/i.test(readFileSync(`/proc/${pid}/cmdline`, 'utf8')) ? [readFileSync(`/proc/${pid}/environ`, 'utf8')] : []; } catch { return []; }
    });
  };
  let seen: string[] = [];
  await smoke(() => {}, reports, {
    address: LIVE, send, secret: async () => 'a-password-that-is-long',
    onContext: async context => {
      seen = browsers();
      await context.route(`${LIVE}/**`, (route: any) => route.fulfill({ status: 200, contentType: 'text/html', body: '<p>what are we cooking today?</p>' }));
    },
  });
  assert.ok(seen.some(environment => environment.includes('PATH=')), 'no browser process was read');
  assertNoLeak(seen);
});
