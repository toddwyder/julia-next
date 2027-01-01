// What a source stated about a recipe and the saved fields lack, so that an import cannot
// quietly lose a fact again (JUL-538).

export type Facts = { yield?: string | null; totalMinutes?: number | null; source?: string | null };

const FACTS = [['totalMinutes', 'time'], ['yield', 'servings'], ['source', 'link']] as const;

/** The names of the stated facts that are not saved. */
export function droppedFacts(stated: Facts, saved: Facts): string[] {
  return FACTS.filter(([field]) => stated[field] && !saved[field]).map(([, name]) => name);
}
