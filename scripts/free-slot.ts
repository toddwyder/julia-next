// A free builder slot gets the next approved card, or a written reason (JUL-517).
//
// Claude Code runs scripts/free-slot-hook.ts at the end of every turn (`pnpm install-free-slot`
// sets that up). There is no timer. It does something in the coordinator's thread only, the one the
// "Julia error loop: daily check" schedule is bound to: with a builder slot and memory free and an
// approved card ready, the turn is held once and told what to start (scripts/free-slot-plan.ts holds
// the limits and the order).
// Before that, a coordinator that carries over RESTART_AT tokens is told to restart: each step
// reads all it carries again, which was the dearest part of supervising on 1 Jan 2027.
// Approved means the card is in Linear's "Ready" column. A card that is blocked by an unfinished
// card, or labelled "Parked" or "Needs your sentence", is left out.
//
//   pnpm free-slot                        say what the coordinator would be told now; changes nothing.
//                                         It does not show the restart decision; only the hook does
//   pnpm free-slot --reason JUL-n "why"   save why it is not being started, on the card too
//
// A reason holds until the card (or pull request) changes.
// When the check itself fails, the turn ends as it would have, and the failure goes to Sentry and
// Axiom as `recipe free-slot failed`, which `pnpm observe` and the daily check show.
// JULIA_FREE_SLOT_TEST=1 marks that event as a test. JULIA_FREE_SLOT_COORDINATOR, _DB and _STATE
// point a trial run at another thread, database or state file.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { commentOnCard, readCards, readPrs } from './free-slot-board.ts';
import { decide, emptyState, items, type Snapshot, type State } from './free-slot-plan.ts';
import { openT3 } from './free-slot-t3.ts';

const root = resolve(import.meta.dirname, '..');
const stateFile = () => process.env.JULIA_FREE_SLOT_STATE || join(homedir(), '.local', 'state', 'julia-free-slot', 'state.json');
const database = () => process.env.JULIA_FREE_SLOT_DB || join(process.env.T3CODE_HOME || join(homedir(), '.t3'), 'userdata', 'statev2.sqlite');

export type Deps = {
  db(): ReturnType<typeof openT3>;
  cards: typeof readCards;
  prs(): ReturnType<typeof readPrs>;
  comment: typeof commentOnCard;
  freeMemoryGb(): Promise<number>;
  readState(): Promise<State>;
  writeState(state: State): Promise<void>;
  now(): number;
  /** How many tokens the thread carried at its last step. */
  carried(transcript: string): Promise<number>;
};

export const realDeps: Deps = {
  db: () => openT3(database()),
  cards: readCards,
  prs: () => readPrs(root),
  comment: commentOnCard,
  freeMemoryGb: async () => {
    const found = /^MemAvailable:\s+(\d+) kB/m.exec(await readFile('/proc/meminfo', 'utf8'));
    if (!found) throw new Error('/proc/meminfo has no MemAvailable');
    return Number(found[1]) / 1024 / 1024;
  },
  readState: async () => {
    try { return { ...emptyState(), ...JSON.parse(await readFile(stateFile(), 'utf8')) as State }; } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptyState();
      throw error;
    }
  },
  writeState: async state => {
    const file = stateFile();
    await mkdir(dirname(file), { recursive: true });
    await writeFile(`${file}.${process.pid}`, `${JSON.stringify(state, null, 2)}\n`);
    await rename(`${file}.${process.pid}`, file);
  },
  now: Date.now,
  carried: async transcript => {
    for (const line of (await readFile(transcript, 'utf8')).trimEnd().split('\n').reverse()) {
      if (!line.includes('"cache_read_input_tokens"')) continue;
      const { isSidechain, message } = JSON.parse(line);
      const usage = message?.usage;
      if (!isSidechain && usage) return usage.input_tokens + usage.cache_read_input_tokens + usage.cache_creation_input_tokens;
    }
    return 0;
  },
};

async function snapshot(deps: Deps, t3: ReturnType<Deps['db']>): Promise<Snapshot> {
  const [cards, prs, freeMemoryGb] = await Promise.all([deps.cards(), deps.prs(), deps.freeMemoryGb()]);
  return { now: deps.now(), freeMemoryGb, cards, prs, ...t3.snapshot() };
}

export const REASON_COMMAND = 'pnpm free-slot --reason';

export const RESTART_AT = 150_000;

export type HookInput = { stop_hook_active?: boolean; transcript_path?: string };

/** What to tell the thread whose turn is ending, or nothing to let it end. */
export async function atStop(input: HookInput, thread: string | undefined, deps: Deps = realDeps): Promise<string | null> {
  // Held once already in this turn: it may end.
  if (input.stop_hook_active || !thread) return null;
  const t3 = deps.db();
  try {
    if (thread !== (process.env.JULIA_FREE_SLOT_COORDINATOR || t3.coordinator())) return null;
    const carried = input.transcript_path ? await deps.carried(input.transcript_path) : 0;
    if (carried > RESTART_AT) return `You carry ${Math.round(carried / 1000)},000 tokens, and each step reads them all again. Restart now as .agents/skills/julia-handoff/SKILL.md says; if a command of yours still runs, end the turn and restart when it is done.`;
    const state = await deps.readState();
    const decision = decide(await snapshot(deps, t3), state, REASON_COMMAND);
    if (!decision.stop) return null;
    await deps.writeState({ ...state, lastStop: decision.signature });
    return decision.reason;
  } finally {
    t3.close();
  }
}

export async function saveReason(key: string, why: string, deps: Deps = realDeps): Promise<void> {
  const t3 = deps.db();
  try {
    const find = async () => Object.values(items(await snapshot(deps, t3))).flat().find(item => item.key === key);
    if (!await find()) throw new Error(`nothing is waiting under ${key}`);
    if (/^JUL-\d+$/.test(key)) await deps.comment(key, why);
    // Read again: the comment itself changed the card.
    const item = await find();
    if (!item) throw new Error(`nothing is waiting under ${key} any more`);
    const state = await deps.readState();
    await deps.writeState({ ...state, reasons: { ...state.reasons, [key]: { why, mark: item.mark, at: deps.now() } } });
  } finally {
    t3.close();
  }
}

async function main(args: string[]): Promise<number> {
  const [flag, key, why] = args.filter(arg => arg !== '--');
  if (flag === '--reason') {
    if (!key || !why?.trim()) {
      console.error('usage: pnpm free-slot --reason <JUL-n or PR-n> "why"');
      return 2;
    }
    await saveReason(key, why.trim());
    console.log(`Saved why ${key} is not being started.`);
    return 0;
  }
  const t3 = realDeps.db();
  try {
    const coordinator = process.env.JULIA_FREE_SLOT_COORDINATOR || t3.coordinator();
    const decision = decide(await snapshot(realDeps, t3), await realDeps.readState(), REASON_COMMAND);
    console.log(`Coordinator: ${coordinator}`);
    console.log(decision.stop ? decision.reason : `The turn would end normally: ${decision.why}.`);
    return 0;
  } finally {
    t3.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
