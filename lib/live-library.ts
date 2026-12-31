// One live listener on a recipe library for as long as the app is open (JUL-472). Every screen reads
// from it, so a library of hundreds of recipes is read from the server once, not on each screen, and
// an open list follows what the rest of the household changes. It is kept here, outside React, so a
// screen that is mounted again finds the listener it left.

import { errorCode } from './report-recipe-event.ts';

/**
 * What a screen may show. `waiting` has no answer yet. `failed` keeps the recipes already shown,
 * and never holds an empty list.
 */
export type LibraryState<R> =
  | { status: 'waiting' }
  | { status: 'ready'; recipes: R[] }
  | { status: 'failed'; code: string; recipes?: R[] };

/** The collection as it stands: the server's, or else the copy this device saved. */
export type Answer<R> = { recipes: R[]; fromServer: boolean };

/**
 * The state after the listener heard `answer`. A saved copy is not the server's answer: it only
 * brings up to date what is already shown.
 */
export function afterHearing<R>(state: LibraryState<R>, { recipes, fromServer }: Answer<R>): LibraryState<R> {
  const shown = state.status === 'ready' || (state.status === 'failed' && recipes.length > 0);
  return fromServer || shown ? { status: 'ready', recipes } : state;
}

/**
 * The state after the first one-off answer, which is the saved copy where there is no connection.
 * With nothing saved, that empty copy does not say there are no recipes.
 */
export function afterFirstAnswer<R>(state: LibraryState<R>, { recipes, fromServer }: Answer<R>): LibraryState<R> {
  if (state.status !== 'waiting') return state;
  return fromServer || recipes.length ? { status: 'ready', recipes } : { status: 'failed', code: 'unavailable' };
}

/** The state after the listener was refused: what was shown stays. */
export function afterRefusal<R>(state: LibraryState<R>, code: string): LibraryState<R> {
  const shown = state.status === 'waiting' ? undefined : state.recipes;
  return { status: 'failed', code, ...(shown?.length ? { recipes: shown } : {}) };
}

export type LibrarySource<R> = {
  /** Follows the collection. `refused` means the listener has ended for good. */
  listen(next: (answer: Answer<R>) => void, refused: (thrown: unknown) => void): () => void;
  /**
   * One answer as Firestore's `getDocs` gives it: the server's while there is a connection, the
   * saved copy once there is none. While `listen` is on it costs no read.
   */
  get(): Promise<Answer<R>>;
  report(code: string, seconds?: number): void;
};

/** The page as a lost connection sees it. */
export type Surroundings = {
  now(): number;
  /** Visible, and the browser says it is online. Anything else is a locked phone or no signal. */
  watched(): boolean;
  onChange(listener: () => void): () => void;
};

const browser: Surroundings = {
  now: () => performance.now(),
  watched: () => document.visibilityState === 'visible' && navigator.onLine,
  onChange(listener) {
    const told: [EventTarget, string][] = [[document, 'visibilitychange'], [window, 'online'], [window, 'offline']];
    for (const [target, event] of told) target.addEventListener(event, listener);
    return () => { for (const [target, event] of told) target.removeEventListener(event, listener); };
  },
};

/** A connection gone this long, with somebody looking, is reported. An ordinary reconnect is over well before. */
export const LONG_DROP_MS = 60_000;

/** `since` is when the drop now being watched began; `told` that this drop has been reported. */
export type Drop = { since: number | null; told: boolean };

/**
 * One look at the connection at time `at`. A drop is timed only while the page is watched, and a
 * long one is told once, in seconds, when it ends or the page is no longer watched.
 */
export function afterLook({ since, told }: Drop, at: number, { lost, watched }: { lost: boolean; watched: boolean }): { drop: Drop; seconds?: number } {
  if (lost && watched) return { drop: { since: since ?? at, told } };
  const lasted = since === null ? 0 : at - since;
  const long = !told && lasted >= LONG_DROP_MS;
  return { drop: { since: null, told: lost && (told || long) }, ...(long ? { seconds: Math.min(100_000, Math.round(lasted / 1000)) } : {}) };
}

function dropWatch(tell: (seconds: number) => void, around: Surroundings) {
  // Lost until the server first answers, so a connection that never comes counts too.
  let lost = true;
  let drop: Drop = { since: null, told: false };
  const look = () => {
    const next = afterLook(drop, around.now(), { lost, watched: around.watched() });
    drop = next.drop;
    if (next.seconds !== undefined) tell(next.seconds);
  };
  const stop = around.onChange(look);
  look();
  return {
    lost(value: boolean) {
      lost = value;
      look();
    },
    stop,
  };
}

type Library<R> = {
  user: string;
  state: LibraryState<R>;
  followers: Set<(state: LibraryState<R>) => void>;
  refused(thrown: unknown): void;
  stop(): void;
};

const libraries = new Map<string, Library<any>>();

function start<R>(key: string, user: string, source: LibrarySource<R>, around: Surroundings): Library<R> {
  const followers: Library<R>['followers'] = new Set();
  let stopped = false;
  let unlisten: (() => void) | undefined;
  const publish = (state: LibraryState<R>) => {
    library.state = state;
    followers.forEach(follower => follower(state));
  };
  const drop = dropWatch(seconds => source.report('dropped', seconds), around);
  const library: Library<R> = {
    user,
    state: { status: 'waiting' },
    followers,
    stop() {
      stopped = true;
      drop.stop();
      unlisten?.();
    },
    refused(thrown) {
      if (stopped) return;
      library.stop();
      // The next reader starts again.
      libraries.delete(key);
      const code = errorCode(thrown);
      source.report(code);
      publish(afterRefusal(library.state, code));
    },
  };
  libraries.set(key, library);
  const to = (state: LibraryState<R>) => { if (state !== library.state) publish(state); };
  unlisten = source.listen(answer => {
    if (stopped) return;
    drop.lost(!answer.fromServer);
    to(afterHearing(library.state, answer));
  }, library.refused);
  source.get().then(answer => { if (!stopped) to(afterFirstAnswer(library.state, answer)); }, library.refused);
  return library;
}

export type Owner = { project: string; user: string; collection: string };

/** The one live library of this account's collection, started by whoever reads it first. */
export function liveLibrary<R>({ project, user, collection }: Owner, source: LibrarySource<R>, around = browser) {
  const key = `${project}:${user}:${collection}`;
  const open = (): Library<R> => libraries.get(key) ?? start(key, user, source, around);
  return {
    /**
     * The recipes a check looks through: the server's while there is a connection, and else whatever
     * this device holds, which may be nothing. Only a screen may not read nothing as "no recipes".
     */
    async load(): Promise<R[]> {
      const library = open();
      return source.get().then(answer => answer.recipes, thrown => {
        library.refused(thrown);
        throw thrown;
      });
    },
    /** Tells `follower` what to show now and after each change, until the returned function is called. */
    follow(follower: (state: LibraryState<R>) => void): () => void {
      const library = open();
      library.followers.add(follower);
      follower(library.state);
      return () => { library.followers.delete(follower); };
    },
  };
}

/** Stops the listeners of every account but `user`, and forgets their recipes. */
export function forgetLibraries(user: string | null) {
  for (const [key, library] of libraries) {
    if (library.user === user) continue;
    library.stop();
    libraries.delete(key);
  }
}
