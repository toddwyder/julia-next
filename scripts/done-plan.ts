// The card's done list and the Chief of Staff's release yes, read with no network and no disk.
//
// The Chief of Staff writes the list on the card, a few plain sentences:
//   ## Done list
//   Written by the Chief of Staff, 1 January.
//   1. When one of us changes the shopping list, everyone else with it open sees it within 5 seconds.
// A card with no code says so in a comment: "Recipes only; Julia unchanged." where it put recipes
// into the household, "Report only; Julia unchanged." where it ends in a report.
//
// Linear accounts are shared, so these lines say who wrote and cannot prove it.
// The brief check, `pnpm may-auto-merge`, `pnpm ready-for-todd` and `pnpm close-card` read them here.
import { commented, headed, type Comment } from './proof-plan.ts';

export type Sentence = { number: number; text: string };

/** Without what Markdown and Linear add: backslashes, a bullet or quote mark, emphasis and backticks. */
const plain = (line: string) => line.replace(/\\([^A-Za-z0-9\s])/g, '$1').trim().replace(/^(?:[-*+>]\s+)+/, '').replace(/\*+|__|`|^_+|_+$/g, '').trim();

const linesOf = (body: string) => body.split(/\r?\n/).map(plain).filter(Boolean);

/**
 * Why the Chief of Staff has not said yes to releasing the commit `head`, by the newest "## Release yes"
 * comment of the pull request. With the done list's sentences, each also needs its own numbered line.
 * `scripts/may-auto-merge.ts` says the form.
 */
export function releaseProblems(comments: Comment[], head: string, sentences: Sentence[] = []): string[] {
  const yes = commented(comments, 'release yes').at(-1);
  if (!yes) return ['It reaches the household and no "## Release yes" comment says the Chief of Staff agreed.'];
  const lines = yes.section.map(plain).filter(Boolean);
  const named = lines.map(line => /^Commit:\s*([0-9a-f]{40})$/i.exec(line)?.[1].toLowerCase()).find(Boolean);
  const seen = new Set(lines.map(line => /^(\d+)[.)]\s+\S/.exec(line)?.[1]).filter(Boolean).map(Number));
  return [
    ...(lines.some(line => /^Written by\b.*\bChief of Staff\b/i.test(line)) ? [] : ['The release yes has no line "Written by the Chief of Staff".']),
    ...(named === head ? [] : [named ? `The release yes names ${named.slice(0, 8)}; the head is now ${head.slice(0, 8)}.` : 'The release yes has no line "Commit: <full sha of the head>".']),
    ...sentences.filter(({ number }) => !seen.has(number))
      .map(({ number, text }) => `The release yes has no line "${number}. <where it was seen on the change’s own build>" for "${text}".`),
  ];
}

/** The newest "## Done list" of these texts, which the caller gives oldest first. */
export function doneList(bodies: string[]): { sentences: Sentence[]; problems: string[] } {
  const section = bodies.map(body => headed(linesOf(body), 2).get('done list')).filter(Boolean).at(-1);
  if (!section) return { sentences: [], problems: ['There is no "## Done list" written by the Chief of Staff.'] };
  const sentences = section.flatMap(line => {
    const found = /^(\d+)[.)]\s+(.+)$/.exec(line);
    return found ? [{ number: Number(found[1]), text: found[2] }] : [];
  });
  const problems: string[] = [];
  if (!section.some(line => /^Written by\b.*\bChief of Staff\b/i.test(line))) problems.push('The done list has no line "Written by the Chief of Staff, <when>".');
  if (!sentences.length) problems.push('The done list has no numbered sentence.');
  if (new Set(sentences.map(one => one.number)).size < sentences.length) problems.push('Two sentences of the done list have the same number, so a check cannot say which it saw.');
  return { sentences, problems };
}

/** What a card with no code says it holds. Of both, recipes, which also need a done list. */
export function onlyOf(bodies: string[]): 'recipes' | 'report' | undefined {
  const lines = bodies.flatMap(linesOf);
  return (['recipes', 'report'] as const).find(kind => lines.some(line => new RegExp(`^${kind} only; Julia unchanged\\.?$`, 'i').test(line)));
}
