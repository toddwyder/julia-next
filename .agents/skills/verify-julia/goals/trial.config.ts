import { mobile } from '@e2e-dev/mobile';
import { defineConfig } from 'e2e';

// Chrome on one Android emulator, against Julia served on the same machine with
// the Firebase emulators. Only the throwaway trial branch runs this config.
export default defineConfig({
  targets: [{ name: 'android-chrome', engine: mobile({ platform: 'android' }), app: { bundleId: 'com.android.chrome' } }],
  tests: ['*.e2e.ts'],
  output: '.e2e',
  secrets: { memberPassword: process.env.JULIA_MEMBER_PASSWORD! },
  video: 'on',
  trace: 'on',
  // Chrome on the emulator sometimes hands the engine an empty page ("Web View") while the
  // screen is drawn; a test starts from an empty household, so it can start again. Every
  // attempt is in the report.
  retries: 2,
  workers: 1,
  actionTimeout: 30_000,
  assertionTimeout: 30_000,
  timeout: 420_000,
});
