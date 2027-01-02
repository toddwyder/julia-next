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
 * One Next server at the repository root, wired to the run's emulators. With none (a demonstration
 * run) the emulator flag still keeps it off any real project. With no AI key, a recipe is read by
 * the hand-written stand-in. A part of the whole suite has its app built already (run-e2e.ts); any
 * other run compiles as it goes.
 */
export const appServer = (stack: Stack | undefined, env: Record<string, string>) => ({
  url: 'http://127.0.0.1:0',
  command: {
    executable: 'npm',
    args: ['run', process.env.JULIA_VERIFY_BUILT === '1' ? 'start' : 'dev', '--', '--hostname', '127.0.0.1', '--port', '{port}'],
    cwd: '../..',
    // Kept, so that a server that dies while starting says why in the run's output.
    log: process.env.JULIA_E2E_LOG ?? '.e2e/next-dev.log',
    env: {
      ...(stack ? emulatorEnv(stack) : { NEXT_PUBLIC_FIREBASE_EMULATOR: '1' }),
      ...env,
      JULIA_AI_READ_FAKE: '1',
      // e2e passes the server only what is named here, so a part's own `.next` folder must be:
      // without it two parts share one, and Next lets only one server in.
      ...(process.env.JULIA_VERIFY_DIST_DIR ? { JULIA_VERIFY_DIST_DIR: process.env.JULIA_VERIFY_DIST_DIR } : {}),
    },
    startupTimeout: 120_000,
  },
});
