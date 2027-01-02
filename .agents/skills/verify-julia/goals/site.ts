// The one browser engine, address and account of the goals run, in a module of their own so that the config
// and a test hold the same engine (`surfaceOf` needs the one the target runs on).
import { web } from '@e2e-dev/web';

import { LIVE } from '../../../../scripts/card-run-plan.ts';
import { testSiteMember } from '../../../../scripts/test-session.ts';

// A PC's window. The server has no Google Chrome, so this is its Chromium.
export const engine = web({ viewport: { width: 1440, height: 900 } });
export const MEMBER = testSiteMember('one');
export const URL_OF_SITE = process.env.JULIA_GOALS_URL ?? 'https://julia-next-test.vercel.app';
// Thrown while the config loads, so before anything is opened or signed in to.
if (new URL(URL_OF_SITE).origin === LIVE) throw new Error('the goals never run on the live site');
