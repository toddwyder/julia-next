// The one browser engine and address of the goals run, in a module of their own so that the config
// and a test hold the same engine (`surfaceOf` needs the one the target runs on).
import { web } from '@e2e-dev/web';

export const engine = web();
export const URL_OF_SITE = process.env.JULIA_GOALS_URL ?? 'https://julia-next-test.vercel.app';
