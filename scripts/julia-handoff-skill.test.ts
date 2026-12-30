import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const skill = readFileSync(new URL('../.agents/skills/julia-handoff/SKILL.md', import.meta.url), 'utf8');
const rules = readFileSync(new URL('../.agents/skills/julia-handoff/supervisor-rules.md', import.meta.url), 'utf8');

test('the handoff skill names every step that leaves one supervisor', () => {
  assert.match(skill, /scheduled-task:d222620d-f736-4711-b4b6-8f0c4cf70218/, 'the timer is moved while it is still enabled');
  assert.match(skill, /scheduled-task:ef9b8f46-1126-4a57-bfaa-9f4b16b2a27c/, 'daily check schedule is rebound');
  assert.match(skill, /archive/i, 'old thread is archived');
  assert.match(skill, /unpin/i, 'old thread is unpinned');
  assert.match(skill, /no status filter/i, 'strays are found with no status filter');
  assert.match(skill, /from this thread, never from an old one/i, 'children start from the new thread');
  assert.match(skill, /one-supervisor check/i, 'the new thread runs the check first');
});

test('the daily check’s schedule says who the supervisor is, and the pull request watches move with it', () => {
  assert.match(skill, /daily check's schedule shows which: the thread that `scheduled-task:ef9b8f46/);
  assert.match(skill, /look at the daily check's schedule alone/);
  assert.match(skill, /Rebind the daily check's schedule to the new thread/);
  assert.match(skill, /unwatch_pull_request/, 'the old thread stops its watches');
  assert.match(skill, /`watch_pull_request` on every open pull request/, 'the new thread takes them over');
  assert.match(skill, /supervisor-rules\.md/, 'the new thread reads the rules');
});

test('the daily check’s schedule moves with every handoff, for the Chief of Staff to find the supervisor', () => {
  assert.match(skill, /at every handoff: the Chief of Staff's schedule finds the supervisor/);
});

test('the rules say what each event means', () => {
  const events = rules.split('## When an event arrives')[1]?.split('\n## ')[0] ?? '';
  for (const line of [
    /After any wake, read the whole state/,
    /Chief of Staff or Todd: handle it first/,
    /builder finished, or checks are green.*independent review.*at once.*Reviewed commit: <full sha>/,
    /clean review, green checks and GitHub says CLEAN.*may-auto-merge <pull request> --enable/,
    /A merge:.*clean-server --apply --after-merge.*observe.*live proof/,
    /failed check or a conflict.*fixed, or update the branch/,
  ]) assert.match(events, line);
});
