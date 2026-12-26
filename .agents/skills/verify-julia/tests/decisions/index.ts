// The owner's product decisions, as tests. Each test in this folder is named with the owner's
// own sentence. A failing test here means ask the owner whether the sentence changed; never edit
// a decision test to make it pass.
//
// `pnpm decisions` runs this file, which prints every sentence from the test titles themselves.
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Every way to write a test that a runner would pick up: test(, test.skip(, it(.
const CALL = /(?<![\w.$])(test|it)(?:\.(only|skip|fixme|fail|todo))?\s*\(\s*/g;
const LITERAL = /^(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/;
// A sentence starts with a capital and ends with a full stop.
const SENTENCE = /^[A-Z].*\.$/;

export type Decisions = { files: { file: string; sentences: string[] }[]; problems: string[] };

export function readDecisions(folder: string = import.meta.dirname): Decisions {
  const files: Decisions['files'] = [];
  const problems: string[] = [];
  const seen = new Map<string, string>();
  for (const file of readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter(name => /\.[cm]?[jt]sx?$/.test(name) && name !== 'index.ts').sort()) {
    const source = readFileSync(join(folder, file), 'utf8').replace(/^\s*(?:\/\/|\/?\*).*$/gm, '');
    const sentences: string[] = [];
    for (const call of source.matchAll(CALL)) {
      const [written, , modifier] = call;
      const title = LITERAL.exec(source.slice(call.index + written.length))?.[2].replace(/\\(.)/g, '$1');
      if (modifier) problems.push(`${file}: ${title ?? written.trim()} is marked ${modifier}; a decision always runs`);
      if (title === undefined || title.includes('${') || !SENTENCE.test(title)) {
        problems.push(`${file}: a test is not named with a sentence: ${title ?? source.slice(call.index, call.index + 60).split('\n')[0]}`);
        continue;
      }
      const first = seen.get(title);
      if (first) problems.push(`${file}: "${title}" is already the name of a test in ${first}`);
      seen.set(title, file);
      sentences.push(title);
    }
    if (sentences.length) files.push({ file, sentences });
  }
  return { files, problems };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { files, problems } = readDecisions(process.argv[2]);
  for (const { file, sentences } of files) console.log([file, ...sentences.map(sentence => `  ${sentence}`)].join('\n'));
  if (problems.length) {
    console.error(problems.join('\n'));
    process.exitCode = 1;
  }
}
