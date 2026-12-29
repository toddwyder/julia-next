// Cook mode's spoken commands, heard by the browser's own speech recognition. Julia sends no
// audio or words anywhere herself, and what was heard is never reported.
import { errorCode } from './report-recipe-event.ts';

export type VoiceCommand = 'next' | 'back';

const COMMANDS = new Map<string, VoiceCommand>([
  ['next', 'next'], ['next step', 'next'], ['back', 'back'], ['go back', 'back'], ['previous', 'back'],
]);

/** Only a whole command counts, so talk in the kitchen moves nothing. */
export const voiceCommand = (heard: string): VoiceCommand | null =>
  COMMANDS.get(heard.toLowerCase().replace(/[^a-z ]/g, '').replace(/\s+/g, ' ').trim()) ?? null;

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

/**
 * Listens until the returned function is called or the browser fails. A session hears one thing
 * and ends, so another is started each time; a hidden page listens again once it is seen.
 */
export function listen(heard: (words: string) => void, failed: (code: string) => void): () => void {
  const Recognition = recognition()!;
  let done = false;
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
    current.onresult = event => { if (!done) heard(event.results[0][0].transcript); };
    current.onerror = event => { if (!done && !ORDINARY.has(event.error)) fail(event.error); };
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
    // The session dropped here must not start another as it ends.
    current.onend = () => {};
    current.abort();
    if (document.visibilityState === 'visible') again = setTimeout(start, 250);
  };
  document.addEventListener('visibilitychange', seen);
  start();
  return stop;
}
