// The copies of the household's backup on GitHub, for `pnpm -s backup-copy` and `pnpm observe`.
//
// The branch holds one commit with no parent: every file that is kept, and in the commit's message
// when the newest of them was backed up. A send builds the next commit from what the branch holds
// now, never from the folder on this server, and moves the branch only if it still points at the
// commit that was read. The message also names that commit's tree, so that a change made by hand,
// by anyone who can write there, is known and stops the next send.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';

import { expired } from './backup-format.ts';

export const REPOSITORY = 'toddwyder-machine/julia-backups';
export const BRANCH = 'main';
/** The daily backups kept, beside the four weekly ones: what `pnpm -s backup --keep 7` keeps. */
const KEPT_DAYS = 7;
/** The backup's own file names: the day, then the run of that day from the second on. */
export const DAILY = /^julia-(\d{4}-\d{2}-\d{2})(?:-(\d+))?\.json$/;
/** A day and two hours: a daily run that starts late, or the 25-hour day in autumn, is not a missed one. */
export const STALE_AFTER = 26 * 3_600_000;

/** `refused` is a safety rule saying no; `failed` is something that did not work. */
export class Stopped extends Error {
  readonly outcome: 'refused' | 'failed';
  constructor(outcome: 'refused' | 'failed', message: string) {
    super(message);
    this.outcome = outcome;
  }
}

export type GitHub = { token: string; fetchImpl?: typeof fetch };
export type Place = { repository: string; branch: string };

export async function githubToken(): Promise<string> {
  const { stdout } = await promisify(execFile)('gh', ['auth', 'token'], { timeout: 30_000 });
  return stdout.trim();
}

async function api<Answer>(github: GitHub, what: string, path: string, body?: unknown): Promise<Answer> {
  let response: Response;
  try {
    response = await (github.fetchImpl ?? fetch)(`https://api.github.com/${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      // A renamed or moved repository is not the one that was named.
      redirect: 'manual',
      headers: { authorization: `Bearer ${github.token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(120_000),
    });
  } catch {
    throw new Stopped('failed', `GitHub could not be reached to ${what}`);
  }
  // Only the status: an answer can quote what was sent.
  if (response.status !== 200 && response.status !== 201) throw new Stopped('failed', `GitHub answered ${response.status} when asked to ${what}`);
  return await response.json().catch(() => { throw new Stopped('failed', `GitHub's answer could not be read when asked to ${what}`); }) as Answer;
}

/** Git's own name for a file's contents. */
export const blobSha = (content: Buffer) => createHash('sha1').update(`blob ${content.length}\0`).update(content).digest('hex');

type Entry = { path: string; mode: string; type: string; sha: string };
export type Held = { commit: string; files: Entry[]; newest: string | undefined; byHand: boolean };

/** What the branch holds now. Throws unless all of it could be read. */
export async function readHeld(github: GitHub, { repository, branch }: Place): Promise<Held> {
  const what = 'read the copies it holds';
  const ref = await api<{ object: { sha: string } }>(github, what, `repos/${repository}/git/ref/heads/${branch}`);
  const commit = await api<{ message: string; tree: { sha: string }; parents: unknown[] }>(github, what, `repos/${repository}/git/commits/${ref.object.sha}`);
  const tree = await api<{ tree: Entry[]; truncated: boolean }>(github, what, `repos/${repository}/git/trees/${commit.tree.sha}`);
  if (tree.truncated !== false || tree.tree.some(entry => entry.type !== 'blob')) throw new Stopped('failed', 'The copies on GitHub could not all be listed');
  // A new repository has one commit of its own and no copy in it.
  const unused = commit.parents.length === 0 && !tree.tree.some(entry => DAILY.test(entry.path));
  const ours = commit.parents.length === 0 && commit.message.split('\n').includes(`tree=${commit.tree.sha}`);
  return { commit: ref.object.sha, files: tree.tree, newest: /^newest=(\S+)$/m.exec(commit.message)?.[1], byHand: !ours && !unused };
}

/**
 * The repository's id, only if GitHub says now that it is private and is the one named. Every other
 * answer, and no answer, is a refusal.
 */
export async function confirmPrivate(github: GitHub, { repository }: Place): Promise<string> {
  let answer: { full_name?: unknown; private?: unknown; visibility?: unknown; node_id?: unknown };
  try {
    answer = await api(github, 'say whether the repository is private', `repos/${repository}`);
  } catch (thrown) {
    throw new Stopped('refused', `${repository} was not confirmed private: ${(thrown as Error).message}`);
  }
  if (answer.private !== true || answer.visibility !== 'private' || String(answer.full_name).toLowerCase() !== repository.toLowerCase() || typeof answer.node_id !== 'string') {
    throw new Stopped('refused', `${repository} was not confirmed private`);
  }
  return answer.node_id;
}

/** The name the copy takes: its own, or the day's next free one if another file has it. */
function nameFor(files: Entry[], name: string, sha: string): string {
  const day = DAILY.exec(name)![1];
  for (let run = 1, candidate = name; ; run += 1, candidate = run === 1 ? `julia-${day}.json` : `julia-${day}-${run}.json`) {
    const there = files.find(entry => entry.path === candidate);
    if (!there || there.sha === sha) return candidate;
  }
}

/** Puts `content` on the branch as `name`, and returns the name it took. */
export async function send(github: GitHub, place: Place, { name, content, capturedAt }: { name: string; content: Buffer; capturedAt: string }, acceptHandChange = false): Promise<string> {
  const { repository, branch } = place;
  const held = await readHeld(github, place);
  // The last thing asked before anything is sent, and asked even when nothing has to be.
  const repositoryId = await confirmPrivate(github, place);
  if (held.byHand && !acceptHandChange) throw new Stopped('refused', `${repository} was changed by hand, so nothing was sent. scripts/backup-copy.ts says what to do`);
  const sha = blobSha(content);
  const taken = nameFor(held.files, name, sha);
  // Already there: an older file sent again changes nothing.
  if (!held.byHand && held.files.some(entry => entry.path === taken)) return taken;
  const blob = await api<{ sha: string }>(github, 'take the copy', `repos/${repository}/git/blobs`, { content: content.toString('base64'), encoding: 'base64' });
  if (blob.sha !== sha) throw new Stopped('failed', 'What GitHub received is not the file that was sent');
  const all = [...held.files.filter(entry => entry.path !== taken), { path: taken, mode: '100644', type: 'blob', sha }];
  const dropped = new Set(expired(all.map(entry => entry.path), KEPT_DAYS));
  const tree = all.filter(entry => !dropped.has(entry.path)).map(({ path, mode, type, sha }) => ({ path, mode, type, sha }));
  const made = await api<{ sha: string }>(github, 'list the copies', `repos/${repository}/git/trees`, { tree });
  const newest = held.newest && held.newest > capturedAt ? held.newest : capturedAt;
  const commit = await api<{ sha: string }>(github, 'record the copy', `repos/${repository}/git/commits`, { message: `Julia's recipe backups\n\nnewest=${newest}\ntree=${made.sha}`, tree: made.sha, parents: [] });
  // Moves the branch only from the commit that was read, so another send in between loses nothing.
  const moved = await api<{ errors?: unknown }>(github, 'move the branch', 'graphql', {
    query: 'mutation($input: UpdateRefsInput!) { updateRefs(input: $input) { clientMutationId } }',
    variables: { input: { repositoryId, refUpdates: [{ name: `refs/heads/${branch}`, beforeOid: held.commit, afterOid: commit.sha, force: true }] } },
  });
  if (moved.errors) throw new Stopped('failed', 'GitHub did not move the branch: it may have changed since it was read');
  const after = await readHeld(github, place);
  if (!after.files.some(entry => entry.path === taken && entry.sha === sha)) throw new Stopped('failed', 'The copy is not on the branch after it was sent');
  return taken;
}

/** The named copy, or the one backed up last, exactly as GitHub holds it. */
export async function fetchCopy(github: GitHub, place: Place, name?: string): Promise<{ name: string; content: Buffer }> {
  const { files } = await readHeld(github, place);
  const order = ({ path }: Entry) => path.replace(DAILY, (_, day, run = 1) => `${day} ${String(run).padStart(4, '0')}`);
  const inOrder = files.filter(entry => DAILY.test(entry.path)).toSorted((a, b) => (order(a) < order(b) ? -1 : 1));
  const entry = name ? files.find(file => file.path === name) : inOrder.at(-1);
  if (!entry) throw new Stopped('failed', name ? `GitHub holds no ${name}` : 'GitHub holds no copy');
  const blob = await api<{ content: string }>(github, 'give the copy back', `repos/${place.repository}/git/blobs/${entry.sha}`);
  const content = Buffer.from(blob.content, 'base64');
  if (blobSha(content) !== entry.sha) throw new Stopped('failed', 'What came back is not what GitHub holds');
  return { name: entry.path, content };
}

/** What `pnpm observe` says about the newest copy. It reads GitHub, so a send that never ran shows. */
export function describeCopy(held: Pick<Held, 'newest' | 'byHand'>, now = Date.now()): string {
  const head = `Backup copy on GitHub (${REPOSITORY}):`;
  if (held.byHand) return `${head} CHANGED BY HAND, so no copy is being sent (scripts/backup-copy.ts)`;
  if (!held.newest) return `${head} STALE, there is none`;
  const hours = Math.floor((now - Date.parse(held.newest)) / 3_600_000);
  const stale = !(now - Date.parse(held.newest) <= STALE_AFTER);
  return `${head} ${stale ? 'STALE, ' : ''}the newest was backed up ${held.newest}, ${hours} hours ago${stale ? '. Run pnpm -s backup, then pnpm -s backup-copy' : ''}`;
}
