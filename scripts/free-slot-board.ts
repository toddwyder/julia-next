// The approved cards in Linear and the open pull requests on GitHub.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { linearAuthorization } from './linear-access.ts';
import { headProblems, type Pull } from './may-auto-merge.ts';
import type { Card, Pr } from './free-slot-plan.ts';

/** A card Todd approved sits in this column, in the order it is to be built. */
const APPROVED = 'Ready';

async function linear<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  const response = await fetch('https://api.linear.app/graphql', {
    method: 'POST', signal: AbortSignal.timeout(20_000),
    headers: { 'content-type': 'application/json', authorization: await linearAuthorization() },
    body: JSON.stringify({ query, variables }),
  });
  const answer = await response.json().catch(() => null) as { data?: T; errors?: unknown } | null;
  if (!response.ok || !answer?.data || answer.errors) throw new Error(`Linear answered ${response.status} and no data`);
  return answer.data;
}

type Node = {
  identifier: string; title: string; sortOrder: number; updatedAt: string; labels: { nodes: { name: string }[] };
  inverseRelations: { nodes: { type: string; issue: { identifier: string; state: { type: string } } }[] };
  attachments: { nodes: { url: string; metadata: { status?: string } | null }[] };
};

export function cardFrom(node: Node): Card {
  const pulls = node.attachments.nodes.filter(attachment => /github\.com\/[^/]+\/[^/]+\/pull\/\d+/.test(attachment.url));
  return {
    id: node.identifier, title: node.title, order: node.sortOrder, mark: node.updatedAt,
    labels: node.labels.nodes.map(label => label.name),
    waitsFor: node.inverseRelations.nodes
      .filter(relation => relation.type === 'blocks' && !['completed', 'canceled', 'duplicate'].includes(relation.issue.state.type))
      .map(relation => relation.issue.identifier),
    openPr: pulls.some(pull => !['merged', 'closed'].includes(pull.metadata?.status ?? '')),
    mergedPr: pulls.some(pull => pull.metadata?.status === 'merged'),
  };
}

export async function readCards(): Promise<Card[]> {
  const data = await linear<{ issues: { nodes: Node[]; pageInfo: { hasNextPage: boolean } } }>(
    `query($state: String!) { issues(first: 50, filter: { team: { key: { eq: "JUL" } }, state: { name: { eq: $state } } }) {
      nodes { identifier title sortOrder updatedAt labels { nodes { name } }
        inverseRelations { nodes { type issue { identifier state { type } } } } attachments { nodes { url metadata } } }
      pageInfo { hasNextPage } } }`, { state: APPROVED });
  if (data.issues.pageInfo.hasNextPage) throw new Error(`Linear has more than 50 cards in ${APPROVED}`);
  return data.issues.nodes.map(cardFrom);
}

/** Puts the reason on the card, where Todd can read it. */
export async function commentOnCard(card: string, why: string): Promise<void> {
  const data = await linear<{ commentCreate: { success: boolean } }>(
    'mutation($issueId: String!, $body: String!) { commentCreate(input: { issueId: $issueId, body: $body }) { success } }',
    { issueId: card, body: `## Not started yet\n\n${why}` });
  if (!data.commentCreate.success) throw new Error(`Linear did not take the comment on ${card}`);
}

type View = {
  number: number; title: string; headRefName: string; headRefOid: string; isDraft: boolean; mergeable: string;
  author: { is_bot?: boolean }; comments: { body: string; createdAt: string; authorAssociation: string }[];
  statusCheckRollup: { state?: string; conclusion?: string }[];
};

/** What a pull request waits for, or nothing when it waits for no one. */
export function prJob(view: View): Pr | null {
  if (view.isDraft || view.author.is_bot || /do not merge/i.test(view.title)) return null;
  const problems = headProblems({
    files: [], title: view.title, headRefName: view.headRefName, headRefOid: view.headRefOid,
    comments: view.comments.map(comment => ({ ...comment, association: comment.authorAssociation })),
  } as unknown as Pull);
  const broken = view.mergeable === 'CONFLICTING'
    || view.statusCheckRollup.some(check => ['FAILURE', 'ERROR', 'TIMED_OUT'].includes(check.conclusion ?? check.state ?? ''));
  const job = broken || problems.some(problem => problem.includes('asks for fixes')) ? 'fix' : problems.length ? 'review' : null;
  return job && { number: view.number, title: view.title, head: view.headRefOid, job };
}

export async function readPrs(cwd: string): Promise<Pr[]> {
  const { stdout } = await promisify(execFile)('gh', ['pr', 'list', '--state', 'open', '--limit', '30', '--json',
    'number,title,headRefName,headRefOid,isDraft,mergeable,author,comments,statusCheckRollup'], { cwd, timeout: 30_000, maxBuffer: 32 * 1024 * 1024 });
  return (JSON.parse(stdout) as View[]).flatMap(view => prJob(view) ?? []);
}
