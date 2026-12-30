// Whether an address itself serves a commit (JUL-511): what `/api/health` says, from that host alone.

/** Whether what `/api/health` answered says it is that commit. */
export function servesCommit(health: string, sha: string): boolean {
  try {
    return JSON.parse(health).commit === sha;
  } catch {
    return false;
  }
}

/** Whether that host itself answers with that commit. A redirect is not followed. */
export async function servesDirectly(origin: string, sha: string): Promise<boolean> {
  const health = await fetch(`${origin}/api/health`, { redirect: 'manual', signal: AbortSignal.timeout(30_000) }).catch(() => null);
  return health?.status === 200 && servesCommit(await health.text(), sha);
}
