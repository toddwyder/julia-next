// `pnpm publish:rules` shows how this checkout's firestore.rules differ from the rules the household
// project is serving, and changes nothing. With --publish it releases this checkout's file.
//
// It touches the rules and nothing else. To change the rules use this, not `pnpm provision:firebase`,
// which also writes household/members again from a list in the script and replaces the proof key.
// It needs this machine's Firebase CLI session (scripts/firebase-session.mjs).
// Exit 0: done. 1: it failed.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { accessToken } from './firebase-session.mjs';
import { deployRules, HOUSEHOLD } from './provision-firebase.mjs';

const RULES_API = 'https://firebaserules.googleapis.com/v1';

/** The lines only one side has, each with its line number there: `-` is served now, `+` is in the file. */
export function changedLines(served: string, local: string): string[] {
  const a = served.split('\n');
  const b = local.split('\n');
  // Longest common subsequence, from the end.
  const common = Array.from({ length: a.length + 1 }, () => Array.from({ length: b.length + 1 }, () => 0));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      common[i][j] = a[i] === b[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
    }
  }
  const changed: string[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { i += 1; j += 1; }
    else if (i < a.length && (j === b.length || common[i + 1][j] >= common[i][j + 1])) { changed.push(`-${i + 1}: ${a[i]}`); i += 1; }
    else { changed.push(`+${j + 1}: ${b[j]}`); j += 1; }
  }
  return changed;
}

/** The text of the ruleset the project is serving. */
export async function servedRules(token: string): Promise<string> {
  const read = async (path: string) => {
    const response = await fetch(`${RULES_API}/${path}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`${path} answered ${response.status}`);
    return response.json() as Promise<any>;
  };
  const { rulesetName } = await read(`projects/${HOUSEHOLD.id}/releases/cloud.firestore`);
  return (await read(rulesetName)).source.files[0].content;
}

export async function run(args: string[], { token, say = console.log as (line: string) => void, rules }: { token: string; say?: (line: string) => void; rules: string }) {
  if (args.join() !== '' && args.join() !== '--publish') throw new Error('usage: pnpm publish:rules [--publish]');
  const changed = changedLines(await servedRules(token), rules);
  say(changed.length ? `firestore.rules differs from what ${HOUSEHOLD.id} serves:\n${changed.join('\n')}` : `${HOUSEHOLD.id} already serves this firestore.rules.`);
  if (args[0] !== '--publish') return say('Nothing was changed. --publish releases this file.');
  await deployRules(HOUSEHOLD, token, rules);
  if ((await servedRules(token)) !== rules) throw new Error('the project is not serving this file after the release');
  say(`Released: ${HOUSEHOLD.id} now serves this firestore.rules.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2).filter(arg => arg !== '--');
    await run(args, { token: await accessToken('publish-rules'), rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8') });
  } catch (error) {
    console.error(`publish-rules failed: ${(error as Error).message}`);
    process.exitCode = 1;
  }
}
