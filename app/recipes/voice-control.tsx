'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { canListen, listen, voiceCommand, type VoiceCommand } from '../../lib/voice-commands';

const REFUSED = new Set(['not-allowed', 'service-not-allowed']);

// Cook mode's microphone. `move` answers with what to say when there is no step that way.
export default function VoiceControl({ move, failed }: { move: (command: VoiceCommand) => string | null; failed: (code: string) => void }) {
  const [supported, setSupported] = useState(true);
  const [listening, setListening] = useState(false);
  const [message, setMessage] = useState('');
  const stop = useRef<(() => void) | null>(null);
  // The recognizer outlives the render that started it, and moves from the step now shown.
  const latest = useRef(move);
  useEffect(() => { latest.current = move; });
  useEffect(() => { setSupported(canListen()); }, []);

  function stopListening() {
    stop.current?.();
    stop.current = null;
    setListening(false);
    setMessage('');
  }
  // Runs on leaving cook mode, and when the page is left but kept (Next keeps it hidden).
  useLayoutEffect(() => stopListening, []);

  function startListening() {
    setMessage('');
    setListening(true);
    stop.current = listen(
      words => {
        const command = voiceCommand(words);
        setMessage(command ? latest.current(command) ?? '' : `Julia heard “${words.trim()}”. Say “next” or “back”.`);
      },
      code => {
        stop.current = null;
        setListening(false);
        setMessage(REFUSED.has(code)
          ? 'Julia may not use the microphone. Allow it in the browser’s site settings, or use the buttons.'
          : code === 'aborted-repeatedly'
            ? 'Voice stopped listening. Tap Voice to try again.'
            : 'Voice control stopped. Tap Voice to try again, or use the buttons.');
        failed(code);
      },
    );
  }

  return <>
    {supported ? <button type="button" aria-pressed={listening} onClick={listening ? stopListening : startListening}>{listening ? 'Stop listening' : 'Voice'}</button> : null}
    <p role="status">{supported
      ? [listening ? 'Listening… ' : '', message || (listening ? 'Say “next” or “back”.' : '')].join('')
      : 'This browser cannot hear voice commands. Use the buttons.'}</p>
  </>;
}
