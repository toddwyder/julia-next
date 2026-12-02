#!/usr/bin/env node
// Turns one e2e run report into the evidence document on a Linear card: the address, the
// commit that address served, the command that produced the run, and each feature with its
// pictures. One document per card, rewritten in place on later runs.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';

const LINEAR_ENDPOINT = 'https://api.linear.app/graphql';
const DEFAULT_REPORT = '.e2e/report.json';
const DEFAULT_COMMAND = 'npx e2e run';
const MAX_FILE_SLUG_CHARS = 40;
const MAX_TITLE_SLUG_CHARS = 32;
const RESULT_DIGEST_CHARS = 16;

const USAGE = `Turns one e2e run report into the evidence document on a Linear card.

  node .agents/skills/verify-julia/evidence.mjs --card JUL-438 --url <address> \\
    [--report ${DEFAULT_REPORT}] [--proof <dir>] [--command <cmd>] [--title <title>] [--dry-run]

  --card     Linear issue identifier the document is attached to
  --url      The address the run drove; its /api/health names the commit it served
  --report   The run's report-1 document. Default: ${DEFAULT_REPORT}
  --proof    Directory to keep a copy of the document and the upload record in
  --command  The command that produced the run. Default: '${DEFAULT_COMMAND}'
  --title    Document title override. Default: '<card> e2e evidence' — the title is how a
             later run finds the card's one document, so a real run keeps it
  --dry-run  Print the document and the upload plan, change nothing in Linear

Reads LINEAR_API_KEY from the environment and sends it as the Authorization header as it is.
Pictures go up through Linear's file upload and are inlined; recordings cannot play in a
document, so they go up the same way and are attached to the card as links.`;

class UsageError extends Error {}

main().catch(error => {
  process.stderr.write(`${error instanceof UsageError ? '' : 'evidence: '}${error.message}\n`);
  process.exit(error instanceof UsageError ? 2 : 1);
});

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const projectRoot = process.cwd();
  const reportPath = resolve(projectRoot, options.report);
  const report = readReport(reportPath);
  const served = await servedVersion(options.url);
  const features = groupFeatures(report.run?.results ?? [], reportPath);
  const assets = collectAssets(features);
  const title = options.title ?? `${options.card} e2e evidence`;
  const apiKey = options.dryRun ? process.env.LINEAR_API_KEY?.trim() : requireApiKey();

  if (options.dryRun) {
    await printDryRun({ options, report, served, features, assets, title, reportPath, apiKey });
    return;
  }

  const issue = await fetchIssue(apiKey, options.card);
  const uploads = await uploadAssets(apiKey, assets);
  const urls = new Map(uploads.map(upload => [upload.file, upload.assetUrl]));
  const markdown = renderDocument({
    options,
    report,
    served,
    features,
    assetUrl: asset => urls.get(asset.file),
    reportPath,
  });
  const document = await writeDocument(apiKey, issue, title, markdown);
  const attachments = await attachRecordings(apiKey, issue, uploads);
  keepProof(options.proof, { markdown, document, uploads, attachments, title });

  process.stdout.write(`${document.created ? 'Created' : 'Updated'} ${document.url}\n`);
  for (const upload of uploads.filter(upload => upload.kind === 'screenshot')) {
    process.stdout.write(`image    ${upload.name}  ${upload.assetUrl}\n`);
  }
  for (const attachment of attachments) {
    process.stdout.write(`recording ${attachment.name}  ${attachment.url}${attachment.attached ? '' : '  (already attached)'}\n`);
  }
}

function parseArgs(argv) {
  const options = {
    card: null,
    url: null,
    report: DEFAULT_REPORT,
    proof: null,
    title: null,
    command: DEFAULT_COMMAND,
    dryRun: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = () => {
      const next = argv[index + 1];
      if (next === undefined || next.startsWith('--')) throw new UsageError(`${flag} needs a value.\n\n${USAGE}`);
      index += 1;
      return next;
    };
    if (flag === '--card') options.card = value();
    else if (flag === '--url') options.url = value();
    else if (flag === '--report') options.report = value();
    else if (flag === '--proof') options.proof = value();
    else if (flag === '--title') options.title = value();
    else if (flag === '--command') options.command = value();
    else if (flag === '--dry-run') options.dryRun = true;
    else if (flag === '--help' || flag === '-h') {
      process.stdout.write(`${USAGE}\n`);
      process.exit(0);
    } else throw new UsageError(`Unknown flag ${flag}.\n\n${USAGE}`);
  }
  if (!options.card) throw new UsageError(`--card is required.\n\n${USAGE}`);
  if (!options.url) throw new UsageError(`--url is required.\n\n${USAGE}`);
  return options;
}

function requireApiKey() {
  const apiKey = process.env.LINEAR_API_KEY?.trim();
  if (!apiKey) throw new Error('LINEAR_API_KEY is not set, so nothing can be written to Linear.');
  return apiKey;
}

function readReport(reportPath) {
  if (!existsSync(reportPath)) {
    throw new Error(
      `No e2e report at ${reportPath}. \`${DEFAULT_COMMAND}\` writes one at <output>/report.json, ` +
        `.e2e/report.json by default; pass that path with --report if the run wrote it elsewhere.`,
    );
  }
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  if (report?.schemaVersion !== 'report-1') {
    throw new Error(`${reportPath} is not a report-1 document (schemaVersion ${JSON.stringify(report?.schemaVersion)}).`);
  }
  return report;
}

async function servedVersion(address) {
  const health = new URL('/api/health', address);
  let response;
  try {
    response = await fetch(health, { signal: AbortSignal.timeout(30_000) });
  } catch (error) {
    throw new Error(`${health.href} did not answer (${error.message}), so the commit the address served is unknown.`);
  }
  const text = await response.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  if (!response.ok || body === null) {
    throw new Error(`${health.href} answered ${response.status} with ${JSON.stringify(text.slice(0, 200))}, not a JSON health body.`);
  }
  const commit = typeof body.commit === 'string' && body.commit !== '' ? body.commit : null;
  return { href: health.href, status: response.status, reportedStatus: body.status ?? null, commit };
}

function groupFeatures(results, reportPath) {
  const resultsRoot = join(reportPath, '..', 'results');
  const features = new Map();
  for (const result of results) {
    const name = result.titlePath?.[0] ?? 'untitled';
    if (!features.has(name)) features.set(name, { name, results: [] });
    features.get(name).results.push(result);
  }
  return [...features.values()].map(feature => ({
    ...feature,
    tests: feature.results.length,
    passes: feature.results.filter(endedGreen).length,
    repeats: feature.results.filter(result => (result.attempts ?? []).length > 1).length,
    resultsRoot,
  }));
}

// A test counted as a pass when its last attempt passed, so a flaky one that ended green is one.
function endedGreen(result) {
  const attempts = result.attempts ?? [];
  return attempts.length > 0 && attempts[attempts.length - 1].status === 'passed';
}

// One entry per file, so a picture is uploaded once however many sections name it.
function collectAssets(features) {
  const assets = new Map();
  for (const feature of features) {
    for (const result of feature.results) {
      for (const asset of resultAssets(feature, result)) {
        if (!assets.has(asset.file)) assets.set(asset.file, asset);
      }
    }
  }
  return [...assets.values()];
}

function resultAssets(feature, result) {
  const assets = [];
  const seen = new Set();
  for (const [position, attempt] of (result.attempts ?? []).entries()) {
    const attemptNumber = Number.isInteger(attempt.index) ? attempt.index + 1 : position + 1;
    for (const artifact of attempt.artifacts ?? []) {
      if (artifact.kind !== 'screenshot' && artifact.kind !== 'video') continue;
      const file = artifact.path === undefined ? undefined : resolveArtifact(artifact.path, feature.resultsRoot);
      if (file === undefined) {
        if (artifact.path !== undefined) process.stderr.write(`evidence: no file at ${artifact.path}\n`);
        continue;
      }
      if (seen.has(file)) continue;
      seen.add(file);
      assets.push(makeAsset({ file, kind: artifact.kind, feature, result, attemptNumber }));
    }
  }
  // A report can carry no screenshot path for an attempt (an older report, or a store that kept
  // the bytes elsewhere). The attempt's own directory still holds them.
  const screenshots = assets.filter(asset => asset.kind === 'screenshot');
  if (screenshots.length === 0) {
    for (const file of attemptScreenshots(feature, result)) {
      if (seen.has(file)) continue;
      seen.add(file);
      assets.push(makeAsset({ file, kind: 'screenshot', feature, result, attemptNumber: attemptNumberFor(file) }));
    }
  }
  return assets;
}

function makeAsset({ file, kind, feature, result, attemptNumber }) {
  const extension = extname(file).toLowerCase();
  return {
    file,
    kind,
    attemptNumber,
    contentType: contentTypeFor(extension),
    name: uploadName({ feature, result, attemptNumber, file }),
    size: statSync(file).size,
  };
}

function contentTypeFor(extension) {
  if (extension === '.png') return 'image/png';
  if (extension === '.jpg' || extension === '.jpeg') return 'image/jpeg';
  if (extension === '.webm') return 'video/webm';
  if (extension === '.mp4') return 'video/mp4';
  if (extension === '.mov') return 'video/quicktime';
  return 'application/octet-stream';
}

function uploadName({ feature, result, attemptNumber, file }) {
  const base = basename(file).replace(/\.[^.]+$/, '');
  const parts = [slug(feature.name), slug(result.titlePath.slice(1).join('-') || result.titlePath[0]), `attempt-${attemptNumber}`, slug(base)]
    .filter(part => part !== '');
  return `${parts.join('-').slice(0, 150)}${extname(file).toLowerCase()}`;
}

function slug(value) {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// Artifact paths are relative to the report's results directory, but older reports and stores
// have written them from the project root, so every plausible base is tried.
function resolveArtifact(artifactPath, resultsRoot) {
  const candidates = [
    artifactPath,
    join(resultsRoot, artifactPath),
    join(resultsRoot, '..', artifactPath),
    join(resultsRoot, '..', '..', artifactPath),
  ];
  for (const candidate of candidates) {
    const file = resolve(candidate);
    if (existsSync(file) && statSync(file).isFile()) return file;
  }
  return undefined;
}

function attemptScreenshots(feature, result) {
  const directory = resultDirectory(result, feature.resultsRoot);
  if (directory === undefined) return [];
  const files = [];
  for (const name of sorted(readdirSync(directory))) {
    if (!/^attempt-\d+$/.test(name)) continue;
    const screenshots = join(directory, name, 'screenshots');
    if (!existsSync(screenshots)) continue;
    for (const shot of sorted(readdirSync(screenshots))) {
      if (/\.(png|jpe?g)$/i.test(shot)) files.push(join(screenshots, shot));
    }
  }
  return files;
}

function attemptNumberFor(file) {
  return Number(/attempt-(\d+)/.exec(file)?.[1] ?? 1);
}

function resultDirectory(result, resultsRoot) {
  if (!existsSync(resultsRoot)) return undefined;
  const directories = readdirSync(resultsRoot).filter(name => statSync(join(resultsRoot, name)).isDirectory());
  const segment = resultSegment(result);
  if (directories.includes(segment)) return join(resultsRoot, segment);
  const digest = String(result.id ?? '').slice(0, RESULT_DIGEST_CHARS);
  const matches = directories.filter(name => digest !== '' && name.endsWith(`-${digest}`));
  return matches.length === 1 ? join(resultsRoot, matches[0]) : undefined;
}

// The name e2e gives a result on disk, computed the way the runner computes it.
function resultSegment(result) {
  const file = basename(result.file ?? '')
    .replace(/(\.e2e)?\.[cm]?[jt]sx?$/u, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_FILE_SLUG_CHARS);
  const words = (result.titlePath ?? [])
    .join(' ')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(word => word !== '');
  if (words[0] === file) words.shift();
  let title = words[0]?.slice(0, MAX_TITLE_SLUG_CHARS) ?? '';
  for (const word of words.slice(1)) {
    if (title.length + 1 + word.length > MAX_TITLE_SLUG_CHARS) break;
    title = `${title}-${word}`;
  }
  return [file, title, String(result.id ?? '').slice(0, RESULT_DIGEST_CHARS)].filter(part => part !== '').join('-');
}

const sorted = names => [...names].sort();

function renderDocument({ options, report, served, features, assetUrl, reportPath }) {
  const run = report.run ?? {};
  const commit = served.commit === null ? 'not reported by this host' : `\`${served.commit}\``;
  const facts = [
    `- Address: ${options.url}`,
    `- Commit served: ${commit}`,
    `- Health: ${served.href} answered ${served.status}${served.reportedStatus === null ? '' : ` with \`status: ${served.reportedStatus}\``}`,
    `- Command: \`${options.command}\``,
    `- Report: \`${basename(reportPath)}\``,
  ].join('\n');
  const runLine = [
    `- Run: \`${run.id ?? 'unknown'}\``,
    `status \`${run.status ?? 'unknown'}\``,
    `exit code ${run.exitCode ?? 'unknown'}`,
    run.startedAt === undefined ? null : `started ${run.startedAt}`,
    run.durationMs === undefined ? null : `took ${seconds(run.durationMs)}`,
  ]
    .filter(part => part !== null)
    .join(', ');
  const table = featureTable(features);

  const build = ['## Build', '', facts, runLine, '', '### Features', '', table].join('\n');
  const verifier = [
    '## Verifier',
    '',
    facts,
    runLine,
    '',
    '### Features',
    '',
    table,
    '',
    ...features.map(feature => featureEvidence(feature, assetUrl)),
  ].join('\n');
  return `${build}\n\n${verifier}\n`;
}

function seconds(durationMs) {
  return `${(durationMs / 1000).toFixed(1)}s`;
}

function featureTable(features) {
  const rows = features.map(
    feature => `| ${cell(feature.name)} | ${feature.tests} | ${feature.passes} | ${feature.repeats} |`,
  );
  return ['| Feature | Tests | Passes | Repeats |', '| --- | --- | --- | --- |', ...rows].join('\n');
}

const cell = value => String(value).replace(/\|/g, '\\|');

function featureEvidence(feature, assetUrl) {
  const lines = [`### ${cell(feature.name)}`, ''];
  for (const result of feature.results) {
    const attempts = result.attempts ?? [];
    const passed = attempts.filter(attempt => attempt.status === 'passed').length;
    const tags = (result.tags ?? []).map(tag => `\`${tag}\``).join(' ');
    lines.push(
      `- ${cell(result.titlePath.slice(1).join(' › ') || result.titlePath[0])}: status \`${result.status}\`, ` +
        `attempts ${attempts.length} (${passed} passed)${tags === '' ? '' : `, tags ${tags}`}` +
        `${result.skip?.cause === undefined ? '' : `, skipped: ${result.skip.cause} — ${cell(result.skip.reason)}`}`,
    );
  }
  const assets = feature.results.flatMap(result => resultAssets(feature, result));
  const pictures = assets.filter(asset => asset.kind === 'screenshot');
  const recordings = assets.filter(asset => asset.kind === 'video');
  if (pictures.length > 0) {
    lines.push('');
    for (const asset of pictures) lines.push(`![${asset.name}](${assetUrl(asset)})`, '');
  }
  if (recordings.length > 0) {
    lines.push(`Recordings: ${recordings.map(asset => `[${asset.name}](${assetUrl(asset)})`).join(', ')}`, '');
  }
  lines.push('');
  return lines.join('\n');
}

async function graphql(apiKey, query, variables) {
  const response = await fetch(LINEAR_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: apiKey },
    body: JSON.stringify({ query, variables }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || body?.errors !== undefined) {
    throw new Error(`Linear API ${response.status}: ${JSON.stringify(body?.errors ?? body).slice(0, 2000)}`);
  }
  return body.data;
}

const ISSUE_QUERY = `query($id: String!) {
  issue(id: $id) {
    id identifier title
    documents(first: 50) { nodes { id title url } }
    attachments(first: 100) { nodes { id title url } }
  }
}`;

async function fetchIssue(apiKey, card) {
  const data = await graphql(apiKey, ISSUE_QUERY, { id: card });
  if (!data.issue) throw new Error(`Linear has no issue ${card}.`);
  return data.issue;
}

async function uploadAssets(apiKey, assets) {
  const uploads = [];
  for (const asset of assets) uploads.push({ ...asset, assetUrl: await uploadAsset(apiKey, asset) });
  return uploads;
}

const FILE_UPLOAD = `mutation($contentType: String!, $filename: String!, $size: Int!) {
  fileUpload(contentType: $contentType, filename: $filename, size: $size) {
    uploadFile { uploadUrl assetUrl headers { key value } }
  }
}`;

async function uploadAsset(apiKey, asset) {
  const bytes = readFileSync(asset.file);
  const data = await graphql(apiKey, FILE_UPLOAD, {
    contentType: asset.contentType,
    filename: asset.name,
    size: bytes.byteLength,
  });
  const upload = data.fileUpload?.uploadFile;
  if (!upload?.uploadUrl || !upload?.assetUrl) throw new Error(`Linear returned no upload for ${asset.name}.`);
  // The signed URL covers content-type, so it goes on the PUT with the headers Linear returned.
  const headers = { 'content-type': asset.contentType };
  for (const header of upload.headers ?? []) headers[header.key] = header.value;
  const response = await fetch(upload.uploadUrl, { method: 'PUT', headers, body: bytes });
  if (!response.ok) {
    throw new Error(`Uploading ${asset.name} failed: ${response.status} ${(await response.text()).slice(0, 500)}`);
  }
  return upload.assetUrl;
}

const DOCUMENT_CREATE = `mutation($input: DocumentCreateInput!) {
  documentCreate(input: $input) { document { id title url } }
}`;

const DOCUMENT_UPDATE = `mutation($id: String!, $input: DocumentUpdateInput!) {
  documentUpdate(id: $id, input: $input) { document { id title url } }
}`;

async function writeDocument(apiKey, issue, title, content) {
  const existing = (issue.documents?.nodes ?? []).find(document => document.title === title);
  if (existing) {
    const data = await graphql(apiKey, DOCUMENT_UPDATE, { id: existing.id, input: { title, content } });
    return { ...data.documentUpdate.document, created: false };
  }
  const data = await graphql(apiKey, DOCUMENT_CREATE, { input: { title, content, issueId: issue.id } });
  return { ...data.documentCreate.document, created: true };
}

const ATTACHMENT_CREATE = `mutation($input: AttachmentCreateInput!) {
  attachmentCreate(input: $input) { attachment { id title url } }
}`;

// A document cannot play a recording, so each one is attached to the card as a link. A title
// that is already on the card is left alone, so reruns add no duplicates.
async function attachRecordings(apiKey, issue, uploads) {
  const attached = [];
  const titles = new Set((issue.attachments?.nodes ?? []).map(attachment => attachment.title));
  for (const upload of uploads.filter(upload => upload.kind === 'video')) {
    const title = `${issue.identifier} e2e recording ${upload.name}`;
    if (titles.has(title)) {
      attached.push({ name: upload.name, url: upload.assetUrl, attached: false });
      continue;
    }
    await graphql(apiKey, ATTACHMENT_CREATE, { input: { issueId: issue.id, title, url: upload.assetUrl } });
    titles.add(title);
    attached.push({ name: upload.name, url: upload.assetUrl, attached: true });
  }
  return attached;
}

function keepProof(proof, record) {
  if (!proof) return;
  const directory = resolve(proof);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'evidence.md'), record.markdown);
  writeFileSync(
    join(directory, 'uploads.json'),
    `${JSON.stringify(
      {
        title: record.title,
        document: record.document,
        uploads: record.uploads.map(({ file, name, kind, contentType, size, assetUrl }) => ({ file, name, kind, contentType, size, assetUrl })),
        attachments: record.attachments,
      },
      null,
      2,
    )}\n`,
  );
}

async function printDryRun({ options, report, served, features, assets, title, reportPath, apiKey }) {
  const markdown = renderDocument({
    options,
    report,
    served,
    features,
    assetUrl: asset => `pending-upload://${asset.name}`,
    reportPath,
  });
  const lines = [
    '# dry run — nothing in Linear changed',
    '',
    `Card: ${options.card}`,
    `Document title: ${title}`,
    `Address: ${options.url}`,
    `Commit served: ${served.commit ?? 'not reported by this host'}`,
    `Report: ${reportPath}`,
    '',
    '## Upload plan',
    '',
  ];
  for (const asset of assets) {
    lines.push(`${asset.kind.padEnd(10)} ${String(asset.size).padStart(9)}  ${asset.contentType.padEnd(12)} ${asset.file} -> ${asset.name}`);
  }
  const pictures = assets.filter(asset => asset.kind === 'screenshot').length;
  lines.push('', `${pictures} image(s), ${assets.length - pictures} recording(s), each uploaded once.`, '');
  lines.push('## Linear plan', '');
  if (apiKey === undefined) lines.push('LINEAR_API_KEY is not set, so the card and its documents were not read.');
  else {
    try {
      lines.push(...(await issuePlan(apiKey, options.card, title)));
    } catch (error) {
      lines.push(`lookup failed: ${error.message}`);
    }
  }
  lines.push('', '## Document', '', markdown);
  process.stdout.write(`${lines.join('\n')}\n`);
}

async function issuePlan(apiKey, card, title) {
  const issue = await fetchIssue(apiKey, card);
  const existing = (issue.documents?.nodes ?? []).find(document => document.title === title);
  return existing === undefined
    ? [`create document "${title}" on ${issue.identifier}: no document with that title is attached yet`]
    : [`update document "${title}" at ${existing.url}`];
}
