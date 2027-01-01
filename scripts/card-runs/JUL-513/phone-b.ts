// The second phone of JUL-513's card run: a Chrome of its own, with its own profile on disk. The test
// browser's automation keeps every tab "visible", so it is let go while this phone is behind another
// tab: the tabs are switched and the page is asked over Chrome's own debugging address.
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';

const sleep = (ms: number) => new Promise(done => setTimeout(done, ms));
type Target = { id: string; type: string; url: string; webSocketDebuggerUrl: string };

/** One command on a debugging socket. */
function command(address: string, method: string, params: object = {}): Promise<any> {
  return new Promise((done, fail) => {
    const socket = new WebSocket(address);
    const timer = setTimeout(() => { socket.close(); fail(new Error(`no answer to ${method}`)); }, 30_000);
    socket.onopen = () => socket.send(JSON.stringify({ id: 1, method, params }));
    socket.onerror = () => fail(new Error(`${method} could not be sent`));
    socket.onmessage = event => {
      const said = JSON.parse(String(event.data));
      if (said.id !== 1) return;
      clearTimeout(timer);
      socket.close();
      done(said.result);
    };
  });
}

export async function phoneB() {
  const profile = await mkdtemp(join(tmpdir(), 'julia-513-b-'));
  let chrome: ChildProcess | undefined;
  let connected: Browser | undefined;
  let address = '';

  const ask = async (path: string, method = 'GET') => (await fetch(`${address}${path}`, { method })).text();
  const connect = async () => {
    connected = await chromium.connectOverCDP(address);
    const pages = connected.contexts()[0].pages();
    return pages.find(page => page.url().includes('/shopping')) ?? pages[0];
  };
  /** Opens this phone's Chrome and returns its tab. */
  async function start(): Promise<Page> {
    await rm(join(profile, 'DevToolsActivePort'), { force: true });
    chrome = spawn(chromium.executablePath(), ['--headless=new', '--no-first-run', '--no-sandbox', '--window-size=420,900', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'],
      { stdio: 'ignore', env: { PATH: process.env.PATH!, HOME: process.env.HOME!, NODE_ENV: process.env.NODE_ENV } });
    let port = '';
    for (let tries = 0; tries < 150 && !port; tries += 1) {
      await sleep(200);
      // unreported: not written until Chrome is ready
      port = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').then(text => text.split('\n')[0], () => '');
    }
    if (!port) throw new Error('the second Chrome did not start');
    address = `http://127.0.0.1:${port}`;
    return connect();
  }
  /** Closes this phone's Chrome, which keeps its profile. */
  async function close(): Promise<void> {
    if (!chrome) return;
    const gone = new Promise(done => chrome!.once('exit', done));
    const { webSocketDebuggerUrl } = JSON.parse(await ask('/json/version'));
    await connected?.close();
    // unreported: Chrome may be gone before it answers
    await command(webSocketDebuggerUrl, 'Browser.close').catch(() => {});
    const late = setTimeout(() => chrome!.kill('SIGKILL'), 10_000);
    await gone;
    clearTimeout(late);
    chrome = undefined;
  }

  return {
    start,
    close,
    /**
     * Puts another tab in front of the list while `meanwhile` runs, then goes back and waits up to a
     * minute for the row `name`. Says what the page itself said of its being in view.
     */
    async behindAnotherTab(page: Page, meanwhile: () => Promise<void>, name: string) {
      const url = page.url();
      await connected!.close();
      const list = (JSON.parse(await ask('/json/list')) as Target[]).find(target => target.type === 'page' && target.url === url)!;
      const read = async (expression: string) => (await command(list.webSocketDebuggerUrl, 'Runtime.evaluate', { expression, returnByValue: true })).result.value;
      const other = JSON.parse(await ask('/json/new?about:blank', 'PUT')) as Target;
      await ask(`/json/activate/${other.id}`);
      await sleep(1000);
      const states = [await read('document.visibilityState') as string];
      await meanwhile();
      states.push(await read('document.visibilityState'));
      await ask(`/json/activate/${list.id}`);
      const went = Date.now();
      const shown = `[...document.querySelectorAll('main li > label')].some(row => [...row.querySelectorAll('*')].some(part => part.textContent === ${JSON.stringify(name)}))`;
      let ms: number | null = null;
      while (ms === null && Date.now() - went < 60_000) {
        if (await read(shown)) ms = Date.now() - went;
        else await sleep(100);
      }
      const back = await read('document.visibilityState') as string;
      await ask(`/json/close/${other.id}`);
      return { states, back, ms, page: await connect() };
    },
    async remove() {
      await close();
      await rm(profile, { recursive: true, force: true });
    },
  };
}
