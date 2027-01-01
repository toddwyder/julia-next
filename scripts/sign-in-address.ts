// Whether Julia's real address is still on the household project's list of addresses that may sign
// in. Without it, nobody who is signed out can get back in, and they could not report it either.
//
//   pnpm sign-in-address     ends 0 when it is listed, 1 when it is missing, 2 when the list could not be read
//
// It only reads the sign-in settings: no household document, and it changes nothing. `pnpm triage`
// runs it and hands a missing address to a builder, and `pnpm observe` says it too.
//
// The address asked for is the one scripts/uptime-check.ts visits, never the provisioner's own
// AUTHORISED_DOMAIN: a wrong one there would be written to the list and then found on it.
import { HOUSEHOLD } from '../lib/site.ts';
import { accessToken } from './firebase-session.mjs';
import type { Work } from './triage-plan.ts';
import { SITE } from './uptime-check.ts';

const HOST = new URL(SITE).hostname;

type Reader = { token?: () => Promise<string>; fetchImpl?: typeof fetch };

/** Throws when the list cannot be read, which is never the same as finding the address on it. */
export async function addressListed({ token = accessToken, fetchImpl = fetch }: Reader = {}): Promise<boolean> {
  const response = await fetchImpl(`https://identitytoolkit.googleapis.com/admin/v2/projects/${HOUSEHOLD}/config`, {
    headers: { authorization: `Bearer ${await token()}` },
    signal: AbortSignal.timeout(30_000),
  });
  // The answer is never repeated: sign-in settings hold keys.
  if (!response.ok) throw new Error(`the sign-in settings could not be read: HTTP ${response.status}`);
  const { authorizedDomains } = await response.json() as { authorizedDomains?: unknown };
  if (!Array.isArray(authorizedDomains)) throw new Error('the sign-in settings came without a list of addresses');
  return authorizedDomains.includes(HOST);
}

export const describeAddress = (listed: boolean) => listed
  ? `Sign-in: ${HOST} is on the list of allowed addresses`
  : `Sign-in: ${HOST} is MISSING from the list of allowed addresses, so nobody can sign in there`;

/** What `pnpm triage` hands out: nothing while the address is listed. It is how things are at `now`. */
export async function addressWork(now: string, reader?: Reader): Promise<Work[]> {
  if (await addressListed(reader)) return [];
  return [{
    key: 'check:sign-in-address',
    source: 'check',
    title: `Nobody can sign in: ${HOST} is not an allowed sign-in address`,
    detail: `Add it in the Firebase console of ${HOUSEHOLD}, under Authentication, Settings, Authorised domains`,
    look: 'pnpm sign-in-address',
    mark: 'Triage: check:sign-in-address',
    from: now,
  }];
}

if (import.meta.main) {
  try {
    const listed = await addressListed();
    console.log(describeAddress(listed));
    process.exitCode = listed ? 0 : 1;
  } catch (error) {
    console.error(`Could not read: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 2;
  }
}
