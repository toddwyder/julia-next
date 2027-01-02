// Scratch that `pnpm clean-server` does not look at stays on the server until a person is asked
// about it. This says where a script or skill puts scratch anywhere else.
import { isAgentTempName } from './clean-server-plan.ts';

/** The folders under `~/.local/state`: scratch, and what is kept on purpose. */
const STATE_FOLDERS = ['julia-scratch', 'julia-backups', 'julia-proof', 'julia-disk', 'julia-secrets', 'julia-triage', 'julia-keep', 'julia-free-slot', 'julia-goals'];

const HOW = 'put scratch in scratchDir (scripts/scratch-dir.mjs), or name it julia-* in the temp folder, so that `pnpm clean-server` removes it';

/** What is wrong with each line of one file, or nothing. */
export function scratchProblems(file: string, text: string): string[] {
  return text.split('\n').flatMap((line, at) => {
    const names: (string | undefined)[] = [];
    // A folder or file made in the temp folder: its name is what follows.
    for (const [, name] of line.matchAll(/tmpdir\(\)\)?\s*,\s*(?:['"`]([^'"`$]*)|PREFIX\b)/g)) names.push(name ?? 'julia-');
    const bare = (line.match(/\btmpdir\(\)/g)?.length ?? 0) > names.length;
    for (const [, name] of line.matchAll(/(?<![\w.}-])\/tmp\/([A-Za-z0-9_][\w.*<>-]*)/g)) if (!name.startsWith('claude-')) names.push(name.replace('<n>', '1'));
    for (const [, name] of line.matchAll(/['"`]\/tmp['"`]\s*,\s*['"`]([^'"`]*)/g)) names.push(name);
    const shell = /\bmktemp\b/.test(line) && !/julia-|jul\d+-review\./.test(line);
    const state = [...line.matchAll(/\.local(?:\/|['"], *['"])state(?:\/|['"], *['"])([\w-]+)/g)].map(match => match[1]);
    const wrong = bare || shell || names.some(name => !isAgentTempName(name!)) || state.some(name => !STATE_FOLDERS.includes(name));
    return wrong ? [`${file}:${at + 1}: ${HOW}: ${line.trim()}`] : [];
  });
}
