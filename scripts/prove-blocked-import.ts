// `node scripts/prove-blocked-import.ts` drives the real import route of the built app against real
// recipe sites, and checks each answer and the event the server logged for it. It forces the two
// failures a person can meet: a page that is gone, and a reader that turns Julia's key down.
//
// Needs `pnpm build` first and JINA_API_KEY. The server it starts is a preview-style demo, which
// asks no sign-in. It is given no Axiom settings, and its Sentry address is this script, which
// reads what Sentry would have been sent. So nothing reaches production's records.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gunzipSync } from 'node:zlib';
import { setTimeout as sleep } from 'node:timers/promises';

const DEAD = 'https://www.seriouseats.com/the-best-chocolate-chip-cookies-recipe';
const LIVE = 'https://www.seriouseats.com/the-food-lab-best-chocolate-chip-cookie-recipe';
const PORT = 3917;

const key = process.env.JINA_API_KEY;
if (!key) throw new Error('JINA_API_KEY is not set');

let sentry = '';
const sink = createServer(async (request, response) => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  sentry += request.headers['content-encoding'] === 'gzip' ? gunzipSync(body) : body;
  response.end('{}');
}).listen(0, '127.0.0.1');
await once(sink, 'listening');
const dsn = `http://public@127.0.0.1:${(sink.address() as AddressInfo).port}/1`;
const KEY_REFUSED = 'the reader service refused Julia';

type Expected = { url: string; status: string; event: Record<string, RegExp> };

/** Returns what was wrong. */
async function withServer(jinaKey: string, alerts: boolean, expected: Expected[]): Promise<string[]> {
  const env: NodeJS.ProcessEnv = { ...process.env, JINA_API_KEY: jinaKey, JULIA_PREVIEW_DEMO: '1' };
  for (const name of ['VERCEL', 'VERCEL_ENV', 'VERCEL_TARGET_ENV', 'AXIOM_TOKEN', 'AXIOM_DATASET', 'NEXT_PUBLIC_FIREBASE_EMULATOR']) delete env[name];
  env.NEXT_PUBLIC_SENTRY_DSN = dsn;
  sentry = '';
  const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', String(PORT), '-H', '127.0.0.1'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  server.stdout.on('data', data => { log += data; });
  server.stderr.on('data', data => { log += data; });
  const wrong: string[] = [];
  try {
    for (let tries = 0; !log.includes('Ready'); tries += 1) {
      if (tries > 100 || server.exitCode !== null) throw new Error(`The server did not start:\n${log}`);
      await sleep(200);
    }
    for (const { url, status, event } of expected) {
      const from = log.length;
      const response = await fetch(`http://127.0.0.1:${PORT}/api/recipe-import`, { method: 'POST', body: JSON.stringify({ url }), signal: AbortSignal.timeout(60_000) });
      const answer: any = await response.json();
      const logged = () => log.slice(from).split('\n').find(line => line.includes('"julia-next.recipe-import"'));
      for (let tries = 0; !logged() && tries < 50; tries += 1) await sleep(200);
      console.log(`\n${url}\n  answer: HTTP ${response.status} status=${answer.status}${answer.draft ? ` title="${answer.draft.title}"` : ''}\n  event:  ${logged()}`);
      const sent = JSON.parse(logged() ?? '{}');
      if (answer.status !== status) wrong.push(`${url}: answered ${answer.status}, not ${status}`);
      if ('tried' in answer) wrong.push(`${url}: the answer carries the log's field "tried"`);
      for (const [field, pattern] of Object.entries(event)) {
        if (!pattern.test(String(sent[field]))) wrong.push(`${url}: the event's ${field} is ${sent[field]}, not ${pattern}`);
      }
    }
    for (let tries = 0; alerts && !sentry.includes(KEY_REFUSED) && tries < 50; tries += 1) await sleep(200);
    const alerted = sentry.includes(KEY_REFUSED);
    console.log(`  sentry: ${alerted ? `sent "${KEY_REFUSED}’s key"` : 'no alert about the reader’s key'}`);
    if (alerted !== alerts) wrong.push(`Sentry was ${alerted ? '' : 'not '}told the reader refused the key`);
  } finally {
    server.kill();
    await once(server, 'close');
  }
  return wrong;
}

const wrong = [
  ...await withServer(key, false, [
    { url: DEAD, status: 'not-found', event: { outcome: /^not-found$/, tried: /^reader=page-404 / } },
    { url: LIVE, status: 'recipe', event: { outcome: /^recipe$/, via: /^reader$/ } },
  ]),
  // The dead link again, with a key the reader refuses.
  ...await withServer('jina_not_a_key', true, [
    { url: DEAD, status: 'reader-refused', event: { outcome: /^reader-refused$/, tried: /^reader=refused-40[12] / } },
  ]),
];
sink.close();
console.log(wrong.length ? `\nFAILED\n${wrong.join('\n')}` : '\nPASSED');
process.exitCode = wrong.length ? 1 : 0;
