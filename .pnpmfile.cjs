// pnpm is itself a Node process: under NODE_DEBUG it prints the environment it hands to a script,
// before that script's own guard can run. It loads this file before it starts anything, so the
// three commands that hold credentials are refused here. scripts/smoke-credentials.test.ts drives
// them through pnpm.
const tracing = process.env.NODE_DEBUG || process.env.NODE_DEBUG_NATIVE || /--(trace|inspect|debug)/.test(process.env.NODE_OPTIONS || '');
const guarded = /(^|\/)(proof-run|proof-record\.ts|smoke(\.ts)?|close-card(\.ts)?)$/;

if (tracing && process.argv.slice(2).some(arg => guarded.test(arg))) {
  console.error('REFUSED: NODE_DEBUG or Node tracing in NODE_OPTIONS would print what is passed to other programs; unset it and run again.');
  process.exit(2);
}

module.exports = {};
