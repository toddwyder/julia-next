// The list run (JUL-472): in the household's own Chrome, reads the saved list on Samsung Food and then
// the recipe pages that refuse Julia's server, one at a time, into one file in Downloads. It never
// speaks to Julia. It comes out again once those recipes are imported.
//
// scripts/list-run/pack.ts takes the types off and puts it in the extension beside `queue.json`. It
// is a plain script of the extension's page `list.html`, so it imports nothing.
//
// What was read is kept in the extension's own database, and that is all the state there is: what
// comes next follows from it, so a run cut short by Chrome closing carries on where it was.
(() => {
  type Page = { id: string; title: string; url: string; also?: string[] };
  type Queue = { savedList: string; sites: string[]; gapMs: number; firstPages: number; pages: Page[] };
  type Status = 'found' | 'cut-off' | 'human-check' | 'refused' | 'sign-in-wall' | 'left-site' | 'not-found' | 'no-recipe' | 'unreachable';
  type Read = { status: Status; at: string; url?: string; code?: number; heading?: string; jsonLd?: unknown[]; html?: string };
  type SavedList = { status: Status | 'no-links'; at: string; links: string[]; heading?: string; text?: string };
  type Seen = { code: number; heading: string; text: string; check: boolean };

  const chrome = (globalThis as any).chrome;
  const SAVED_LIST = 'saved-list';
  /** The site has said no, and is not asked again. Nothing here ever answers a check or a sign-in. */
  const ENDS_SITE = new Set<string>(['human-check', 'refused', 'sign-in-wall', 'cut-off', 'left-site']);
  const REFUSALS = new Set([401, 402, 403, 407, 429, 451, 503]);
  const GONE = new Set([404, 410]);
  const CUT_OFF = /sign up for full access/i;
  const CHECK = /just a moment|verify(ing)? (that )?you are (a )?human|are you a (robot|human)|attention required|pardon our interruption|unusual traffic/i;
  const DENIED = /access (is )?denied|request (was |has been )?blocked/i;
  const WALL = /(sign|log) ?in to (continue|read|view|see)|subscribe to (continue|read|view|see)|create (a|your)( free)? account to (continue|read|view|see)/i;
  const LOAD_LIMIT_MS = 45_000;
  const SETTLE_MS = 3000;

  const wait = (ms: number) => new Promise(done => { setTimeout(done, ms); });
  const site = (url: string) => new URL(url).hostname.replace(/^www\./, '');
  const button = document.querySelector('button')!;
  const say = (words: string) => { document.querySelector('#state')!.textContent = words; };

  const opened = new Promise<IDBDatabase>((done, failed) => {
    const asked = indexedDB.open('list-run', 1);
    asked.onupgradeneeded = () => { asked.result.createObjectStore('read'); };
    asked.onsuccess = () => done(asked.result);
    asked.onerror = () => failed(asked.error);
  });
  async function inStore<T>(mode: IDBTransactionMode, act: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const change = (await opened).transaction('read', mode);
    const request = act(change.objectStore('read'));
    return new Promise((done, failed) => {
      change.oncomplete = () => done(request.result);
      change.onabort = () => failed(change.error);
    });
  }
  const keep = (id: string, read: Read | SavedList) => inStore('readwrite', store => store.put(read, id));
  async function allRead(): Promise<Map<string, Read | SavedList>> {
    const ids = await inStore('readonly', store => store.getAllKeys());
    const reads = await inStore('readonly', store => store.getAll());
    return new Map(ids.map((id, at) => [String(id), reads[at]]));
  }

  type Done = Awaited<ReturnType<typeof allRead>>;
  /** Whether one of the first pages did not come through whole, which ends the run. */
  const firstFailed = ({ pages, firstPages }: Queue, done: Done) =>
    pages.slice(0, firstPages).some(({ id }) => done.has(id) && done.get(id)!.status !== 'found');
  /** The pages still to be asked for. A site that was left has none. */
  function pagesLeft(queue: Queue, done: Done): Page[] {
    if (firstFailed(queue, done)) return [];
    const ended = new Set(queue.pages.filter(({ id }) => ENDS_SITE.has(done.get(id)?.status ?? '')).map(({ url }) => site(url)));
    return queue.pages.filter(({ id, url }) => !done.has(id) && !ended.has(site(url)));
  }
  const nextPage = (queue: Queue, done: Done): Page | undefined => pagesLeft(queue, done)[0];
  /** Roughly how long so many pages take: the gap, and about 4 seconds to load each. */
  function howLong(pages: number, gapMs: number) {
    const ms = pages * (gapMs + 4000);
    if (ms < 60_000) return 'less than a minute';
    const minutes = Math.round(ms / 60_000);
    return `about ${minutes} minute${minutes === 1 ? '' : 's'}`;
  }
  /** What is said once the run is over, and again whenever the page is opened after that. */
  function ending(queue: Queue, done: Done) {
    const found = queue.pages.filter(({ id }) => done.get(id)?.status === 'found').length;
    return `${firstFailed(queue, done) ? 'Stopped early, because one of the first pages did not come through whole.' : 'Finished.'} ${found} recipes read. The file julia-recipes.json is in your Downloads folder. Attach that file to the T3 conversation.`;
  }

  let tab: number | undefined;
  /** Opens a page in the run's one tab, and waits until it has loaded or had long enough. */
  async function visit(url: string) {
    if (tab === undefined || !await chrome.tabs.get(tab).catch(() => null)) tab = (await chrome.tabs.create({ url: 'about:blank', active: false })).id;
    await chrome.tabs.update(tab, { url });
    const limit = Date.now() + LOAD_LIMIT_MS;
    do await wait(1000);
    while (Date.now() < limit && (await chrome.tabs.get(tab).catch(() => null))?.status === 'loading');
    await wait(SETTLE_MS);
  }

  async function inPage<T>(script: object): Promise<T> {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab }, ...script });
    return result;
  }
  const look = () => inPage<Seen>({ func: () => ({
    code: (performance.getEntriesByType('navigation')[0] as any)?.responseStatus ?? 0,
    heading: document.title,
    text: (document.body?.innerText ?? '').slice(0, 5000),
    check: !!document.querySelector('#challenge-form, #challenge-running, #px-captcha, iframe[src*="challenges.cloudflare.com"], iframe[src*="captcha-delivery.com"], iframe[title*="recaptcha challenge" i]'),
  }) });
  /** Chrome lets no script into its own error page, or into a site outside the ones that were allowed. */
  const notLet = (error: unknown): Status => (/error page/i.test(String(error)) ? 'unreachable' : 'left-site');

  /** Why a page without a recipe has none, as far as the page says. */
  function refusal({ code, heading, text, check }: Seen): Status | null {
    if (check || CHECK.test(heading) || CHECK.test(text.slice(0, 1000))) return 'human-check';
    if (REFUSALS.has(code) || DENIED.test(heading)) return 'refused';
    if (GONE.has(code)) return 'not-found';
    return WALL.test(text) ? 'sign-in-wall' : null;
  }
  const words = (value: unknown): string => (typeof value === 'string' ? value : value && typeof value === 'object'
    ? Object.entries(value).filter(([name]) => name === 'text' || name === 'itemListElement' || /^\d+$/.test(name)).map(([, part]) => words(part)).join(' ') : '');
  const whole = (jsonLd: unknown[] = []) => jsonLd.some((recipe: any) => [recipe?.recipeIngredient ?? []].flat().length > 0 && words(recipe?.recipeInstructions).trim() !== '');

  async function readPage(url: string): Promise<Read> {
    const at = new Date().toISOString();
    try {
      await visit(url);
      const seen = await look();
      const page = await inPage<{ url: string; html: string; jsonLd?: unknown[] }>({ files: ['read-page.js'] });
      const { code, heading } = seen;
      const about = { at, url: page.url, code, heading };
      if (CUT_OFF.test(seen.text) || CUT_OFF.test(page.html) || CUT_OFF.test(JSON.stringify(page.jsonLd ?? ''))) return { status: 'cut-off', ...about };
      if (whole(page.jsonLd)) return { status: 'found', ...about, jsonLd: page.jsonLd };
      const why = refusal(seen);
      return why ? { status: why, ...about } : { status: 'no-recipe', ...about, html: page.html };
    } catch (error) {
      return { status: notLet(error), at };
    }
  }

  /** Every recipe on the saved list, which loads more as it is scrolled. Runs in the Samsung Food page. */
  const scrollAndCollect = async () => {
    const links = new Set<string>();
    for (let still = 0; still < 8;) {
      const before = links.size;
      const shown = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href*="/recipes/"]')).filter(link => /\/recipes\/[0-9a-f]{20,}/.test(link.href));
      shown.forEach(link => links.add(link.href.split(/[?#]/)[0]));
      shown.at(-1)?.scrollIntoView({ block: 'end' });
      window.scrollBy(0, window.innerHeight);
      await new Promise(done => { setTimeout(done, 1500); });
      still = links.size > before ? 0 : still + 1;
    }
    return Array.from(links);
  };
  async function readSavedList(url: string): Promise<SavedList> {
    const at = new Date().toISOString();
    const here = await chrome.tabs.getCurrent();
    try {
      await visit(url);
      // A page nobody is looking at does not load more as it is scrolled.
      await chrome.tabs.update(tab, { active: true });
      const seen = await look();
      const why = refusal(seen);
      const links = why ? [] : await inPage<string[]>({ func: scrollAndCollect });
      return links.length ? { status: 'found', at, links, heading: seen.heading } : { status: why ?? 'no-links', at, links, heading: seen.heading, text: seen.text.slice(0, 300) };
    } catch (error) {
      return { status: notLet(error), at, links: [] };
    } finally {
      await chrome.tabs.update(here.id, { active: true });
    }
  }

  function save(queue: Queue, done: Done) {
    const file = {
      savedAt: new Date().toISOString(), savedList: done.get(SAVED_LIST) ?? null,
      pages: queue.pages.flatMap(({ id, title, url, also = [] }) => [id, ...also].map(recipe => ({ id: recipe, title, asked: url, ...(done.get(id) ?? { status: 'not-asked' }) }))),
    };
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(file)], { type: 'application/json' }));
    link.download = 'julia-recipes.json';
    link.click();
  }

  /** Asks a second time for a page that could not be reached, as when Chrome has only just started. */
  async function twice<T extends Read | SavedList>(gapMs: number, read: () => Promise<T>): Promise<T> {
    const first = await read();
    if (first.status !== 'unreachable') return first;
    await wait(gapMs);
    return read();
  }

  async function run(queue: Queue, asked: object) {
    button.hidden = true;
    await chrome.storage.local.set({ running: true });
    let done = await allRead();
    const count = () => queue.pages.filter(({ id }) => done.has(id)).length;
    if (!done.has(SAVED_LIST)) {
      say('Reading your saved list on Samsung Food. Leave that tab open until this one comes back.');
      await keep(SAVED_LIST, await twice(queue.gapMs, () => readSavedList(queue.savedList)));
      done = await allRead();
    }
    for (let page = nextPage(queue, done); page; page = nextPage(queue, done)) {
      say(`${count()} of up to ${queue.pages.length} pages done, ${howLong(pagesLeft(queue, done).length, queue.gapMs)} left. Now reading: ${page.title}. Leave this tab open and in front. If Chrome closes, this carries on when it opens again.`);
      await keep(page.id, await twice(queue.gapMs, () => readPage(page.url)));
      done = await allRead();
      if (nextPage(queue, done)) await wait(queue.gapMs);
    }
    save(queue, done);
    if (tab !== undefined) await chrome.tabs.remove(tab).catch(() => {});
    await chrome.storage.local.set({ running: false });
    const back = await chrome.permissions.remove(asked).catch(() => false);
    say(`${ending(queue, done)}${back ? ' This can no longer open those sites.' : ''}`);
  }

  async function begin() {
    const queue: Queue = await (await fetch('queue.json')).json();
    const asked = { origins: queue.sites };
    const start = () => navigator.locks.request('list-run', { ifAvailable: true }, lock => (lock ? run(queue, asked) : say('This is already running in another tab.')))
      .catch(error => { say(`This stopped: ${String(error)}. Press Start to carry on.`); button.hidden = false; });
    // Chrome shows its question only for a press, so nothing may be waited for before it.
    button.addEventListener('click', () => chrome.permissions.request(asked).then((yes: boolean) => (yes ? start() : say('Chrome was not allowed to open those sites, so nothing was read.'))));
    const { running } = await chrome.storage.local.get('running');
    const resume = running && await chrome.permissions.contains(asked);
    const done = await allRead();
    // A press that has already started the run has its own words.
    if (!resume && !button.hidden) say(!running && done.has(SAVED_LIST) && !nextPage(queue, done) ? ending(queue, done)
      : `This will take ${howLong(pagesLeft(queue, done).length, queue.gapMs)}. Keep this tab open and in front. It steps aside once, to read your saved list, and then comes back.`);
    if (resume) await start();
  }
  begin().catch(error => say(`This could not start: ${String(error)}`));
})();
