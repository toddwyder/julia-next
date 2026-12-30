// Writes the Chrome extension that sends a recipe page to Julia, as the file Settings offers.
//
//   node scripts/pack-extension.ts            public/send-to-julia.zip, for the live site
//
// Run it after changing chrome-extension/ or `READ_PAGE`; scripts/pack-extension.test.ts fails
// until then. What the browser reads off a page is `READ_PAGE`, shared with the bookmark button.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32 } from 'node:zlib';

import { READ_PAGE } from '../lib/web-clipper.ts';
import { LIVE } from './card-run-plan.ts';

const root = resolve(import.meta.dirname, '..');
export const ZIP = join(root, 'public/send-to-julia.zip');

/** The extension's files by name, for the Julia at `address`. */
export function extensionFiles(address: string = LIVE): Record<string, Buffer> {
  const { origin, protocol, hostname } = new URL(address);
  const source = (name: string) => readFileSync(join(root, 'chrome-extension', name), 'utf8');
  return {
    'manifest.json': Buffer.from(source('manifest.json').replace('JULIA_PAGES', `${protocol}//${hostname}/recipes/import*`)),
    'background.js': Buffer.from(source('background.js').replace('JULIA_ADDRESS', origin)),
    'julia.js': Buffer.from(source('julia.js')),
    'read-page.js': Buffer.from(`(${READ_PAGE})();\n`),
    'icon.png': readFileSync(join(root, 'app/icon.png')),
  };
}

/** A zip of files stored as they are, the same bytes every time for the same files. */
export function zip(files: Record<string, Buffer>): Buffer {
  const JAN_1_1980 = 0x21;
  const parts: Buffer[] = [];
  const listing: Buffer[] = [];
  let offset = 0;
  for (const [name, data] of Object.entries(files)) {
    // Version needed, flags, method, time, date, checksum, both sizes, name length, extra length.
    const about = Buffer.alloc(26);
    about.writeUInt16LE(20, 0);
    about.writeUInt16LE(JAN_1_1980, 8);
    about.writeUInt32LE(crc32(data), 10);
    about.writeUInt32LE(data.length, 14);
    about.writeUInt32LE(data.length, 18);
    about.writeUInt16LE(name.length, 22);
    const entry = Buffer.concat([Buffer.from('PK\x03\x04'), about, Buffer.from(name), data]);
    const place = Buffer.alloc(14);
    place.writeUInt32LE(offset, 10);
    listing.push(Buffer.concat([Buffer.from('PK\x01\x02'), Buffer.from([20, 0]), about, place, Buffer.from(name)]));
    parts.push(entry);
    offset += entry.length;
  }
  const directory = Buffer.concat(listing);
  const end = Buffer.alloc(18);
  end.writeUInt16LE(parts.length, 4);
  end.writeUInt16LE(parts.length, 6);
  end.writeUInt32LE(directory.length, 8);
  end.writeUInt32LE(offset, 12);
  return Buffer.concat([...parts, directory, Buffer.from('PK\x05\x06'), end]);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  writeFileSync(ZIP, zip(extensionFiles()));
  console.log(`Wrote ${ZIP}`);
}
