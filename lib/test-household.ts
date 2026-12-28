// The test household: one account the live smoke signs in as (scripts/smoke.ts), with its own
// list, recipes and AI count. firestore.rules keeps it out of the real household's data, and every
// event it causes is tagged as a test.
export const TEST_EMAIL = 'julia-smoke@julia-test.invalid';

export const isTestEmail = (email: unknown): boolean => email === TEST_EMAIL;

/** Where this account's household list, recipes and daily AI counts live. */
export const libraryFor = (email: unknown) => isTestEmail(email)
  ? { members: ['testHousehold', 'members'] as const, recipes: 'testRecipes', usage: 'testUsage' }
  : { members: ['household', 'members'] as const, recipes: 'recipes', usage: 'usage' };

/**
 * The address a sign-in token claims, unchecked. Only to choose which of the above to ask
 * Firestore about, which then checks the token itself, or to tag an event.
 */
export function claimedEmail(request: Request): string | undefined {
  try {
    const token = request.headers.get('authorization')?.split(' ')[1] ?? '';
    const bytes = Uint8Array.from(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')), letter => letter.charCodeAt(0));
    const { email } = JSON.parse(new TextDecoder().decode(bytes));
    return typeof email === 'string' ? email : undefined;
  } catch {
    return undefined;
  }
}
