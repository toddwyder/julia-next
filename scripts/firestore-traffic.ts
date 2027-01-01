// What one browser asks Firestore and when the answers come, for scripts/sync-timing.ts (JUL-513).
// Times, status and connection only: never an address, a header or a body, which carry the sign-in
// token.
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
