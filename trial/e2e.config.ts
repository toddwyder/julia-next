import { defineConfig } from 'e2e';
import { mobile } from '@e2e-dev/mobile';

export default defineConfig({
  targets: [{ name: 'android-chrome', engine: mobile({ platform: 'android' }), app: { bundleId: 'com.android.chrome' } }],
  tests: ['*.e2e.ts'],
  output: '.e2e',
  video: 'on',
  trace: 'on',
  retries: 0,
  workers: 1,
  actionTimeout: 30_000,
  assertionTimeout: 30_000,
  timeout: 300_000,
});
