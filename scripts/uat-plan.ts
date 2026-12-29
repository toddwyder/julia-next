// Todd's UAT rule, with no network and no disk: the click steps first, then his pass.
// `pnpm close-card` and `pnpm uat-due` both read it from here.

/** Todd Wyder in Linear. */
export const OWNER = 'a55c040c-d281-4382-8e66-c23ab7346919';
/** Only cards with this label wait for Todd. */
export const PRODUCT = 'Julia product';

export type CardComment = { body: string; createdAt: string; userId: string | null };

const STEPS = /^\s*##[ \t]+UAT steps\b/i;
const PASSED = /\bUAT passed\b/i;

/** When the newest steps were posted, and whether Todd has passed them since. */
export function uatState(comments: CardComment[]): { stepsAt: string | null; passed: boolean } {
  const stepsAt = comments.filter(one => STEPS.test(one.body)).map(one => one.createdAt).sort().at(-1) ?? null;
  // The steps may ask for the words, so a steps comment is never the pass.
  const passed = !!stepsAt && comments.some(one => one.userId === OWNER && one.createdAt > stepsAt && PASSED.test(one.body) && !STEPS.test(one.body));
  return { stepsAt, passed };
}

/** Why a card may not be marked Complete yet. */
export function uatProblems(card: { labels: string[]; comments: CardComment[] }): string[] {
  if (!card.labels.includes(PRODUCT)) return [];
  const { stepsAt, passed } = uatState(card.comments);
  if (!stepsAt) return [`Missing: a comment beginning "## UAT steps" with Todd's click steps, and after it a comment from Todd saying "UAT passed". A "${PRODUCT}" card needs both.`];
  return passed ? [] : ['Missing: a comment from Todd saying "UAT passed", posted after the "## UAT steps" comment.'];
}
