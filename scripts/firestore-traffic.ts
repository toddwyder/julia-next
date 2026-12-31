// What one browser asks Firestore and when the answers come, for scripts/sync-timing.ts (JUL-513).
// Times, status and connection only: never an address, a header or a body, which carry the sign-in
// token. `separateRead` asks the list once by a plain request of its own, as a guard beside the
// app's listener would.
import type { Page } from 'playwright';

export type Asked = {
  what: string;
  /** All times are this server's clock, in milliseconds. */
  sent: number; answered?: number; firstByte?: number; lastByte?: number; ended?: number; failed?: string;
  status?: number; protocol?: string;
  /** The browser's number for the connection that answered; requests with the same one shared it. */
  connection?: number; reused?: boolean;
};

/** A name for a request that says nothing of its address but the call and, on a channel, its mode. */
export function named(method: string, address: string): string {
  const url = new URL(address);
  const rpc = /\/google\.firestore\.v1\.Firestore\/(\w+)\/channel/.exec(url.pathname)?.[1];
  if (!rpc) return `${/:(\w+)$/.exec(url.pathname)?.[1] ?? 'other'} ${method}`;
  const mode = ['CI', 'TO', 'TYPE'].filter(key => url.searchParams.has(key)).map(key => ` ${key}=${url.searchParams.get(key)}`).join('');
  return `${rpc} ${method}${url.searchParams.has('SID') ? '' : ' (opening)'}${mode}`;
}

/** Records every request the page makes to `origin` from here on, and returns them in order. */
export async function recordFirestore(page: Page, origin: string): Promise<Asked[]> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  const all: Asked[] = [];
  const open = new Map<string, Asked>();
  const on = (requestId: string, note: (asked: Asked, at: number) => void) => {
    const asked = open.get(requestId);
    if (asked) note(asked, Date.now());
  };
  cdp.on('Network.requestWillBeSent', ({ requestId, request }) => {
    if (new URL(request.url).origin !== origin) return;
    const asked = { what: named(request.method, request.url), sent: Date.now() };
    open.set(requestId, asked);
    all.push(asked);
  });
  cdp.on('Network.responseReceived', ({ requestId, response }) => on(requestId, (asked, at) => Object.assign(asked, {
    answered: at, status: response.status, protocol: response.protocol, connection: response.connectionId, reused: response.connectionReused,
  })));
  cdp.on('Network.dataReceived', ({ requestId }) => on(requestId, (asked, at) => { asked.firstByte ??= at; asked.lastByte = at; }));
  cdp.on('Network.loadingFinished', ({ requestId }) => on(requestId, (asked, at) => { asked.ended = at; }));
  cdp.on('Network.loadingFailed', ({ requestId, errorText }) => on(requestId, (asked, at) => { asked.ended = at; asked.failed = errorText; }));
  return all;
}

export type Read = { sent: number; took: number; status: number | null; found: boolean; failed?: string };

/**
 * From inside the page, asks Firestore's REST address for the items of `collection` added after
 * `since`, with `token`, and says whether `item` is among them.
 */
export async function separateRead(page: Page, { documents, apiKey, token, collection, since, item }:
  { documents: string; apiKey: string; token: string; collection: string; since: string; item: string }): Promise<Read> {
  return page.evaluate(async ({ address, token, query, item }) => {
    const sent = Date.now();
    try {
      // text/plain, as firebase/firestore/lite sends it.
      const response = await fetch(address, {
        method: 'POST', headers: { 'Content-Type': 'text/plain', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ structuredQuery: query }), signal: AbortSignal.timeout(60_000),
      });
      const answer = await response.json() as { document?: { fields?: { name?: { stringValue?: string } } } }[];
      return { sent, took: Date.now() - sent, status: response.status, found: response.ok && answer.some(one => one.document?.fields?.name?.stringValue === item) };
    } catch (error) {
      // unreported: recorded with the round
      return { sent, took: Date.now() - sent, status: null, found: false, failed: error instanceof Error ? error.name : 'unknown' };
    }
  }, {
    address: `${documents}:runQuery?key=${encodeURIComponent(apiKey)}`, token, item,
    query: { from: [{ collectionId: collection }], where: { fieldFilter: { field: { fieldPath: 'createdAt' }, op: 'GREATER_THAN', value: { stringValue: since } } } },
  });
}
