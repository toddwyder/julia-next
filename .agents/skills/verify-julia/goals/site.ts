// The one browser engine, address and account of the goals run, in a module of their own so that the config
// and a test hold the same engine (`surfaceOf` needs the one the target runs on).
import { web } from '@e2e-dev/web';

import { EMULATED, FIRESTORE_ORIGIN, resolveConfig } from '../../../../lib/firebase-project.ts';
import { TEST_SITE_FIREBASE_CONFIG } from '../../../../lib/site.ts';
import { TEST_EMAIL } from '../../../../lib/test-household.ts';
import { LIVE } from '../../../../scripts/card-run-plan.ts';

// A PC's window. The server has no Google Chrome, so this is its Chromium.
export const engine = web({ viewport: { width: 1440, height: 900 } });
/** The test account of `pnpm smoke`, whose library is its own and small. */
export const MEMBER = TEST_EMAIL;
export const CONFIG = resolveConfig({ emulated: EMULATED, fallback: TEST_SITE_FIREBASE_CONFIG });
export const DOCUMENTS = `${FIRESTORE_ORIGIN}/v1/projects/${CONFIG.projectId}/databases/(default)/documents`;
export const URL_OF_SITE = process.env.JULIA_GOALS_URL ?? 'https://julia-next-test.vercel.app';
// Thrown while the config loads, so before anything is opened or signed in to.
if (new URL(URL_OF_SITE).origin === LIVE) throw new Error('the goals never run on the live site');
