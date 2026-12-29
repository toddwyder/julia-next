// Gives folders their owner's rights back. A test that takes them away and is stopped leaves
// folders nothing can list or remove until then.
import { chmodSync, lstatSync, readdirSync } from 'node:fs';

/** A folder whose mode was changed, and what it was. */
export type Opened = [folder: string | Buffer, mode: number];

/** Every folder at or under `path` that is ours, on the same disk. Links are not followed. */
export function openFolders(path: string | Buffer, opened: Opened[] = [], device?: number) {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info?.isDirectory() || info.uid !== process.getuid!() || info.dev !== (device ?? info.dev)) return;
  if ((info.mode & 0o700) !== 0o700) {
    chmodSync(path, (info.mode & 0o7777) | 0o700);
    opened.push([path, info.mode & 0o7777]);
  }
  for (const name of readdirSync(path, { encoding: 'buffer' })) openFolders(Buffer.concat([Buffer.from(path), Buffer.from('/'), name]), opened, info.dev);
}

/** Puts the modes back, the deepest first, so that each is still reachable. What is gone is skipped. */
export function shutFolders(opened: Opened[]) {
  for (const [folder, mode] of opened.toReversed()) {
    if (lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) chmodSync(folder, mode);
  }
}
