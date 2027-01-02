// The recipes a goal starts from are exact copies of real saved ones, picked for what they have
// (the owner's rule: an invented recipe holds only what we thought of). This repository is public, so
// they are in a file outside it, ~/.local/state/julia-goals/recipes.json:
//   {"<what the copy is there for>": {"path": "recipes/<id>", "fields": {...}, "expected": {...}}}
// "expected" is what a screen must say of the recipe, worked out by hand from its text, for a test that
// checks more than its title, time and servings.
// To put a copy in, add the recipe's entry, exactly as it is under "documents" in a file that
// `pnpm -s backup` saved, under a plain name. Only a recipe saved from a public web site: none from a
// cookbook, none of the owner's own and none typed in by hand, because the test's AI reads the screen.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import type { StoredDocument } from '../../../../scripts/backup-format.ts';
import { Refusal } from '../../../../scripts/safe-error.ts';

/** What the recipe page, cook mode and the shopping list say of a copy. */
export type Expected = {
  written: string[];
  double: string[];
  doubleMetric: string[];
  metric: string[];
  cook: { text: string; uses: string[] }[];
  staple: string;
  added: [name: string, amount: string][];
};

const FILE = join(homedir(), '.local/state/julia-goals/recipes.json');

/** The copy kept under `name`: its document as the backup holds it, and what a screen says of it. */
export function real(name: string) {
  let kept: Record<string, StoredDocument & { expected?: Expected }>;
  try {
    kept = JSON.parse(readFileSync(FILE, 'utf8'));
  } catch {
    // unreported: the next line fails the run with what is wrong
    throw new Refusal(`there is no readable ${FILE}; goals/real.ts says how a copy gets in`);
  }
  const document = kept[name];
  if (!document) throw new Refusal(`${FILE} has no copy called "${name}"; goals/real.ts says how one gets in`);
  const { fields } = document as { fields: Record<string, { stringValue?: string; integerValue?: string }> };
  return {
    document,
    expected: document.expected!,
    id: document.path.split('/').at(-1)!,
    title: fields.title.stringValue!,
    minutes: fields.totalMinutes && Number(fields.totalMinutes.integerValue),
    servings: fields.yield?.stringValue,
  };
}
