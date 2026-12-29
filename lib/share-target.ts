// What the phone's Share menu sends Julia once she is on the home screen. The manifest asks for a
// plain GET of the Import screen, so a share is only an address: it holds no sign-in and no page.

import { importEvent } from './import-events.ts';
import type { RecipeEvent } from './recipe-events.ts';

// Names no other link to Import would carry. `app/manifest.webmanifest` uses the same ones.
export const SHARE_PARAMS = { title: 'shared-title', text: 'shared-text', url: 'shared-url' };

/** The web link in what was shared, which may be none, or `null` when this address is not a share. */
export function sharedFrom(search: string): { link: string } | { link: null } | null {
  const sent = new URLSearchParams(search);
  const { title, text, url } = SHARE_PARAMS;
  if (![title, text, url].some(name => sent.has(name))) return null;
  // Chrome sends a page's link as the text, and other apps put words around it.
  for (const name of [url, text, title]) {
    const field = (sent.get(name) ?? '').trim();
    for (const [written] of field.matchAll(/https?:\/\/[^\s<>"]+/gi)) {
      // A link with words around it may have their punctuation stuck to it. A link alone is as written.
      try {
        return { link: new URL(written === field ? written : written.replace(/[.,;:!?'\]]+$/, '')).href };
      } catch {}
    }
  }
  return { link: null };
}

/**
 * How a share ended, to report. `ended` is `review`, `already-kept`, `no-link` or the status Julia
 * showed. A failure is Julia's own fault by the same rule as for a pasted link.
 */
export function shareEvent(ended: string): RecipeEvent {
  if (ended === 'review' || ended === 'already-kept') return { action: 'share', outcome: 'ok', code: ended };
  return { ...importEvent(ended), action: 'share' };
}
