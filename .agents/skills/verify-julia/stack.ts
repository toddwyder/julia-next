// A browser run's own emulators and the app wired to them (`test:e2e` and `test:e2e:goals`): free
// ports and a demo project for each run, so runs from several worktrees do not touch each other.
import { defineService } from 'e2e';
import { emulatorEnv, pickStack, startEmulators, type Stack } from '../../../lib/firebase-emulators.ts';

/** Chooses the run's ports and points this process and what it starts at them. */
export async function ownStack(): Promise<Stack> {
  // The ports are chosen once per run. A config is loaded again in child processes, which take the
  // same ones from the environment.
  process.env.JULIA_EMULATOR_STACK ??= JSON.stringify(await pickStack());
  const stack = JSON.parse(process.env.JULIA_EMULATOR_STACK) as Stack;
  Object.assign(process.env, emulatorEnv(stack));
  return stack;
}

/** Starts them, fills them with what `seed` writes, and stops them when the run's signal aborts. */
export const emulators = (stack: Stack, seed: () => void = () => {}) => defineService({
  startupTimeout: 180_000,
  shutdownTimeout: 60_000,
  async *start({ signal }) {
    const running = await startEmulators({ stack, signal });
    seed();
    yield {};
    await running.stop();
  },
});

/**
 * One Next dev server at the repository root, wired to the run's emulators. With none (a
 * demonstration run) the emulator flag still keeps it off any real project. With no AI key, a recipe
 * is read by the hand-written stand-in.
 */
export const devServer = (stack: Stack | undefined, env: Record<string, string>) => ({
  url: 'http://127.0.0.1:0',
  command: {
    executable: 'npm',
    args: ['run', 'dev', '--', '--hostname', '127.0.0.1', '--port', '{port}'],
    cwd: '../..',
    env: { ...(stack ? emulatorEnv(stack) : { NEXT_PUBLIC_FIREBASE_EMULATOR: '1' }), ...env, JULIA_AI_READ_FAKE: '1' },
    startupTimeout: 120_000,
  },
});
