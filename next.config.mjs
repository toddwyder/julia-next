import { dirname, join } from 'node:path';
import { buildJob, isTestSite, refuseWrongSettings } from './lib/site.ts';

// Read at build and by `next start`, so the test site is neither built nor served on wrong settings.
refuseWrongSettings(process.env);

// Which project the build carries (lib/firebase-project.ts). A refused build is told to `pnpm observe`.
let job = null;
try {
  job = buildJob(process.env);
} catch (error) {
  if (process.env.VERCEL !== '1') await (await import('./scripts/doorway.ts')).reportGuard('not-allowed');
  throw error;
}

// A verify-julia launch gives the run a tsconfig of its own, which extends the tracked one. Next leaves
// a config that extends another one alone, so `next dev` writes neither config file.
const verifyDistDir = process.env.JULIA_VERIFY_DIST_DIR;

/** @type {import('next').NextConfig} */
const nextConfig = {
  distDir: verifyDistDir ?? '.next',
  ...(verifyDistDir ? { typescript: { tsconfigPath: join(dirname(verifyDistDir), 'tsconfig.json') } } : {}),
  // Development only. With it on, a page reloaded with no signal waits for the development server's
  // socket and never starts, so the shopping list's offline tests could not run.
  experimental: { reactDebugChannel: false },
  // Written into a test site's build, for instrumentation.js to check again when it starts.
  env: { JULIA_BUILD_JOB: job ?? '', ...(isTestSite(process.env) ? { JULIA_BUILT_AS: 'test' } : {}) },
  cacheComponents: true,
  partialPrefetching: true,
};

export default nextConfig;
