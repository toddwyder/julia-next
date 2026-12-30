// The cards of 29 December as saved cases: their own done lists and pictures' addresses, cut short.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

import { LIVE, type Card, type Deps } from './close-card.ts';
import { AXIOM_DATASET } from './observe-plan.ts';
import { doneList } from './proof-plan.ts';
import { run } from './ready-for-todd.ts';
import { OWNER, PRODUCT } from './uat-plan.ts';

let folder: string;
before(async () => { folder = await mkdtemp(join(tmpdir(), 'ready-for-todd-test-')); });
after(() => rm(folder, { recursive: true, force: true }));

const COOKIES = `${LIVE}/recipes/0ae0630d-f27d-4e42-80e6-c73ef02aa943`;
/** JUL-512's done list; line 4 is a check in the repository, which no picture of the site can show. */
const JUL_512 = [
  'In cook mode, a counted ingredient reads with the right count wording.',
  'The same holds for other counted ingredients.',
  'No other step text changes.',
  'A check in the repo covers a spread of counted ingredients.',
];

async function card({ lines = JUL_512.slice(0, 3), pictures = lines.map((_, at) => [`${at + 1}.png`, COOKIES]), named, answers, real = 'Yes', steps = true }: {
  lines?: string[]; pictures?: string[][]; named?: string[]; answers?: string[]; real?: string; steps?: boolean;
} = {}) {
  const files = await Promise.all(pictures.map(async ([name]) => {
    await writeFile(join(folder, name), Buffer.from('89504e470d0a1a0a', 'hex'));
    return join(folder, name);
  }));
  await writeFile(join(folder, 'observe.txt'), `Axiom ${AXIOM_DATASET}: events in the last 1h\nnone\n`);
  const evidence = [...files.map((file, at) => `- ${file} ${pictures[at][1]} c3d1aebd`), `- ${join(folder, 'observe.txt')}`];
  const done = (named ?? files.map(file => file)).map((line, at) => `- ${at + 1}: ${line}`);
  const said = answers ?? files.map(file => `Yes, ${file.split('/').at(-1)} shows it.`);
  const comments = [{
    createdAt: '2026-12-30T06:00:00Z',
    body: `## Proof review\n### Line by line\n${said.map((answer, at) => `- ${at + 1}: ${answer}`).join('\n')}\n### Are these real recipes?\n${real}\n### Fixes within the approved sentence\nNone\n### Suggestions for Todd\nNone`,
  }];
  const body = `## Proof\n### Real action\nCooked.\n### Evidence\n${evidence.join('\n')}\n### Done list\n${done.join('\n')}\n### Why this proves it is done\nShown.\n### Not proven\nSafari.\n`;
  const found: Card = {
    id: 'id', title: 'card', state: 'started', labels: [PRODUCT], description: '',
    comments: [
      { body: `## Done list (frozen)\n\n${lines.map((line, at) => `${at + 1}. ${line}`).join('\n')}`, createdAt: '2026-12-29T00:00:00Z', userId: OWNER },
      ...steps ? [{ body: '## UAT steps\n1. Cook it.', createdAt: '2026-12-30T06:07:00Z', userId: OWNER }] : [],
    ],
    states: [{ id: 'uat', type: 'started', name: 'UAT' }],
  };
  const output: string[] = [];
  const moves: string[] = [];
  const posted: string[] = [];
  const deps: Deps = {
    pulls: async () => [{ number: 861, title: 'cook mode (JUL-512)', url: 'u', headRefName: 'x', mergedAt: '2026-12-30T05:46:54Z', mergeCommit: { oid: 'c3d1aebd' }, body, comments }],
    pushes: async () => ({ pushes: [], commits: [] }),
    deployed: async () => true,
    cardRun: async () => null,
    linear: async () => ({ card: async () => found, completedSince: async () => [], inState: async () => [], comment: async (_, text) => { posted.push(text); }, move: async (_, state) => { moves.push(state); } }),
    say: line => output.push(line),
  };
  const ready = async (...args: string[]) => ({ code: await run(['JUL-512', ...args], deps), text: output.join('\n'), moves, posted });
  return { ready, files };
}

test('JUL-512 with a picture for each line a picture can show is ready, and its repository check line is not', async () => {
  assert.equal((await (await card()).ready()).code, 0);
  const whole = await (await card({ lines: JUL_512, pictures: [1, 2, 3].map(at => [`${at}.png`, COOKIES]) })).ready();
  assert.equal(whole.code, 1);
  assert.equal(whole.text.match(/^ {2}.*/gm)!.length, 1);
  assert.match(whole.text, /Not in the Proof’s "### Done list": line 4/);
});

test('JUL-510’s 10:12 PM run on the practice recipes is refused', async () => {
  const refused = await (await card({
    lines: ['A cook who leaves the page straight after Add finds every ticked item on the shopping list.'],
    pictures: [['01-phoneA-checklist.png', `${LIVE}/recipes/smoke-seed-soup`]],
  })).ready();
  assert.equal(refused.code, 1);
  assert.match(refused.text, /A practice recipe is not evidence: .*smoke-seed-soup/);
});

test('each done line needs a picture the reviewer opened and said yes to, on real recipes', async () => {
  const lines = ['Julia says so plainly and saves nothing.'];
  const refused: [Parameters<typeof card>[0], RegExp][] = [
    [{ named: ['shown above'] }, /No picture or recording/],
    [{ named: [] }, /Not in the Proof’s "### Done list"/],
    // JUL-491: the reviewer finds the blocked page is not in the picture.
    [{ answers: ['No, the blocked Serious Eats page is not shown.'] }, /has not said "Yes"/],
    [{ answers: ['Yes, it is there.'] }, /does not name 1\.png/],
    [{ real: 'No, they are practice recipes.' }, /real recipes/],
  ];
  for (const [over, problem] of refused) {
    const result = await (await card({ lines, ...over })).ready();
    assert.equal(result.code, 1);
    assert.match(result.text, problem);
  }
  const todd = await (await card({ lines, named: ['Only Todd can show this: it needs the Share menu on his own phone.'] })).ready();
  assert.equal(todd.code, 0);
  assert.match(todd.text, /Only Todd can show line 1/);
});

test('steps are posted and the card moved to UAT only when the check passes', async () => {
  const steps = join(folder, 'steps.md');
  await writeFile(steps, '## UAT steps\n1. Cook it.\n');
  const unposted = await (await card({ steps: false })).ready();
  assert.equal(unposted.code, 1);
  const refused = await (await card({ steps: false, real: 'No' })).ready('--post', steps);
  assert.deepEqual([refused.code, refused.posted, refused.moves], [1, [], []]);
  const posted = await (await card({ steps: false })).ready('--post', steps);
  assert.deepEqual([posted.code, posted.posted.length, posted.moves], [0, 1, ['uat']]);
});

test('a done list is read from the newest comment, or from the card, as Linear writes it', () => {
  assert.deepEqual(doneList({ description: 'Words.\n\n## Done list (frozen)\n\n1. One.\n2\\. Two.\n\nOrder: after.', comments: [] }).map(one => one.text), ['One.', 'Two.']);
  assert.deepEqual(doneList({ description: '## Done list\n1. Old.', comments: [{ body: '## Done list (frozen)\n1. New.', createdAt: 'b' }] }), [{ number: 1, text: 'New.' }]);
});
