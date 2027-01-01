import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const entryPoints = ['AGENTS.md', 'CLAUDE.md', 'CODING_STANDARDS.md'];

const FILE_EXTENSIONS = new Set([
  'cfg', 'cjs', 'conf', 'css', 'csv', 'env', 'example', 'gif', 'gitattributes', 'gitignore', 'gz',
  'html', 'ini', 'jpeg', 'jpg', 'js', 'json', 'jsx', 'log', 'md', 'mjs', 'mov', 'mp4',
  'nvmrc', 'patch', 'pdf', 'png', 'ps1', 'py', 'rules', 'sh', 'svg', 'tar', 'tla', 'toml', 'ts',
  'tsv', 'tsx', 'ttf', 'txt', 'webm', 'webmanifest', 'webp', 'woff', 'woff2', 'xml', 'yaml', 'yml',
  'zip',
]);

// Commands pnpm itself provides; anything else after `pnpm` (or `pnpm run`) is a package.json script.
const PNPM_COMMANDS = new Set([
  'add', 'approve-builds', 'audit', 'bin', 'config', 'create', 'dedupe', 'deploy', 'dlx', 'doctor',
  'env', 'exec', 'fetch', 'help', 'i', 'ignored-builds', 'import', 'info', 'init', 'install',
  'licenses', 'link', 'list', 'ls', 'outdated', 'pack', 'patch', 'patch-commit', 'prune', 'publish',
  'rebuild', 'remove', 'rm', 'root', 'search', 'server', 'server-status', 'setup', 'store', 'un',
  'uninstall', 'unlink', 'up', 'update', 'upgrade', 'view', 'why', 'worker',
]);

type AgentFile = { source: string; kind: 'entry' | 'skill' | 'feature'; skillRoot: string };

function agentReadFiles(root: string): AgentFile[] {
  const files: AgentFile[] = entryPoints.map(file => ({ source: resolve(root, file), kind: 'entry', skillRoot: root }));
  const visit = (directory: string) => {
    if (!existsSync(directory)) return;
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const path = resolve(directory, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.name === 'SKILL.md') {
        files.push({ source: path, kind: 'skill', skillRoot: directory });
        const features = resolve(directory, 'features');
        if (existsSync(features)) {
          for (const feature of readdirSync(features, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
            if (feature.isFile() && feature.name.endsWith('.md')) {
              files.push({ source: resolve(features, feature.name), kind: 'feature', skillRoot: directory });
            }
          }
        }
      }
    }
  };
  visit(resolve(root, '.agents/skills'));
  visit(resolve(root, '.claude/skills'));
  return files;
}

function headingIds(text: string): string[] {
  const counts = new Map<string, number>();
  return text.split('\n').filter(line => /^#{1,6} /.test(line)).map(line => {
    const slug = line.replace(/^#+\s+/, '').replace(/\s+#+\s*$/, '').toLowerCase()
      .replace(/[^\p{L}\p{N}\p{M}_\-\s]/gu, '').replace(/\s/g, '-');
    const count = counts.get(slug) ?? 0;
    counts.set(slug, count + 1);
    return count ? `${slug}-${count}` : slug;
  });
}

function reportFailure(label: string, message: string, failures: string[], reported: Set<string>): void {
  if (reported.has(label)) return;
  reported.add(label);
  failures.push(`${label} ${message}`);
}

function looksLikeBacktickedPath(token: string): boolean {
  if (!token || /\s/.test(token)) return false;
  if (/[<>*?{}]/.test(token) || token.includes('$')) return false;
  if (/^(?:[~@#]|\/)/.test(token) || token.includes('://')) return false;
  if (token.endsWith('/')) return true;
  const base = token.slice(token.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  if (dot < 0) return false;
  const extension = base.slice(dot + 1);
  if (!extension) return false;
  if (dot === 0 && base.indexOf('.', 1) === -1) return FILE_EXTENSIONS.has(extension.toLowerCase());
  if (!/^[A-Za-z][\w-]*$/.test(extension)) return false;
  return token.includes('/') || FILE_EXTENSIONS.has(extension.toLowerCase());
}

function isGitIgnored(root: string, candidate: string, trailingSlash: boolean): boolean {
  const path = relative(root, candidate).replaceAll('\\', '/');
  if (!path || path.startsWith('..')) return false;
  const pathspec = trailingSlash && !path.endsWith('/') ? `${path}/` : path;
  return spawnSync('git', ['check-ignore', '-q', '--no-index', pathspec], { cwd: root, stdio: 'ignore' }).status === 0;
}

function candidatePaths(root: string, agentFile: AgentFile, token: string): string[] {
  const bases = [dirname(agentFile.source), agentFile.skillRoot, root];
  return [...new Set(bases.map(base => resolve(base, token)))];
}

function displayCandidate(root: string, candidate: string, token: string): string {
  const path = relative(root, candidate).replaceAll('\\', '/');
  return token.endsWith('/') && !path.endsWith('/') ? `${path}/` : path;
}

function checkPath(root: string, agentFile: AgentFile, file: string, lineNumber: number, token: string, failures: string[], reported: Set<string>): void {
  const candidates = candidatePaths(root, agentFile, token);
  if (candidates.some(candidate => existsSync(candidate))) return;
  if (candidates.some(candidate => isGitIgnored(root, candidate, token.endsWith('/')))) return;
  const label = `${file}:${lineNumber}: ${token}`;
  const restore = candidates.map(candidate => displayCandidate(root, candidate, token)).join(' or ');
  reportFailure(label, `does not exist; fix the reference or restore ${restore}`, failures, reported);
}

function packageScripts(root: string): Set<string> {
  try {
    const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as { scripts?: Record<string, string> };
    return new Set(Object.keys(manifest.scripts ?? {}));
  } catch {
    return new Set();
  }
}

function cleanToken(raw: string): string {
  return raw.replace(/^["'(]+/, '').replace(/[)"'.,;]+$/, '');
}

function checkCommands(line: string, file: string, lineNumber: number, scripts: Set<string>, failures: string[], reported: Set<string>): void {
  for (const match of line.matchAll(/(?<![\w./-])(npm|pnpm)\s+/g)) {
    const manager = match[1];
    const after = line.slice(match.index + match[0].length);
    const segment = after.split(/&&|\|\||[;|]|\s#/)[0];
    const tokens = segment.split(/\s+/).map(cleanToken).filter(Boolean);
    let index = 0;
    while (index < tokens.length && tokens[index].startsWith('-')) index += 1;
    const command = tokens[index];
    if (!command) continue;
    const rest = tokens.slice(index + 1);
    if (manager === 'npm') {
      const script = command === 'run' ? rest.find(token => !token.startsWith('-')) : undefined;
      const shown = ['npm', command, ...(script ? [script] : [])].join(' ');
      const message = script && !scripts.has(script)
        ? `uses npm, and \`${script}\` is not a script in package.json; this repository installs and runs scripts with pnpm`
        : 'uses npm; this repository installs and runs scripts with pnpm';
      reportFailure(`${file}:${lineNumber}: ${shown}`, message, failures, reported);
      continue;
    }
    if (command === 'run') {
      const script = rest.find(token => !token.startsWith('-'));
      if (!script) {
        reportFailure(`${file}:${lineNumber}: pnpm run`, 'names no script to run; add the script name', failures, reported);
      } else if (!scripts.has(script)) {
        reportFailure(`${file}:${lineNumber}: pnpm run ${script}`, `names script \`${script}\`, which is not in package.json`, failures, reported);
      }
      continue;
    }
    if (PNPM_COMMANDS.has(command) || scripts.has(command)) continue;
    reportFailure(`${file}:${lineNumber}: pnpm ${command}`, `names script \`${command}\`, which is not in package.json`, failures, reported);
  }
}

export function checkAgentLinks(root = process.cwd()): string[] {
  const failures: string[] = [];
  const reported = new Set<string>();
  const scripts = packageScripts(root);
  for (const agentFile of agentReadFiles(root)) {
    const source = agentFile.source;
    const file = relative(root, source).replaceAll('\\', '/');
    if (!existsSync(source)) {
      failures.push(`${file}:1: missing entry point; restore ${file}`);
      continue;
    }
    const instructions = agentFile.kind === 'skill' || agentFile.kind === 'feature';
    const lines = readFileSync(source, 'utf8').split('\n');
    let inFence = false;
    for (const [index, line] of lines.entries()) {
      if (/^\s*```/.test(line)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) {
        if (instructions) checkCommands(line, file, index + 1, scripts, failures, reported);
        continue;
      }
      const isSkill = file.endsWith('/SKILL.md');
      const references = [...line.replace(/`[^`]*`/g, '').matchAll(/\[[^\]]*\]\(([^\s)]+)\)/g)]
        .map(match => ({ destination: match[1], bases: [dirname(source)] }));
      for (const match of line.matchAll(/^@([^\s]+)$/g)) references.push({ destination: match[1], bases: [dirname(source)] });
      const prose = line.replace(/\[[^\]]*\]\([^)]*\)/g, '').replace(/\b[\w+.-]+:\/\/\S+/g, '');
      for (const match of prose.matchAll(/(?<![\w:/\\])(?:\.?[\w@-]+\/)+[\w@.-]*/g)) {
        const destination = match[0].replace(/\.$/, '');
        if (destination.startsWith('node_modules/') || line.slice(match.index + match[0].length).startsWith('<')) continue;
        const isEntryPoint = entryPoints.includes(file);
        const isRepositoryPath = /^(?:\.agents|\.claude)\/skills\/.+\/SKILL\.md$/.test(destination);
        const isSkillResource = /^(?:references|playbooks)\//.test(destination)
          || /^scripts\/.+\.[a-z][\w-]*$/i.test(destination);
        if (!isEntryPoint && !isRepositoryPath && !(isSkill && isSkillResource)) continue;
        const bases = isSkill && isSkillResource ? [dirname(source), root] : [root];
        if (destination.endsWith('/') || /\.[a-z][\w-]*$/i.test(destination)) references.push({ destination, bases });
      }
      for (const { destination, bases } of references) {
        if (/^[\w+.-]+:/.test(destination)) continue;
        const [path, fragment] = destination.split('#');
        const targets = path
          ? [...new Set(bases.map(base => resolve(base, decodeURIComponent(path))))]
          : [source];
        const target = targets.find(existsSync);
        const label = `${file}:${index + 1}: ${destination}`;
        if (!target) reportFailure(label, `does not exist; fix the reference or restore ${targets.map(candidate => relative(root, candidate)).join(' or ')}`, failures, reported);
        else if (fragment && !headingIds(readFileSync(target, 'utf8')).includes(decodeURIComponent(fragment))) {
          reportFailure(label, `has no matching heading; link to a current heading in ${relative(root, target)}`, failures, reported);
        }
      }
      if (instructions) {
        const inlineCode = [...line.matchAll(/`([^`]+)`/g)].map(match => match[1]);
        for (const span of inlineCode) {
          checkCommands(span, file, index + 1, scripts, failures, reported);
          if (looksLikeBacktickedPath(span)) checkPath(root, agentFile, file, index + 1, span, failures, reported);
        }
      }
    }
  }
  return failures;
}

export function main(root = resolve(process.argv[2] ?? '.')): void {
  const failures = checkAgentLinks(root);
  if (failures.length) {
    console.error(failures.join('\n'));
    process.exitCode = 1;
  } else console.log('Agent-read file destinations exist, commands exist and heading links resolve.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
