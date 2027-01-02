// The calls to GitHub for the copies of the household's backup, for `pnpm -s backup-copy` and `pnpm observe`.
//
// A copy is the backup file packed with gzip. GitHub's "Create a blob" answers 422, "your input was
// too large to process", to a file over about 41 MB (measured 2 January 2027; the 100 MB of its
// "Repository limits" page is for git push), and packed a backup is under a tenth of its size.
//
// The branch holds one commit with no parent: every file that is kept, and in the commit's message
// when the newest of them was backed up. A send builds the next commit from what the branch holds
// now, never from the folder on this server, and moves the branch only if it still points at the
// commit that was read. The message also names that commit's tree, so that a change made by hand,
// by anyone who can write there, is known and stops the next send.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { gunzipSync, gzipSync } from 'node:zlib';

import { commitMessage, heldBy, latestName, listedWhole, nameFor, nextFiles, privateId, type Commit, type Entry, type Held, type Place } from './backup-copy-plan.ts';

/** `refused` is a safety rule saying no; `failed` is something that did not work. */
export class Stopped extends Error {
  readonly outcome: 'refused' | 'failed';
  readonly looks?: number;
  constructor(outcome: 'refused' | 'failed', message: string, looks?: number) {
    super(message);
    this.outcome = outcome;
    this.looks = looks;
  }
}

export type GitHub = { token: string };

export async function githubToken(): Promise<string> {
  const { stdout } = await promisify(execFile)('gh', ['auth', 'token'], { timeout: 30_000 });
  return stdout.trim();
}

async function api<Answer>(github: GitHub, what: string, path: string, body?: unknown): Promise<Answer> {
  let response: Response;
  try {
    response = await fetch(`https://api.github.com/${path}`, {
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

/** What the branch holds now. Throws unless all of it could be read. */
export async function readHeld(github: GitHub, { repository, branch }: Place): Promise<Held> {
  const what = 'read the copies it holds';
  const ref = await api<{ object: { sha: string } }>(github, what, `repos/${repository}/git/ref/heads/${branch}`);
  const commit = await api<Commit>(github, what, `repos/${repository}/git/commits/${ref.object.sha}`);
  const tree = await api<{ tree: Entry[]; truncated: boolean }>(github, what, `repos/${repository}/git/trees/${commit.tree.sha}`);
  if (!listedWhole(tree)) throw new Stopped('failed', 'The copies on GitHub could not all be listed');
  return heldBy(ref.object.sha, commit, tree.tree);
}

/**
 * The repository's id, only if GitHub says now that it is private and is the one named. Every other
 * answer, and no answer, is a refusal.
 */
export async function confirmPrivate(github: GitHub, { repository }: Place): Promise<string> {
  let answer: unknown;
  try {
    answer = await api(github, 'say whether the repository is private', `repos/${repository}`);
  } catch (thrown) {
    throw new Stopped('refused', `${repository} was not confirmed private: ${(thrown as Error).message}`);
  }
  const id = privateId(answer, repository);
  if (!id) throw new Stopped('refused', `${repository} was not confirmed private`);
  return id;
}

// Straight after a move GitHub can still answer with the old branch, so one look does not decide.
const WAITS_BETWEEN_LOOKS = [1_000, 2_000, 4_000, 6_000, 7_000];

/** Looks until `there` says yes or the waits run out, and says how many looks that took. */
export async function lookAgain(there: () => Promise<boolean>, pause = (ms: number) => new Promise<unknown>(done => setTimeout(done, ms))): Promise<{ looks: number; found: boolean }> {
  for (let looks = 1; ; looks += 1) {
    const found = await there();
    const wait = WAITS_BETWEEN_LOOKS[looks - 1];
    if (found || wait === undefined) return { looks, found };
    await pause(wait);
  }
}

/** Puts `content` on the branch, packed, as `name` with `.gz`, and returns the name it took, with the looks a send needed. */
export async function send(github: GitHub, place: Place, { name, content, capturedAt }: { name: string; content: Buffer; capturedAt: string }, acceptHandChange = false): Promise<{ name: string; looks?: number }> {
  const { repository, branch } = place;
  const held = await readHeld(github, place);
  // The last thing asked before anything is sent, and asked even when nothing has to be.
  const repositoryId = await confirmPrivate(github, place);
  if (held.byHand && !acceptHandChange) throw new Stopped('refused', `${repository} was changed by hand, so nothing was sent. scripts/backup-copy.ts says what to do`);
  const packed = gzipSync(content);
  const packedSha = blobSha(packed);
  const taken = nameFor(held.files, name, { packed: packedSha, plain: blobSha(content) });
  const there = held.files.find(entry => entry.path === taken);
  // Already there: an older file sent again changes nothing.
  if (!held.byHand && there) return { name: taken };
  // A copy that is there stays as it is, plain or packed, when a branch changed by hand is taken over.
  const sha = there?.sha ?? packedSha;
  if (!there) {
    const blob = await api<{ sha: string }>(github, 'take the copy', `repos/${repository}/git/blobs`, { content: packed.toString('base64'), encoding: 'base64' });
    if (blob.sha !== sha) throw new Stopped('failed', 'What GitHub received is not the file that was sent');
  }
  const tree = nextFiles(held.files, taken, sha);
  const made = await api<{ sha: string }>(github, 'list the copies', `repos/${repository}/git/trees`, { tree });
  const commit = await api<{ sha: string }>(github, 'record the copy', `repos/${repository}/git/commits`, { message: commitMessage(held, capturedAt, made.sha), tree: made.sha, parents: [] });
  // Moves the branch only from the commit that was read, so another send in between loses nothing.
  const moved = await api<{ errors?: unknown }>(github, 'move the branch', 'graphql', {
    query: 'mutation($input: UpdateRefsInput!) { updateRefs(input: $input) { clientMutationId } }',
    variables: { input: { repositoryId, refUpdates: [{ name: `refs/heads/${branch}`, beforeOid: held.commit, afterOid: commit.sha, force: true }] } },
  });
  if (moved.errors) throw new Stopped('failed', 'GitHub did not move the branch: it may have changed since it was read');
  const { looks, found } = await lookAgain(async () => (await readHeld(github, place)).files.some(entry => entry.path === taken && entry.sha === sha));
  if (!found) throw new Stopped('failed', 'The copy is not on the branch after it was sent', looks);
  return { name: taken, looks };
}

/** The named copy, or the one backed up last, as the backup file it was made from. */
export async function fetchCopy(github: GitHub, place: Place, name?: string): Promise<{ name: string; content: Buffer }> {
  const { files } = await readHeld(github, place);
  const wanted = name ?? latestName(files.map(file => file.path));
  const entry = files.find(file => file.path === wanted);
  if (!entry) throw new Stopped('failed', name ? `GitHub holds no ${name}` : 'GitHub holds no copy');
  const blob = await api<{ content: string }>(github, 'give the copy back', `repos/${place.repository}/git/blobs/${entry.sha}`);
  const content = Buffer.from(blob.content, 'base64');
  if (blobSha(content) !== entry.sha) throw new Stopped('failed', 'What came back is not what GitHub holds');
  return { name: entry.path, content: entry.path.endsWith('.gz') ? gunzipSync(content) : content };
}
