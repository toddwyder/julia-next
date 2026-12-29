// Gives folders their owner's rights back. A test that takes them away and is stopped leaves
// folders nothing can list or remove until then.
import { chmodSync, lstatSync, readdirSync } from 'node:fs';

/** Every folder at or under `path` that is ours, on the same disk. Links are not followed. */
export function openFolders(path: string | Buffer, device?: number) {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info?.isDirectory() || info.uid !== process.getuid!() || info.dev !== (device ?? info.dev)) return;
  if ((info.mode & 0o700) !== 0o700) chmodSync(path, (info.mode & 0o7777) | 0o700);
  for (const name of readdirSync(path, { encoding: 'buffer' })) openFolders(Buffer.concat([Buffer.from(path), Buffer.from('/'), name]), info.dev);
}
