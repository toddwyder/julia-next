// Cook mode's spoken commands, heard by the browser's own speech recognition. Julia sends no
// audio or words anywhere herself, and what was heard is never reported.
import { errorCode } from './report-recipe-event.ts';

export type VoiceCommand = 'next' | 'back';

const COMMANDS = new Map<string, VoiceCommand>([
  ['next', 'next'], ['next step', 'next'], ['back', 'back'], ['go back', 'back'], ['previous', 'back'],
]);

/** Only a command by itself counts, so talk in the kitchen moves nothing. A closing full stop is the browser's. */
export const voiceCommand = (heard: string): VoiceCommand | null =>
  COMMANDS.get(heard.toLowerCase().trim().replace(/[.,!?]+$/, '').replace(/\s+/g, ' ')) ?? null;

// TypeScript's DOM library has no speech recognition.
type Recognition = {
  lang: string;
  start(): void;
  abort(): void;
  onresult: (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
  onerror: (event: { error: string }) => void;
  onend: () => void;
};

function recognition(): (new () => Recognition) | undefined {
  const browser = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
}

export const canListen = () => Boolean(recognition());

// A session ends with these in ordinary use: nobody spoke, or the browser cut it off.
const ORDINARY = new Set(['no-speech', 'aborted']);
// This many cut off in a row, with no speech or silence between, and listening is given up.
const MOST_ABORTED = 5;

/**
 * Listens until the returned function is called or the browser fails. A session hears one thing
 * and ends, so another is started each time; a hidden page listens again once it is seen.
 */
export function listen(heard: (words: string) => void, failed: (code: string) => void): () => void {
  const Recognition = recognition()!;
  let done = false;
  let aborted = 0;
  let current: Recognition;
  let again: ReturnType<typeof setTimeout>;
  const stop = () => {
    done = true;
    clearTimeout(again);
    document.removeEventListener('visibilitychange', seen);
    current.abort();
  };
  const fail = (code: string) => {
    stop();
    failed(code);
  };
  const start = () => {
    current = new Recognition();
    current.lang = 'en-US';
    current.onresult = event => {
      if (done) return;
      aborted = 0;
      heard(event.results[0][0].transcript);
    };
    current.onerror = event => {
      if (done) return;
      if (!ORDINARY.has(event.error)) return fail(event.error);
      aborted = event.error === 'aborted' ? aborted + 1 : 0;
      if (aborted === MOST_ABORTED) fail('aborted-repeatedly');
    };
    // The wait keeps a browser that ends every session at once from spinning.
    current.onend = () => { if (!done && document.visibilityState === 'visible') again = setTimeout(start, 250); };
    try {
      current.start();
    } catch (thrown) {
      fail(errorCode(thrown));
    }
  };
  const seen = () => {
    clearTimeout(again);
    // The session dropped here must not count as cut off, or start another as it ends.
    current.onerror = () => {};
    current.onend = () => {};
    current.abort();
    if (document.visibilityState === 'visible') again = setTimeout(start, 250);
  };
  document.addEventListener('visibilitychange', seen);
  start();
  return stop;
}
