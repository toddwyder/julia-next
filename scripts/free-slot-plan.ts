// What the coordinator is told when its turn ends, with no disk and no network (JUL-517).
// scripts/free-slot.ts says when this runs and how.

/** The server's limits for builders. This is the one place that holds them. */
export const LIMITS = { builders: 3, testSuites: 2, browserSuites: 1, freeMemoryGb: 2 } as const;

/** A builder with no activity for this long, and no command running, is stalled. */
export const STALLED_AFTER_MS = 5 * 60_000;

/** A card with one of these labels is not approved work, whatever state it is in. */
const NOT_APPROVED = ['Parked', 'Needs your sentence'];

/** A delegated task, as T3 has it. */
export type Task = {
  id: string; thread: string; parent: string; title: string; prompt: string; driver: string;
  /** T3 says the task is running, or its thread has a run that has not ended. */
  open: boolean;
  lastActivity: number;
  /** A command the thread is still waiting on. */
  command: string | null;
};

export type Card = {
  id: string; title: string; order: number; mark: string; labels: string[];
  /** Cards not yet finished that block this one. */
  waitsFor: string[];
  openPr: boolean; mergedPr: boolean;
};

export type Pr = { number: number; title: string; head: string; job: 'review' | 'fix' };

/** A finished builder whose report did not reach this coordinator. */
export type Report = { task: string; thread: string; title: string };

export type Snapshot = {
  now: number; freeMemoryGb: number; tasks: Task[]; reports: Report[]; prs: Pr[]; cards: Card[];
  /** When the newest builder finished. */
  lastFinish: number;
};

export type Reason = { why: string; mark: string; at: number };
export type State = { reasons: Record<string, Reason>; lastStop: string | null; forwarded: string[] };

export const emptyState = (): State => ({ reasons: {}, lastStop: null, forwarded: [] });

/** One thing to do. `key` is what a reason is saved under; `mark` changes when the thing does. */
export type Item = { key: string; mark: string; line: string };

// Reviewers do not take a builder's slot: they are run by another provider, and their titles say so.
export const isBuilder = (task: Pick<Task, 'driver' | 'title'>) =>
  task.driver === 'claudeAgent' && !/^[a-z +]*\b(re-?)?review\b/i.test(task.title);

/** The cards a task's title or brief names. */
export const cardsNamed = (text: string): string[] => [...new Set([...text.matchAll(/\bjul-(\d+)/gi)].map(match => `JUL-${match[1]}`))];

export const cardKey = (title: string, number: number) => cardsNamed(title)[0] ?? `PR-${number}`;

export function builders(snapshot: Pick<Snapshot, 'now' | 'tasks'>): { working: Task[]; stalled: Task[] } {
  const open = snapshot.tasks.filter(task => task.open && isBuilder(task));
  const working = open.filter(task => task.command !== null || snapshot.now - task.lastActivity < STALLED_AFTER_MS);
  return { working, stalled: open.filter(task => !working.includes(task)) };
}

/** Everything there is to do, in the order it is named: reports, then reviews and fixes, then cards. */
export function items(snapshot: Snapshot): { reports: Item[]; prs: Item[]; cards: Item[] } {
  const busy = new Set(snapshot.tasks.filter(task => task.open).flatMap(task => [
    ...cardsNamed(`${task.title}\n${task.prompt}`),
    ...[...`${task.title}\n${task.prompt}`.matchAll(/(?:#|\bPR )(\d+)/g)].map(match => `PR-${match[1]}`),
  ]));
  return {
    reports: snapshot.reports.map(report => ({
      key: cardsNamed(report.title)[0] ?? report.task, mark: report.task,
      line: `Act on the finished report "${report.title}" (thread ${report.thread}); it has not reached you.`,
    })),
    prs: snapshot.prs.filter(pr => !busy.has(cardKey(pr.title, pr.number)) && !busy.has(`PR-${pr.number}`)).map(pr => ({
      key: cardKey(pr.title, pr.number), mark: pr.head,
      line: `${pr.job === 'review' ? 'Start the review of' : 'Start the fixes on'} pull request #${pr.number}: ${pr.title}`,
    })),
    cards: snapshot.cards
      .filter(card => !busy.has(card.id) && !card.openPr && !card.waitsFor.length && !card.labels.some(label => NOT_APPROVED.includes(label)))
      .sort((a, b) => a.order - b.order)
      .map(card => ({
        key: card.id, mark: card.mark,
        line: `Start ${card.id}: ${card.title}${card.mergedPr ? ' (it already has a merged pull request: if it is done, move it out of Ready)' : ''}`,
      })),
  };
}

// A reason holds until the thing it is about changes, or a builder finishes and frees a slot again.
const held = (item: Item, state: State, lastFinish: number) => {
  const reason = state.reasons[item.key];
  return !!reason && reason.mark === item.mark && reason.at >= lastFinish;
};

export type Decision = { stop: false; why: string } | { stop: true; reason: string; signature: string };

export function decide(snapshot: Snapshot, state: State, reasonCommand: string): Decision {
  const { working, stalled } = builders(snapshot);
  const free = LIMITS.builders - working.length;
  if (free <= 0) return { stop: false, why: `all ${LIMITS.builders} builder slots are busy` };
  if (snapshot.freeMemoryGb < LIMITS.freeMemoryGb) return { stop: false, why: `${snapshot.freeMemoryGb.toFixed(1)} GB of memory is free, under ${LIMITS.freeMemoryGb}` };
  const all = items(snapshot);
  const open = (list: Item[]) => list.filter(item => !held(item, state, snapshot.lastFinish));
  const cards = open(all.cards);
  if (!cards.length) return { stop: false, why: 'no approved card is ready without a saved reason' };
  const todo = [...open(all.reports), ...open(all.prs), ...cards.slice(0, free)];
  const signature = JSON.stringify([
    todo.map(item => `${item.key}@${item.mark}`), working.map(task => task.thread).sort(), stalled.map(task => task.thread).sort(),
  ]);
  if (signature === state.lastStop) return { stop: false, why: 'you were already told this once' };
  const reason = [
    `Before you end this turn: ${free} of ${LIMITS.builders} builder slots are free, ${snapshot.freeMemoryGb.toFixed(1)} GB of memory is free and approved work is ready.`,
    `Do these in order (at most ${LIMITS.testSuites} builders running test suites, ${LIMITS.browserSuites} browser suite at a time):`,
    ...todo.map((item, at) => `${at + 1}. ${item.line} [${item.key}]`),
    ...stalled.map(task => `Stalled, not counted as working: "${task.title}" (thread ${task.thread}), no activity for ${Math.floor((snapshot.now - task.lastActivity) / 60_000)} minutes and no command running. Look at it; do not stop it just for this.`),
    `For each one you do not start now, save why: ${reasonCommand} <key in brackets> "<why>"`,
  ].join('\n');
  return { stop: true, reason, signature };
}
