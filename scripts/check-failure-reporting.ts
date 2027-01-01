// Every feature reports its failures (JUL-508). scripts/check-failure-reporting.test.ts runs this
// over the repository, in CI and in `node --test scripts/check-failure-reporting.test.ts`.
//
//   1. An API route records to Axiom or Sentry on a failure path: in a catch, or in a branch that
//      returns and answers 400 or more.
//   2. A page has an error screen (error.tsx) that reports the crash in its effect.
//   3. A catch under app/ reports or rethrows, or says why not: `// unreported: <reason>`, in the
//      catch or on the line above it.
//
// It parses the source and follows calls, so an import or a mention is not a report. A helper, here
// or in another file, counts where it is called on a failure path and it reports, or where it
// reports on a failure path of its own. It cannot tell that a path is ever taken; a browser test
// shows that. A rejection passed as the second argument of `then`, and a listener's error callback,
// are not catches it can see.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { type Node, type SourceFile, SyntaxKind } from 'typescript/ast';
import * as is from 'typescript/ast/is';
import { API } from 'typescript/sync';

/** Routes with nothing to report, and why. */
export const EXEMPT_ROUTES: Record<string, string> = {
  'app/api/recipe-events/route.ts': 'It is the path the screens report through, and records every event it takes (lib/recipe-events-route.test.ts).',
  'app/api/health/route.js': 'Answers a fixed status; a server that cannot is seen by `pnpm uptime`.',
  'app/api/observability-proof/route.js': 'Throws on purpose, and instrumentation.ts sends every uncaught error to Sentry.',
};

/** Pages with nothing to report, and why. */
export const EXEMPT_PAGES: Record<string, string> = {
  'app/page.jsx': 'Fixed text: it reads and writes nothing.',
};

const SOURCE = /\.(?:ts|tsx|js|jsx)$/;
const SERVER_SENDERS = new Set(['captureApplicationError', 'recordRecipeEvent', 'sendAxiomEvent']);
const SCREEN_SENDERS = new Set(['reportRecipeEvent', '.report']);
const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const SAID = /\/\/ unreported: \S/;

/** Runs `work` with a parser, which is a process of its own and is ended after. */
function parsing<T>(work: (parse: (path: string, text: string) => SourceFile) => T): T {
  const api = new API({ cwd: process.cwd() });
  try {
    return work((path, text) => api.createSourceFile(path, text).sourceFile);
  } finally {
    api.close();
  }
}

function files(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
    const path = join(folder, entry.name);
    return entry.isDirectory() ? files(path) : SOURCE.test(entry.name) && !/\.test\./.test(entry.name) ? [path] : [];
  });
}

function children(node: Node): Node[] {
  const found: Node[] = [];
  node.forEachChild(child => { found.push(child); });
  return found;
}

const some = (node: Node, test: (node: Node) => boolean): boolean => test(node) || children(node).some(child => some(child, test));

/** `name` for `name(...)`, `.name` for `x.name(...)`. */
function called(node: Node): string {
  if (!is.isCallExpression(node)) return '';
  const callee = node.expression;
  return is.isIdentifier(callee) ? callee.text : is.isPropertyAccessExpression(callee) ? `.${callee.name.text}` : '';
}

const isFunction = (node: Node) => is.isFunctionDeclaration(node) || is.isArrowFunction(node) || is.isFunctionExpression(node);
const exported = (node: Node, kind = SyntaxKind.ExportKeyword) => (node as { modifiers?: readonly Node[] }).modifiers?.some(modifier => modifier.kind === kind);

type Import = { file: string; name: string };
type Module = { functions: Map<string, Node>; imports: Map<string, Import>; exports: Map<string, string | Import> };

function reader(parse: (path: string, text: string) => SourceFile) {
  const read = new Map<string, Module>();

  function located(from: string, specifier: string) {
    if (!specifier.startsWith('.')) return undefined;
    const base = resolve(dirname(from), specifier);
    return [base, ...['.ts', '.tsx', '.js', '.jsx'].map(end => base + end)].find(path => SOURCE.test(path) && existsSync(path));
  }

  function module(file: string): Module {
    const known = read.get(file);
    if (known) return known;
    const found: Module = { functions: new Map(), imports: new Map(), exports: new Map() };
    read.set(file, found);
    const source = parse(file, readFileSync(file, 'utf8'));
    const collect = (node: Node) => {
      if (is.isFunctionDeclaration(node) && node.name) found.functions.set(node.name.text, node);
      if (is.isVariableDeclaration(node) && is.isIdentifier(node.name) && node.initializer) {
        if (isFunction(node.initializer)) found.functions.set(node.name.text, node.initializer);
      }
      children(node).forEach(collect);
    };
    collect(source);
    for (const node of children(source)) {
      if (is.isImportDeclaration(node) && is.isStringLiteral(node.moduleSpecifier)) {
        const from = located(file, node.moduleSpecifier.text);
        const bindings = node.importClause?.namedBindings;
        if (!from) continue;
        if (node.importClause?.name) found.imports.set(node.importClause.name.text, { file: from, name: 'default' });
        if (bindings && is.isNamedImports(bindings)) {
          for (const one of bindings.elements) found.imports.set(one.name.text, { file: from, name: (one.propertyName ?? one.name).text });
        }
      }
      if (is.isExportDeclaration(node) && node.exportClause && is.isNamedExports(node.exportClause)) {
        const from = node.moduleSpecifier && is.isStringLiteral(node.moduleSpecifier) ? located(file, node.moduleSpecifier.text) : undefined;
        for (const one of node.exportClause.elements) {
          const local = (one.propertyName ?? one.name).text;
          found.exports.set(one.name.text, from ? { file: from, name: local } : local);
        }
      }
      if (is.isExportAssignment(node)) {
        if (is.isIdentifier(node.expression)) found.exports.set('default', node.expression.text);
        else if (isFunction(node.expression)) found.functions.set('default', node.expression);
      }
      if (exported(node) && is.isFunctionDeclaration(node)) {
        const name = exported(node, SyntaxKind.DefaultKeyword) ? 'default' : node.name!.text;
        found.functions.set(name, node);
        found.exports.set(name, name);
      }
      if (exported(node) && is.isVariableStatement(node)) {
        for (const one of node.declarationList.declarations) if (is.isIdentifier(one.name)) found.exports.set(one.name.text, one.name.text);
      }
    }
    return found;
  }

  type Found = { file: string; body: Node };

  /** The function a name stands for in a file, followed through imports. */
  function local(file: string, name: string): Found | undefined {
    const body = module(file).functions.get(name);
    if (body) return { file, body };
    const from = module(file).imports.get(name);
    return from && exportedAs(from.file, from.name);
  }

  function exportedAs(file: string, name: string): Found | undefined {
    const to = module(file).exports.get(name);
    if (to === undefined) return undefined;
    return typeof to === 'string' ? local(file, to) : exportedAs(to.file, to.name);
  }

  return { module, local, public: exportedAs };
}

/** Whether a branch is how a request fails: it returns, and its condition or its answer says 400 or more. */
function failureBranch(branch: Node, condition?: Node): boolean {
  const returns: Node[] = [];
  const find = (node: Node) => {
    if (isFunction(node)) return;
    if (is.isReturnStatement(node)) returns.push(node);
    children(node).forEach(find);
  };
  find(branch);
  const atLeast400 = (node: Node | undefined, from = 400) => Boolean(node && is.isNumericLiteral(node) && Number(node.text) >= from);
  const asks = condition && some(condition, node => is.isBinaryExpression(node) && /status(?:Code)?$/.test(node.left.getText())
    && (node.operatorToken.kind === SyntaxKind.GreaterThanEqualsToken && atLeast400(node.right)
      || node.operatorToken.kind === SyntaxKind.GreaterThanToken && atLeast400(node.right, 399)));
  return returns.length > 0 && (Boolean(asks) || returns.some(one => some(one, node => is.isPropertyAssignment(node) && node.name.getText() === 'status' && atLeast400(node.initializer))));
}

/** Whether calling the function at `entry` can report a failure. `screen`: an effect is where a crash is told. */
function reports(code: ReturnType<typeof reader>, entry: { file: string; body: Node }, senders: Set<string>, screen: boolean): boolean {
  const seen = new Set<string>();
  // `failing`: whether this node only runs, or is told, when something went wrong. With `any`, every
  // node counts: the question is then only whether the function sends at all.
  function walk(file: string, node: Node, failing: boolean, any: boolean): boolean {
    const follow = (name: string, here: boolean) => {
      const to = code.local(file, name);
      if (!to) return false;
      const key = `${to.file}:${to.body.pos}:${here}:${any}`;
      if (seen.has(key)) return false;
      seen.add(key);
      // Called on a failure path, it need only send; called elsewhere, its own failure path must.
      return walk(to.file, to.body, false, any || here);
    };
    const name = called(node);
    if (senders.has(name)) return failing || any;
    if (name && !name.startsWith('.') && follow(name, failing)) return true;
    if (is.isCatchClause(node)) return walk(file, node.block, true, any);
    if (is.isIfStatement(node)) {
      return walk(file, node.expression, failing, any)
        || walk(file, node.thenStatement, failing || failureBranch(node.thenStatement, node.expression), any)
        || Boolean(node.elseStatement && walk(file, node.elseStatement, failing || failureBranch(node.elseStatement), any));
    }
    if (is.isCallExpression(node) && (name === '.catch' || screen && /^use(?:Layout)?Effect$/.test(name))) {
      const handler = node.arguments[0];
      if (handler && is.isIdentifier(handler) && follow(handler.text, true)) return true;
      return walk(file, node.expression, failing, any) || node.arguments.some(one => walk(file, one, true, any));
    }
    // A function only declared here runs where it is called, and is followed from there.
    const declared = (child: Node) => is.isFunctionDeclaration(child)
      || is.isVariableDeclaration(child) && Boolean(child.initializer && isFunction(child.initializer));
    return children(node).some(child => !declared(child) && walk(file, child, failing, any));
  }
  return walk(entry.file, entry.body, false, false);
}

/** The line numbers of catches that neither report nor say why not. */
function silentIn(source: SourceFile): number[] {
  const text = source.text;
  const found: number[] = [];
  const handles = (node: Node) => is.isThrowStatement(node) || /^(?:report\w*|\.report|failed|captureApplicationError|recordRecipeEvent|sendAxiomEvent)$/.test(called(node))
    // `failed.current?.(thrown)`
    || is.isCallExpression(node) && node.expression.getText(source) === 'failed.current';
  const look = (at: number, handler: Node | undefined) => {
    const lineStart = text.lastIndexOf('\n', at) + 1;
    const written = text.slice(text.lastIndexOf('\n', lineStart - 2) + 1, handler?.end ?? at);
    const passed = handler && is.isIdentifier(handler) && /^(?:failed|report\w*)$/.test(handler.text);
    if (!passed && !SAID.test(written) && !(handler && some(handler, handles))) found.push(text.slice(0, at).split('\n').length);
  };
  const visit = (node: Node) => {
    if (is.isCatchClause(node)) look(node.getStart(source), node.block);
    if (is.isCallExpression(node) && called(node) === '.catch') {
      look((node.expression as unknown as { name: Node }).name.getStart(source), node.arguments[0]);
    }
    children(node).forEach(visit);
  };
  visit(source);
  return found.sort((a, b) => a - b);
}

export const silentCatches = (text: string) => parsing(parse => silentIn(parse('/source.tsx', text)));

/** What breaks the rule, one line each. */
export function problems(root: string, exempt = { routes: EXEMPT_ROUTES, pages: EXEMPT_PAGES }): string[] {
  return parsing(parse => {
    const code = reader(parse);
    const app = join(root, 'app');
    const name = (file: string) => relative(root, file).replaceAll('\\', '/');
    const found: string[] = [];

    for (const file of files(app)) {
      const path = name(file);
      if (/\/route\.\w+$/.test(path) && !exempt.routes[path]) {
        const handlers = [...code.module(file).exports.keys()].filter(method => METHODS.has(method)).map(method => code.public(file, method));
        if (!handlers.some(handler => handler && reports(code, handler, SERVER_SENDERS, false))) {
          found.push(`${path}: no failure path of the route records to Axiom or Sentry. Record in the catch or the error answer, or add it to EXEMPT_ROUTES with the reason.`);
        }
      }
      if (/\/page\.\w+$/.test(path) && !exempt.pages[path]) {
        let folder = dirname(file);
        let screen: string | undefined;
        while (!screen && folder !== root) {
          screen = ['error.tsx', 'error.jsx', 'error.js'].map(end => join(folder, end)).find(existsSync);
          folder = dirname(folder);
        }
        const shown = screen && code.public(screen, 'default');
        if (!shown || !reports(code, shown, SCREEN_SENDERS, true)) {
          found.push(`${path}: a crash of this page is told to nobody. Give its folder an error.tsx that reports in its effect, or add it to EXEMPT_PAGES with the reason.`);
        }
      }
      for (const line of silentIn(parse(file, readFileSync(file, 'utf8')))) {
        found.push(`${path}:${line}: this catch reports nothing. Report the failure (lib/report-recipe-event.ts), or write \`// unreported: <reason>\`.`);
      }
    }
    for (const path of [...Object.keys(exempt.routes), ...Object.keys(exempt.pages)]) {
      if (!existsSync(join(root, path))) found.push(`${path}: exempt, but there is no such file.`);
    }
    return found;
  });
}
