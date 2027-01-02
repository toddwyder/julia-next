// Makes a made-up member of the household on the test site's project (JUL-547), for a run that has
// to see the site as a member does. It writes to that project and no other: a verified password
// account, and its address added to household/members, where whoever is there stays. The password is
// kept on this server and never printed. A rerun puts back what `restore --test-site` takes off.
//
//   node scripts/test-site-member.ts [one|two]
//
// It needs this machine's Firebase CLI session. Exit 0: done. 1: it failed.
import { AUTH_ORIGIN, EMULATED, FIRESTORE_ORIGIN } from '../lib/firebase-project.ts';
import { TEST_SITE_FIREBASE_CONFIG } from '../lib/site.ts';
import { accessToken } from './firebase-session.mjs';
import { googleRefusal, Refusal, safeMessage } from './safe-error.ts';
import { testSession, testSite, testSiteMember } from './test-session.ts';

const { projectId } = TEST_SITE_FIREBASE_CONFIG;

try {
  const name = process.argv[2] ?? 'one';
  if (name !== 'one' && name !== 'two') throw new Refusal('usage: node scripts/test-site-member.ts [one|two]');
  if (EMULATED) throw new Refusal('this is for the test site, not the emulators');
  await testSite.start(5);
  const email = testSiteMember(name);
  const { call, password, signIn } = testSession(TEST_SITE_FIREBASE_CONFIG, email);
  const token = await accessToken();
  const admin = async (url: string, method = 'GET', body?: unknown) => {
    const { status, answer } = await call(url, { method, token, body });
    if (status !== 200) throw googleRefusal(url, status, answer);
    return answer;
  };

  const secret = await password(true);
  const accounts = `${AUTH_ORIGIN}/v1/projects/${projectId}/accounts`;
  const found = (await admin(`${accounts}:lookup`, 'POST', { email: [email] })).users?.[0];
  if (found && found.email !== email) throw new Refusal('the lookup answered with another account; nothing was changed');
  const account = { email, password: secret, emailVerified: true };
  await admin(found ? `${accounts}:update` : accounts, 'POST', found ? { ...account, localId: found.localId } : account);

  const members = `${FIRESTORE_ORIGIN}/v1/projects/${projectId}/databases/(default)/documents/household/members`;
  const listed = (await admin(members)).fields.emails.arrayValue.values as { stringValue: string }[];
  if (!listed.some(value => value.stringValue === email)) {
    await admin(`${members}?updateMask.fieldPaths=emails`, 'PATCH', { fields: { emails: { arrayValue: { values: [...listed, { stringValue: email }] } } } });
  }
  await signIn(secret);
  console.log(`member ${name} of ${projectId}: account ${found ? 'reset' : 'created'}, on the household list, signs in`);
} catch (error) {
  console.error(safeMessage(error));
  process.exitCode = 1;
}
