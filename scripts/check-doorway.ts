#!/usr/bin/env node
// Fails on code that opens its own way to Julia's database or to Gemini. There is one doorway:
// lib/firebase-project.ts says which project and addresses, scripts/doorway.ts lets listed jobs at
// the household's, and lib/recipe-reading asks the AI. A file named beside a pattern is part of it,
// or cannot reach the household's project for the reason given there.
//
//   bun scripts/check-doorway.ts
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

type Rule = { what: string; pattern: RegExp; allowed: string[] };

export const RULES: Rule[] = [
  {
    what: "names the household's project or its settings",
    pattern: /julia-home-261225|firebase-household-config|HOUSEHOLD_WEB_CONFIG/,
    allowed: [
      'lib/firebase-household-config.js', 'lib/site.ts', 'lib/firebase-project.ts', 'scripts/doorway.ts',
      // The provisioning job, which writes those settings.
      'scripts/provision-firebase.mjs',
    ],
  },
  {
    what: "writes a database or sign-in address of its own",
    pattern: /\/\/(firestore|identitytoolkit|securetoken)\.googleapis\.com/,
    allowed: [
      'lib/firebase-project.ts',
      // The provisioning job.
      'scripts/provision-firebase.mjs', 'scripts/provision-test-site.ts',
      // Reads which addresses may sign in, never the database; its test names the same address.
      'scripts/sign-in-address.ts', 'scripts/sign-in-address.test.ts',
      // Refuses the household's project.
      'scripts/prove-household-rules.ts',
      // Signs in with the proof project's own key.
      'scripts/record-proof.mjs',
      // Their cards' saved live run is tied to each file exactly (scripts/card-run-plan.ts). A script
      // that names no job is on the test site, so they cannot reach the household. Whoever runs one
      // again first changes it to jobConfig('live-check').
      'scripts/card-runs/JUL-506/steps.ts', 'scripts/card-runs/JUL-512/steps.ts', 'scripts/card-runs/JUL-523/steps.ts',
    ],
  },
  {
    what: 'opens a database with a Firebase library',
    pattern: /['"]firebase-admin[/'"]|\binitializeApp\(|\binitializeFirestore\(/,
    allowed: ['lib/firebase.ts', 'scripts/prove-household-rules.ts', 'scripts/record-proof.mjs'],
  },
  {
    what: "takes the owner's sign-in, which opens any project",
    pattern: /firebase-session/,
    allowed: [
      // backup, restore and keep-sync name their job to `connect`.
      'scripts/backup-firestore.ts',
      // The day's read count, which is not the database.
      'scripts/firestore-usage.ts',
      // Reads which addresses may sign in, never the database.
      'scripts/sign-in-address.ts',
      'scripts/smoke.ts', 'scripts/publish-rules.ts',
      // The provisioning job.
      'scripts/provision-firebase.mjs', 'scripts/provision-test-site.ts', 'scripts/setup-test-vercel.ts',
    ],
  },
  {
    what: 'connects to Gemini',
    pattern: /generativelanguage|\bgeminiModel\(/,
    allowed: ['lib/recipe-reading/gemini.js', 'lib/recipe-reading/handle-request.ts', 'scripts/provision-test-site.ts'],
  },
  {
    what: 'sets the job of a build',
    pattern: /JULIA_BUILD_JOB/,
    allowed: ['next.config.mjs', 'lib/firebase-project.ts'],
  },
];

const FOLDERS = ['app', 'lib', 'scripts'];
const FILES = ['next.config.mjs', 'instrumentation.js'];
const CODE = /\.(ts|tsx|js|jsx|mjs|cjs)$/;
const TEST = /\.(test|spec)\./;
const ITSELF = 'scripts/check-doorway.ts';

export function problems(files: Iterable<[string, string]>): string[] {
  const found: string[] = [];
  for (const [name, source] of files) {
    // A comment may say where it connects.
    const code = source.replace(/^\s*(\/\/|\/\*|\*).*$/gm, '');
    for (const { what, pattern, allowed } of RULES) {
      if (pattern.test(code) && !allowed.includes(name)) {
        found.push(`${name} ${what}. Go through the doorway (${ITSELF} says where), or add the file there with the reason it cannot reach the household's project unasked.`);
      }
    }
  }
  return found;
}

export function sources(root: string): [string, string][] {
  const names = [
    ...FOLDERS.flatMap(folder => (readdirSync(join(root, folder), { recursive: true }) as string[]).map(name => `${folder}/${name}`)),
    ...FILES,
  ];
  return names
    .filter(name => CODE.test(name) && !TEST.test(name) && name !== ITSELF)
    .map(name => [name, readFileSync(join(root, name), 'utf8')]);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const found = problems(sources(resolve(import.meta.dirname, '..')));
  for (const line of found) console.error(line);
  process.exitCode = found.length ? 1 : 0;
}
