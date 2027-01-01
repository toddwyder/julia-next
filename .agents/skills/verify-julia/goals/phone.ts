// What the phone goals share: the made-up member, signing in by finger, a picture
// per step, and reading what the emulator stored. Needs the emulators' names in the
// environment, JULIA_MEMBER_PASSWORD, and a `memberPassword` secret in the config.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

import { expect, secrets } from 'e2e';

import { firestoreDocuments, firestoreOrigin, setMembers } from '../tests/household/household.ts';

const MEMBER = 'phone-member@household.test';
const OWNER = { Authorization: 'Bearer owner' };
const OUT = process.env.OUT ?? '.';
const APP = 'http://localhost:3000';

const need = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

async function ok(response: Response) {
  if (!response.ok) throw new Error(`${response.url} answered ${response.status}: ${await response.text()}`);
  return response;
}

/** An empty household whose one member has a verified password account. */
export async function madeUpHousehold() {
  const project = need('NEXT_PUBLIC_EMULATOR_PROJECT_ID');
  await ok(await fetch(`${firestoreOrigin()}/emulator/v1/projects/${project}/databases/(default)/documents`, { method: 'DELETE' }));
  await setMembers(MEMBER);
  const made = await fetch(`http://${need('FIREBASE_AUTH_EMULATOR_HOST')}/identitytoolkit.googleapis.com/v1/projects/${project}/accounts`, {
    method: 'POST',
    headers: { ...OWNER, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: MEMBER, password: need('JULIA_MEMBER_PASSWORD'), emailVerified: true }),
  });
  if (!made.ok && !/EMAIL_EXISTS|DUPLICATE/.test(await made.text())) throw new Error(`No account: ${made.status}`);
}

/** The stored documents of one collection, as plain values. */
export async function stored(collection: string): Promise<Record<string, unknown>[]> {
  const answer = await (await ok(await fetch(`${firestoreDocuments()}/${collection}?pageSize=100`, { headers: OWNER }))).json();
  return (answer.documents ?? []).map((document: { fields: Record<string, Record<string, unknown>> }) =>
    Object.fromEntries(Object.entries(document.fields).map(([key, value]) =>
      [key, 'integerValue' in value ? Number(value.integerValue) : Object.values(value)[0]])));
}

export const record = (name: string, value: unknown) => writeFileSync(`${OUT}/${name}.json`, JSON.stringify(value, null, 1));

/** A picture of the phone and its accessibility tree, once the screen has had time to draw. */
export async function look(screen: any, name: string) {
  await new Promise(resolve => setTimeout(resolve, 1500));
  writeFileSync(`${OUT}/${name}.png`, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 20_000_000 }));
  writeFileSync(`${OUT}/${name}.tree.txt`, await screen.tree());
}

/**
 * Types into a box. Chrome on the emulator can redraw over the page while the engine reads
 * the words back, so a failed read-back is tried once more, and said in the log.
 */
export async function type(box: any, words: string) {
  try {
    await box.fill(words);
  } catch (error) {
    console.log(`typing was tried a second time: ${String(error).slice(0, 200)}`);
    await new Promise(resolve => setTimeout(resolve, 2000));
    await box.fill(words);
  }
}

/**
 * Scrolls to a control the way a thumb does, until it is clear of Julia's bar along the
 * bottom of the screen: a tap on a control still under the bar lands on the bar.
 */
export async function press({ device, screen }: any, control: any) {
  await device.dismissKeyboard();
  await screen.scrollUntilVisible(control);
  for (let turn = 0; turn < 5; turn++) {
    const place = await control.boundingBox();
    if (place.y + place.height < 1350) break;
    await screen.swipe({ from: { x: 360, y: 1100 }, to: { x: 360, y: 700 }, duration: 600 });
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  await control.tap();
}

/** Runs the steps; on a failure keeps what was on the screen at that moment. */
export async function watched(screen: any, name: string, steps: () => Promise<void>) {
  try {
    await steps();
  } catch (error) {
    await look(screen, `${name}-FAILED`).catch(() => {});
    throw error;
  }
}

/** Opens a page of Julia and signs the made-up member in if the phone is not yet signed in. */
export async function openSignedIn({ device, screen }: any, path: string, ready: any) {
  await device.openLink(`${APP}${path}`, { app: 'com.android.chrome' });
  const enter = screen.getByRole('button', 'Sign in as a test user');
  await expect.poll(async () => (await enter.count()) + (await ready.count()), { timeout: 120_000 }).toBeGreaterThan(0);
  if (await enter.count()) {
    await look(screen, 'sign-in');
    const boxes = screen.getByRole('document').getByRole('textbox');
    await boxes.first().fill(MEMBER);
    await device.dismissKeyboard();
    await boxes.nth(1).fill(secrets.get('memberPassword'));
    await device.dismissKeyboard();
    await screen.scrollUntilVisible(enter);
    await enter.tap();
    await new Promise(resolve => setTimeout(resolve, 3000));
    // Chrome may offer to keep the password, over the page.
    for (const name of ['Never', 'No thanks', 'Not now']) {
      const offer = screen.getByRole('button', name);
      if (await offer.count()) await offer.first().tap();
    }
  }
  await expect(ready).toBeVisible({ timeout: 90_000 });
}
