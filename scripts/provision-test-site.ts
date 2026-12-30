// Sets up the test site's own Firebase project (JUL-511) with this machine's Firebase CLI session,
// whose Google account owns it, so that it opens in the Firebase console for that account. It writes
// to that project and no other. A rerun finishes what a failed run left.
//
//   node scripts/provision-test-site.ts                            the project, database, rules and sign-in
//   node scripts/provision-test-site.ts --domain <host> --email <google account>
//                                                                  also let that site sign in
//   node scripts/provision-test-site.ts --check                    how sign-in stands, read only
//
// Google's sign-in settings hold the project's password-hash key and the Google client's secret, so
// no answer from them is ever printed: only what `signInSummary` picks out.
//
// It also makes the one key the test site asks the AI with (no billing, so Google's free quota).
// Recipes are copied in with `pnpm -s restore <backup> --test-site`, and the agents' account is made
// with `pnpm smoke --test-site --setup`. Exit 0: done. 1: a step failed.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { TEST_SITE_FIREBASE_CONFIG } from '../lib/site.ts';
import { accessToken, cliSession } from './firebase-session.mjs';
import { deployRules, ensureAuthorisedDomain, ensureFirestore, ensureProject, ensureWebApp } from './provision-firebase.mjs';
import { googleRefusal, operationRefusal, Refusal, safeMessage } from './safe-error.ts';

const { projectId, appId } = TEST_SITE_FIREBASE_CONFIG;
const PROJECT = { id: projectId, displayName: 'Julia test site' };

type SignInConfig = { signIn?: { email?: { enabled?: boolean } }; authorizedDomains?: string[] };
type Providers = { defaultSupportedIdpConfigs?: { name?: string; enabled?: boolean }[] };

/** All that may be said about sign-in: what is on and which addresses may use it. */
export function signInSummary(config: SignInConfig, providers: Providers) {
  return {
    google: providers.defaultSupportedIdpConfigs?.some(one => one.name?.endsWith('/google.com') && one.enabled === true) ?? false,
    password: config.signIn?.email?.enabled === true,
    domains: config.authorizedDomains ?? [],
  };
}

async function google(url: string, token: string, body?: unknown) {
  const response = await fetch(url, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-goog-user-project': projectId },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  const answer = await response.json().catch(() => ({})) as any;
  if (!response.ok) throw googleRefusal(url, response.status, answer);
  return answer;
}

const AI_KEY_NAME = 'julia-test-site-ai';

/** The resource name of the test project's AI key, made if it is not there. Its value is not read. */
export async function ensureAiKey(token: string): Promise<string> {
  for (const api of ['apikeys.googleapis.com', 'generativelanguage.googleapis.com']) {
    await google(`https://serviceusage.googleapis.com/v1/projects/${projectId}/services/${api}:enable`, token, {});
  }
  const keys = `https://apikeys.googleapis.com/v2/projects/${projectId}/locations/global/keys`;
  const find = async () => ((await google(keys, token)).keys ?? []).find((key: { displayName?: string }) => key.displayName === AI_KEY_NAME)?.name as string | undefined;
  const there = await find();
  if (there) return there;
  await google(keys, token, { displayName: AI_KEY_NAME, restrictions: { apiTargets: [{ service: 'generativelanguage.googleapis.com' }] } });
  for (let tries = 0; tries < 20; tries += 1) {
    await new Promise(resolve => setTimeout(resolve, 3000));
    const made = await find();
    if (made) return made;
  }
  throw new Refusal('the AI key was not there a minute after it was asked for');
}

/** The key itself, for the one place that hands it to the test site. Never print it. */
export async function aiKeyValue(token: string): Promise<string> {
  const { keyString } = await google(`https://apikeys.googleapis.com/v2/${await ensureAiKey(token)}/keyString`, token);
  if (!keyString) throw new Refusal('the AI key has no value');
  return keyString;
}

async function signInState(token: string) {
  const base = `https://identitytoolkit.googleapis.com/admin/v2/projects/${projectId}`;
  return signInSummary(await google(`${base}/config`, token), await google(`${base}/defaultSupportedIdpConfigs`, token));
}

/** Turns on Google sign-in, for people, and password sign-in, for the agents' test account. */
async function ensureSignIn(token: string, supportEmail: string) {
  let operation = await google('https://firebase.googleapis.com/v1alpha/firebase:provisionFirebaseApp', token, {
    appNamespace: appId, parent: `projects/${projectId}`, webInput: {},
    firebaseAuthInput: {
      googleSigninProviderMode: 'PROVIDER_ENABLED', emailAuthProviderMode: 'PROVIDER_ENABLED',
      googleSigninProviderConfig: { publicDisplayName: PROJECT.displayName, customerSupportEmail: supportEmail },
    },
  });
  for (let tries = 0; !operation.done; tries += 1) {
    if (tries === 60) throw new Refusal('sign-in was still being set up after three minutes');
    await new Promise(resolve => setTimeout(resolve, 3000));
    operation = await google(`https://firebase.googleapis.com/v1beta1/${operation.name}`, token);
  }
  if (operation.error) throw operationRefusal('sign-in could not be set up', operation.error);
  return 'on';
}

async function main() {
  const { values } = parseArgs({ options: { domain: { type: 'string' }, email: { type: 'string' }, check: { type: 'boolean' } } });
  const token = await accessToken('provisioning');
  if (values.check) return console.log(JSON.stringify(await signInState(token)));
  const owner = cliSession().email;
  console.log(`project: ${await ensureProject(PROJECT, token)}`);
  const policy = await google(`https://cloudresourcemanager.googleapis.com/v1/projects/${projectId}:getIamPolicy`, token, {});
  const owners: string[] = policy.bindings?.find((binding: { role: string }) => binding.role === 'roles/owner')?.members ?? [];
  if (!owners.includes(`user:${owner}`)) throw new Refusal(`${owner} does not own ${projectId}`);
  console.log(`owner: ${owner}`);
  console.log(`database: ${await ensureFirestore(PROJECT, token)}`);
  const web = await ensureWebApp(PROJECT, token) as { appId?: string };
  if (web.appId !== appId) throw new Refusal(`the web app is not the one lib/site.ts names`);
  console.log(`rules: ${await deployRules(PROJECT, token)}`);
  console.log(`sign-in: ${await ensureSignIn(token, values.email ?? owner)}`);
  if (values.domain) console.log(`${values.domain}: ${await ensureAuthorisedDomain(PROJECT, token, values.domain)}`);
  console.log(`AI key: ${(await ensureAiKey(token)).split('/').at(-1) ? 'there' : 'missing'}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(thrown => {
    console.error(safeMessage(thrown));
    process.exitCode = 1;
  });
}
