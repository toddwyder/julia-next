import { isTestSite, refuseWrongSettings } from './lib/site.ts';

// Read at build and by `next start`, so the test site is neither built nor served on wrong settings.
refuseWrongSettings(process.env);

/** @type {import('next').NextConfig} */
const nextConfig = {
  distDir: process.env.JULIA_VERIFY_DIST_DIR ?? '.next',
  // Development only. With it on, a page reloaded with no signal waits for the development server's
  // socket and never starts, so the shopping list's offline tests could not run.
  experimental: { reactDebugChannel: false },
  // Written into a test site's build, for instrumentation.js to check again when it starts.
  env: isTestSite(process.env) ? { JULIA_BUILT_AS: 'test' } : {},
  cacheComponents: true,
  partialPrefetching: true,
};

export default nextConfig;
