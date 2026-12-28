// Opens again the folders a stopped test left shut, which nothing can list or remove until then.
import { chmodSync, lstatSync, readdirSync } from 'node:fs';

/** Every folder at or under `path` that is ours gets its owner's rights back. Links are not followed. */
export function openFolders(path: string | Buffer) {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info?.isDirectory() || info.uid !== process.getuid!()) return;
  if ((info.mode & 0o700) !== 0o700) chmodSync(path, (info.mode & 0o777) | 0o700);
  for (const name of readdirSync(path, { encoding: 'buffer' })) openFolders(Buffer.concat([Buffer.from(path), Buffer.from('/'), name]));
}
