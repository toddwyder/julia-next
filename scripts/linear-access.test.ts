import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspect } from 'node:util';

import { linearAuthorization, type Sources } from './linear-access.ts';
import { redact } from './observe-plan.ts';

const KEYS = JSON.stringify({ LINEAR_CLIENT_ID: 'the-client', LINEAR_CLIENT_SECRET: 'very-hidden-client-value', LINEAR_OAUTH_SCOPE: 'read write comments:create' });
const HIDDEN = ['given-env-value', 'very-hidden-client-value', 'fresh-app-value', 'vault-value'];

function sources(over: Partial<Sources> = {}) {
  const asked: string[] = [];
  const all: Sources = {
    env: {},
    keys: async () => { asked.push('keys'); return KEYS; },
    fetch: (async (url: string, init: RequestInit) => {
      asked.push(`${url} ${String(init.body)}`);
      return Response.json({ access_token: 'fresh-app-value' });
    }) as typeof fetch,
    onePassword: async () => { asked.push('1password'); return 'vault-value'; },
    secrets: [],
    ...over,
  };
  return { all, asked };
}

test('LINEAR_API_KEY comes first, then the app, then 1Password', async () => {
  const env = sources({ env: { LINEAR_API_KEY: 'given-env-value' } });
  assert.equal(await linearAuthorization(env.all), 'given-env-value');
  assert.deepEqual(env.asked, []);

  const app = sources();
  assert.equal(await linearAuthorization(app.all), 'Bearer fresh-app-value');
  assert.equal(app.asked.length, 2);
  assert.match(app.asked[1], /oauth\/token grant_type=client_credentials&client_id=the-client&client_secret=very-hidden-client-value&scope=read%2Cwrite%2Ccomments%3Acreate$/);

  const refused = sources({ fetch: (async () => Response.json({ error: 'invalid_client' }, { status: 401 })) as typeof fetch });
  assert.equal(await linearAuthorization(refused.all), 'vault-value');
  const bare = sources({ keys: async () => { throw new Error('ENOENT'); } });
  assert.equal(await linearAuthorization(bare.all), 'vault-value');
});

test('no secret is printed: each is remembered for redaction, and no error repeats one', async (t) => {
  const printed: unknown[] = [];
  for (const method of ['log', 'error', 'warn', 'info', 'debug'] as const) t.mock.method(console, method, (...line: unknown[]) => printed.push(...line));

  for (const [over, value] of [[{ env: { LINEAR_API_KEY: 'given-env-value' } }, 'given-env-value'], [{}, 'fresh-app-value'], [{ keys: async () => '{}' }, 'vault-value']] as const) {
    const one = sources(over);
    const header = await linearAuthorization(one.all);
    assert.ok(one.all.secrets.includes(value), value);
    assert.doesNotMatch(redact(`Authorization ${header} and very-hidden-client-value`, [...one.all.secrets, 'very-hidden-client-value']), /-value/);
  }

  const none = async () => { throw new Error('op said vault-value'); };
  for (const over of [
    { keys: async () => '{"LINEAR_CLIENT_SECRET": very-hidden-client-value' },
    { fetch: (async () => Response.json({ error_description: 'bad very-hidden-client-value' }, { status: 400 })) as typeof fetch },
  ]) {
    const error = await linearAuthorization(sources({ ...over, onePassword: none }).all).then(() => null, (caught: Error) => caught);
    assert.ok(error);
    for (const value of HIDDEN) assert.ok(!inspect(error).includes(value), inspect(error));
  }
  assert.deepEqual(printed, []);
});
