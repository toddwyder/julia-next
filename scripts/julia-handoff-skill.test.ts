import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const rules = readFileSync(new URL('../.agents/skills/julia-handoff/supervisor-rules.md', import.meta.url), 'utf8');

test('the rules say what each event means', () => {
  const events = rules.split('## When an event arrives')[1]?.split('\n## ')[0] ?? '';
  for (const line of [
    /After any wake, read the whole state/,
    /Chief of Staff or Todd: handle it first/,
    /builder finished, or checks are green.*independent review.*at once.*Reviewed commit: <full sha>/,
    /clean review, green checks and GitHub says CLEAN.*may-auto-merge <pull request> --enable/,
    /A merge:.*clean-server --apply --after-merge.*observe/,
    /failed check or a conflict.*fixed, or update the branch/,
  ]) assert.match(events, line);
});
