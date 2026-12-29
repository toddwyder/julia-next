// Every feature reports its failures (JUL-508). scripts/check-failure-reporting.test.ts runs this
// over the repository, in CI and in `node --test scripts/check-failure-reporting.test.ts`.
//
//   1. An API route records to Axiom or Sentry, itself or in a module it imports.
//   2. A page has an error screen (error.tsx) that reports the crash.
//   3. A catch under app/ reports or rethrows, or says why not: `// unreported: <reason>`, in the
//      catch or on the line above it.
//
// It reads source text, so it sees that a report is written there, not that it is reached; a
// browser test shows that. A rejection passed as the second argument of `then`, and a listener's
// error callback, are not catches it can see.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

/** Routes with nothing to report, and why. */
export const EXEMPT_ROUTES: Record<string, string> = {
  'app/api/health/route.js': 'Answers a fixed status; a server that cannot is seen by `pnpm uptime`.',
  'app/api/observability-proof/route.js': 'Throws on purpose, and instrumentation.js sends every uncaught error to Sentry.',
};

/** Pages with nothing to report, and why. */
export const EXEMPT_PAGES: Record<string, string> = {
  'app/page.jsx': 'Fixed text: it reads and writes nothing.',
};

const SOURCE = /\.(?:ts|tsx|js|jsx)$/;
const SERVER_REPORT = /\b(?:captureApplicationError|recordRecipeEvent|sendAxiomEvent)\(/;
const SCREEN_REPORT = /\b(?:reportRecipeEvent|\w+\.report)\(/;
// `failed` is the name a caller's reporting function goes by.
const HANDLED = /\b(?:report\w*|\w+\.report|captureApplicationError|recordRecipeEvent|sendAxiomEvent|failed(?:\.current)?(?:\?\.)?)\(|\(failed\)|\bthrow\b/;
const SAID = /\/\/ unreported: \S/;

function files(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
    const path = join(folder, entry.name);
    return entry.isDirectory() ? files(path) : SOURCE.test(entry.name) && !/\.test\./.test(entry.name) ? [path] : [];
  });
}

/** The file and every module of this repository it imports, however far. */
function imported(file: string, seen = new Set<string>()): Set<string> {
  if (seen.has(file)) return seen;
  seen.add(file);
  for (const [, from] of readFileSync(file, 'utf8').matchAll(/(?:\bfrom|\bimport\()\s*['"](\.[^'"]+)['"]/g)) {
    const base = resolve(dirname(file), from);
    const found = [base, ...['.ts', '.tsx', '.js', '.jsx'].map(end => base + end)].find(path => SOURCE.test(path) && existsSync(path));
    if (found) imported(found, seen);
  }
  return seen;
}

/** From a catch to the bracket that closes its handler. */
function handler(source: string, at: number): string {
  const open = source.slice(at).search(/[({]/) + at;
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if ('({'.includes(source[index])) depth += 1;
    else if (')}'.includes(source[index])) depth -= 1;
    if (depth) continue;
    // `catch (thrown) { ... }` goes on past its parameter.
    const block = source.slice(index + 1).match(/^\s*\{/);
    if (source[index] === ')' && source[at] !== '.' && block) {
      depth = 1;
      index += block[0].length;
      continue;
    }
    return source.slice(at, index + 1);
  }
  return source.slice(at);
}

/** The line numbers of catches that neither report nor say why not. */
export function silentCatches(source: string): number[] {
  return [...source.matchAll(/\.catch\s*\(|\bcatch\s*(?=[({])/g)].flatMap(found => {
    const at = found.index;
    const lineStart = source.lastIndexOf('\n', at) + 1;
    // The word in a comment is no catch.
    if (/\/\/|^\s*\*/.test(source.slice(lineStart, at))) return [];
    const body = handler(source, at);
    const above = source.slice(source.lastIndexOf('\n', lineStart - 2) + 1, lineStart);
    if (SAID.test(above) || SAID.test(body) || HANDLED.test(body.replace(/\/\/.*$/gm, ''))) return [];
    return [source.slice(0, at).split('\n').length];
  });
}

/** What breaks the rule, one line each. */
export function problems(root: string, exempt = { routes: EXEMPT_ROUTES, pages: EXEMPT_PAGES }): string[] {
  const app = join(root, 'app');
  const all = files(app);
  const name = (file: string) => relative(root, file).replaceAll('\\', '/');
  const found: string[] = [];
  const reports = (file: string, what: RegExp) => [...imported(file)]
    // The module that defines the senders is not a use of them.
    .filter(path => !name(path).endsWith('lib/delivery-events.ts'))
    .some(path => what.test(readFileSync(path, 'utf8')));

  for (const file of all) {
    const path = name(file);
    if (/\/route\.\w+$/.test(path) && !exempt.routes[path] && !reports(file, SERVER_REPORT)) {
      found.push(`${path}: the route records nothing to Axiom or Sentry. Record its failures, or add it to EXEMPT_ROUTES with the reason.`);
    }
    if (/\/page\.\w+$/.test(path) && !exempt.pages[path]) {
      let folder = dirname(file);
      let screen: string | undefined;
      while (!screen && folder !== root) {
        screen = ['error.tsx', 'error.jsx', 'error.js'].map(end => join(folder, end)).find(existsSync);
        folder = dirname(folder);
      }
      if (!screen || !reports(screen, SCREEN_REPORT)) {
        found.push(`${path}: a crash of this page is told to nobody. Give its folder an error.tsx that reports, or add it to EXEMPT_PAGES with the reason.`);
      }
    }
    for (const line of silentCatches(readFileSync(file, 'utf8'))) {
      found.push(`${path}:${line}: this catch reports nothing. Report the failure (lib/report-recipe-event.ts), or write \`// unreported: <reason>\`.`);
    }
  }
  for (const path of [...Object.keys(exempt.routes), ...Object.keys(exempt.pages)]) {
    if (!existsSync(join(root, path))) found.push(`${path}: exempt, but there is no such file.`);
  }
  return found;
}
