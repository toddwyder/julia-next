// node-gyp streams Node's headers into tar, a call that only some tar majors accept.
// A tar override that reaches it breaks re2's source build, which no other check runs.
// The headers come from a local stand-in mirror, so this needs no network.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

function installedNodeGyp(): string {
  let from = createRequire(import.meta.url);
  for (const name of ['firebase-tools', 'superstatic', 're2']) from = createRequire(from.resolve(`${name}/package.json`));
  return join(dirname(from.resolve('node-gyp/package.json')), 'bin', 'node-gyp.js');
}

test('node-gyp installs Node headers into an empty cache', async t => {
  const work = mkdtempSync(join(tmpdir(), 'node-gyp-headers-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const version = process.versions.node;
  const include = join(work, `node-v${version}`, 'include', 'node');
  mkdirSync(include, { recursive: true });
  writeFileSync(join(include, 'node.h'), '// stand-in header\n');
  const name = `node-v${version}-headers.tar.gz`;
  execFileSync('tar', ['-czf', name, `node-v${version}`], { cwd: work });
  const headers = readFileSync(join(work, name));
  const shasums = `${createHash('sha256').update(headers).digest('hex')}  ${name}\n`;

  const server = createServer((request, response) => {
    if (request.url === `/v${version}/${name}`) response.end(headers);
    else if (request.url === `/v${version}/SHASUMS256.txt`) response.end(shasums);
    else response.writeHead(404).end();
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());

  const cache = join(work, 'cache');
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^npm_|_proxy$/i.test(key)) delete env[key];
  await promisify(execFile)(process.execPath, [
    installedNodeGyp(), 'install', `--target=${version}`, `--devdir=${cache}`,
    `--dist-url=http://127.0.0.1:${(server.address() as AddressInfo).port}`,
  ], { env, timeout: 60_000 });

  assert.ok(existsSync(join(cache, version, 'include', 'node', 'node.h')));
});
