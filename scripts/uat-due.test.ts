import assert from 'node:assert/strict';
import { test } from 'node:test';

import { run, type Deps } from './uat-due.ts';
import { OWNER, type CardComment } from './uat-plan.ts';

const NOW = Date.parse('2026-12-29T12:00:00Z');
const said = (body: string, hoursAgo: number): CardComment => ({ body, createdAt: new Date(NOW - hoursAgo * 3_600_000).toISOString(), userId: OWNER });

async function due(cards: Record<string, CardComment[]>, unready: string[] = []) {
  const lines: string[] = [];
  const deps: Deps = {
    linear: async () => ({
      inState: async () => Object.keys(cards),
      card: async id => ({ id, title: `title of ${id}`, description: '', state: 'started', states: [], labels: [], comments: cards[id] }),
    }),
    problems: async id => unready.includes(id) ? ['No picture'] : [],
    now: () => NOW,
    say: line => lines.push(line),
  };
  return { code: await run(deps), text: lines.join('\n') };
}

test('a card without steps is listed and exits 1, a day-old unanswered one reminds with 3', async () => {
  const fresh = [said('## UAT steps\nTap it.', 2)];
  const stale = [said('## UAT steps\nTap it.', 30)];
  const passed = [said('## UAT steps\nTap it.', 30), said('UAT passed', 1)];

  const missing = await due({ 'JUL-1': [said('Done on the live site.', 1)], 'JUL-2': stale });
  assert.equal(missing.code, 1);
  assert.match(missing.text, /NO UAT STEPS {2}JUL-1 {2}title of JUL-1\nWAITING ON TODD {2}JUL-2/);

  const reminder = await due({ 'JUL-2': stale, 'JUL-3': fresh, 'JUL-4': passed });
  assert.equal(reminder.code, 3);
  assert.match(reminder.text, /JUL-2.*30 hours/);
  assert.doesNotMatch(reminder.text, /JUL-[34]/);

  assert.equal((await due({ 'JUL-3': fresh, 'JUL-4': passed })).code, 0);
  const refused = await due({ 'JUL-2': stale }, ['JUL-2']);
  assert.equal(refused.code, 1);
  assert.match(refused.text, /NOT READY {2}JUL-2/);
  assert.doesNotMatch(refused.text, /WAITING/);
});

test('Linear that cannot be read exits 2', async () => {
  const lines: string[] = [];
  const code = await run({ linear: async () => { throw new Error('Linear answered 401'); }, problems: async () => [], now: () => NOW, say: line => lines.push(line) });
  assert.equal(code, 2);
  assert.match(lines[0], /COULD NOT READ LINEAR {2}Linear answered 401/);
});
