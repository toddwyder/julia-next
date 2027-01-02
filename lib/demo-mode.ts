// Whether this server shows made-up recipes and asks nobody to sign in. A preview does, except the
// test site's branch (JUL-511), which is a preview to Vercel and has a sign-in and data of its own.
import { recipePreviewEnabled } from './recipe-preview-mode.js';
import { isTestSite } from './site.ts';

export const demoMode = (env: Record<string, string | undefined>) => !isTestSite(env) && recipePreviewEnabled(env);
