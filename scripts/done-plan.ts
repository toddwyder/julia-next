// What done means for a card, with no network and no disk: each sentence of its done list was seen to
// be true on the live site, by somebody who did not build it and who tried to prove it wrong.
//
// Two comments on the card. The Chief of Staff writes the first, a few plain sentences:
//   ## Done list
//   Written by the Chief of Staff, 1 January.
//   1. When one of us changes the shopping list, everyone else with it open sees it within 5 seconds.
// Whoever checks writes the second, one line for each real case tried, and again after a fix:
//   ## Check plan
//   Checked by <name>, who did not build it.
//   1 | held or broke | what was tried | what was seen | picture or saved pnpm observe | live commit
// A done list of a change nobody in the household can see also says, unnumbered:
//   The household cannot notice this change.
// The case lines may be a Markdown table. Every "|" line of a check plan comment is read as one.
// A card that only put recipes into the household also says there "Recipes only; Julia unchanged."
//
// Linear accounts are shared, so these lines say who wrote and who checked and cannot prove it.
// The brief check, `pnpm ready-for-todd` and `pnpm close-card` read them here.
import { headed, type Comment } from './proof-plan.ts';

export type Sentence = { number: number; text: string };
export type Case = { sentence: number; held: boolean; tried: string; seen: string; evidence: string; commit: string };

/** Without what Markdown and Linear add: backslashes, a bullet or quote mark, emphasis and backticks. */
const plain = (line: string) => line.replace(/\\([^A-Za-z0-9\s])/g, '$1').trim().replace(/^(?:[-*+>]\s+)+/, '').replace(/\*+|__|`|^_+|_+$/g, '').trim();

const linesOf = (body: string) => body.split(/\r?\n/).map(plain).filter(Boolean);

/** The newest "## Done list" of these texts, which the caller gives oldest first. */
export function doneList(bodies: string[]): { sentences: Sentence[]; unnoticed: boolean; problems: string[] } {
  const section = bodies.map(body => headed(linesOf(body), 2).get('done list')).filter(Boolean).at(-1);
  if (!section) return { sentences: [], unnoticed: false, problems: ['There is no "## Done list" written by the Chief of Staff.'] };
  const sentences = section.flatMap(line => {
    const found = /^(\d+)[.)]\s+(.+)$/.exec(line);
    return found ? [{ number: Number(found[1]), text: found[2] }] : [];
  });
  const problems: string[] = [];
  if (!section.some(line => /^Written by\b.*\bChief of Staff\b/i.test(line))) problems.push('The done list has no line "Written by the Chief of Staff, <when>".');
  if (!sentences.length) problems.push('The done list has no numbered sentence.');
  if (new Set(sentences.map(one => one.number)).size < sentences.length) problems.push('Two sentences of the done list have the same number, so a check cannot say which it saw.');
  return { sentences, unnoticed: section.some(line => /^The household cannot notice this change\.?$/i.test(line)), problems };
}

/** Every case of every "## Check plan" comment, oldest first. */
export function checkPlan(comments: Comment[]): { cases: Case[]; recipesOnly: boolean; problems: string[] } {
  const cases: Case[] = [];
  const problems: string[] = [];
  let recipesOnly = false;
  const divider = (line = '') => /^[|\s:-]*-[|\s:-]*$/.test(line);
  for (const comment of [...comments].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    const lines = linesOf(comment.body);
    if (!lines.some(line => /^#+\s*check plan\b/i.test(line))) continue;
    if (!lines.some(line => /^Checked by:?\s+(?!<|who\b|not\b)\S.*\b(?:did not build|didn[’']t build|not the builder)\b/i.test(line))) {
      problems.push('A "## Check plan" comment has no line "Checked by <name>, who did not build it."');
    }
    recipesOnly ||= lines.some(line => /^Recipes only; Julia unchanged\.?$/i.test(line));
    for (const [at, line] of lines.entries()) {
      if (!line.includes('|') || divider(line)) continue;
      const parts = line.replace(/^\||\|$/g, '').split('|').map(part => part.trim());
      const [number, result, tried, seen, evidence, commit] = parts;
      // A table's heading row. A row that begins with a number is a case wherever it stands.
      if (divider(lines[at + 1]) && !/^\d+$/.test(number)) continue;
      // A line that is not read could be the one that says a sentence broke.
      if (parts.length !== 6 || parts.some(part => !part) || !/^\d+$/.test(number) || !/^(held|broke)$/i.test(result) || !/^[0-9a-f]{7,40}$/i.test(commit)) {
        problems.push(`Not a case line (number | held or broke | tried | seen | picture or observe file | commit): ${line}`);
      } else cases.push({ sentence: Number(number), held: result.toLowerCase() === 'held', tried, seen, evidence, commit });
    }
  }
  return { cases, recipesOnly, problems };
}

/** The newest result of each case: what was tried for a sentence. */
export const latestCases = (cases: Case[]) => [...new Map(cases.map(one => [`${one.sentence} ${one.tried.toLowerCase().replace(/\s+/g, ' ')}`, one])).values()];

export function caseProblems(sentences: Sentence[], cases: Case[]): string[] {
  // With no list there is nothing to hold a case against, and the list's own problem says so.
  if (!sentences.length) return [];
  if (!cases.length) {
    return ['No case of any sentence is checked. Add a comment with one line for each real case tried:\n## Check plan\nChecked by <name>, who did not build it.\n1 | held | what was tried | what was seen | /path/to/picture.png | 1a2b3c4d'];
  }
  const latest = latestCases(cases);
  return [
    ...sentences.filter(({ number }) => !latest.some(one => one.sentence === number))
      .map(({ number, text }) => `Nobody has checked sentence ${number}, "${text}".`),
    ...latest.filter(one => !one.held)
      .map(one => `Sentence ${one.sentence} broke in "${one.tried}" (${one.seen}), and no later check of that case held.`),
    ...latest.filter(one => !sentences.some(({ number }) => number === one.sentence))
      .map(one => `The check plan names sentence ${one.sentence}, which the done list does not have.`),
  ];
}
