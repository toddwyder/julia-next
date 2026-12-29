import assert from 'node:assert/strict';
import test from 'node:test';

import { voiceCommand } from './voice-commands.ts';

test('only a whole command is understood, however the browser punctuates it', () => {
  for (const words of ['next', 'Next.', 'next step', ' Next  step ']) assert.equal(voiceCommand(words), 'next', words);
  for (const words of ['back', 'Go back!', 'previous']) assert.equal(voiceCommand(words), 'back', words);
  for (const words of ['', 'nest', 'the next one', 'add it back in', 'go']) assert.equal(voiceCommand(words), null, words);
  // A number or a symbol is an extra word.
  for (const words of ['back 2', 'next 10', '2 next', 'next-step', 'back…2', 'next é']) assert.equal(voiceCommand(words), null, words);
});
