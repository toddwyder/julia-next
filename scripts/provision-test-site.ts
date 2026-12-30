// Sets up the test site's own Firebase project (JUL-511) with this machine's Firebase CLI session,
// whose Google account owns it, so that it opens in the Firebase console for that account. It writes
// to that project and no other. A rerun finishes what a failed run left.
//
//   node scripts/provision-test-site.ts                            the project, database, rules and sign-in
//   node scripts/provision-test-site.ts --domain <host> --email <google account>
//                                                                  also let that site sign in
//
// Recipes are copied in with `pnpm -s restore <backup> --test-site`, and the agents' account is made
// with `pnpm smoke --test-site --setup`. Exit 0: done. 1: a step failed.
import { parseArgs } from 'node:util';

import { TEST_SITE_FIREBASE_CONFIG } from '../lib/site.ts';
import { accessToken, cliSession } from './firebase-session.mjs';
import { deployRules, ensureAuthorisedDomain, ensureFirestore, ensureProject, ensureWebApp } from './provision-firebase.mjs';

const { projectId, appId } = TEST_SITE_FIREBASE_CONFIG;
const PROJECT = { id: projectId, displayName: 'Julia test site' };

async function google(url: string, token: string, body?: unknown) {
  const response = await fetch(url, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-goog-user-project': projectId },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  const answer = await response.json().catch(() => ({})) as any;
  if (!response.ok) throw new Error(`${new URL(url).pathname} answered ${response.status} ${answer.error?.status ?? ''}`);
  return answer;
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
    if (tries === 60) throw new Error('sign-in was still being set up after three minutes');
    await new Promise(resolve => setTimeout(resolve, 3000));
    operation = await google(`https://firebase.googleapis.com/v1beta1/${operation.name}`, token);
  }
  if (operation.error) throw new Error(`sign-in could not be set up: ${operation.error.message}`);
  return 'on';
}

async function main() {
  const { values } = parseArgs({ options: { domain: { type: 'string' }, email: { type: 'string' } } });
  const token = await accessToken();
  const owner = cliSession().email;
  console.log(`project: ${await ensureProject(PROJECT, token)}`);
  const policy = await google(`https://cloudresourcemanager.googleapis.com/v1/projects/${projectId}:getIamPolicy`, token, {});
  const owners: string[] = policy.bindings?.find((binding: { role: string }) => binding.role === 'roles/owner')?.members ?? [];
  if (!owners.includes(`user:${owner}`)) throw new Error(`${owner} does not own ${projectId}`);
  console.log(`owner: ${owner}`);
  console.log(`database: ${await ensureFirestore(PROJECT, token)}`);
  const web = await ensureWebApp(PROJECT, token) as { appId?: string };
  if (web.appId !== appId) throw new Error(`the web app is ${web.appId}, not the one lib/site.ts names`);
  console.log(`rules: ${await deployRules(PROJECT, token)}`);
  console.log(`sign-in: ${await ensureSignIn(token, values.email ?? owner)}`);
  if (values.domain) console.log(`${values.domain}: ${await ensureAuthorisedDomain(PROJECT, token, values.domain)}`);
}

main().catch(thrown => {
  console.error((thrown as Error).message);
  process.exitCode = 1;
});
