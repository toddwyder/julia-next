import { defineConfig, defineService } from 'e2e';
import { web } from '@e2e-dev/web';
import { startEmulators } from '../../../scripts/firebase-emulators.mjs';

try {
  process.loadEnvFile?.('.env');
} catch {}

// JULIA_VERIFY_URL names an address that is already serving: a Vercel preview,
// or a local server launched elsewhere. Nothing is started for it, and the
// household suite stays out, because those tests write to Firebase. With no URL
// the runner starts the Firebase emulators, then one Next dev server two levels
// up at the repository root wired to them, one worker, because that household
// library is shared.
const url = process.env.JULIA_VERIFY_URL;
const demo = process.env.JULIA_VERIFY_DEMO === '1';
const household = !demo && (process.env.JULIA_VERIFY_HOUSEHOLD === '1' || !url);

const EMULATOR_HOSTS = ['127.0.0.1:8080', '127.0.0.1:9099'];

async function answering(host) {
  try {
    await fetch(`http://${host}/`);
    return true;
  } catch {
    return false;
  }
}

// `verify-julia.mjs launch` may already hold the emulators on their fixed
// ports, so reuse what answers and start them only when nothing does. Started
// here, they stop when the run's signal aborts; reused, they are left alone.
const emulators = defineService({
  startupTimeout: 180_000,
  shutdownTimeout: 60_000,
  async *start({ signal }) {
    if ((await Promise.all(EMULATOR_HOSTS.map(answering))).every(Boolean)) {
      yield { reused: true };
      return;
    }
    const running = await startEmulators({ signal });
    yield { reused: false };
    await running.stop();
  },
});

// One server serves one library: the household library from the emulators, or
// the synthetic demonstration library. So a household run takes every file
// except the two that drive the demonstration library, and a demonstration run
// (JULIA_VERIFY_DEMO=1, or any URL) takes the top level, which never reaches
// the household files.
const tests = household ? ['tests/**/*.e2e.ts', '!tests/apothecary.e2e.ts', '!tests/vintage.e2e.ts'] : ['tests/*.e2e.ts'];

export default defineConfig({
  targets: [
    {
      engine: web(),
      app: url
        ? { url }
        : {
          url: 'http://127.0.0.1:0',
          command: {
            executable: 'npm',
            args: ['run', 'dev', '--', '--hostname', '127.0.0.1', '--port', '{port}'],
            cwd: '../..',
            env: {
              NEXT_PUBLIC_FIREBASE_EMULATOR: '1',
              FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
              JULIA_PREVIEW_DEMO: demo ? '1' : '0',
            },
            startupTimeout: 120_000,
          },
        },
    },
  ],
  ...(url || demo ? {} : { services: { emulators } }),
  tests,
  output: '.e2e',
  video: 'on',
  trace: 'retain-on-failure',
  retries: 0,
  ...(url || demo ? {} : { workers: 1 }),
});
