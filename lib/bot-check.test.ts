import { test } from 'node:test';
import assert from 'node:assert/strict';

import { looksLikeBotCheck } from './bot-check.ts';

const page = (title: string, body: string) => `<!doctype html><html><head><title>${title}</title><script>var x = "${'y'.repeat(4000)}";</script></head><body>${body}</body></html>`;
const article = '<p>Soup is good for a cold evening and simple to make.</p>'.repeat(60);

test('a bot check is known by its title, or by its words on an all but empty page', () => {
  for (const html of [
    page('Just a moment...', ''), page('Attention Required! | Cloudflare', ''), page('Vercel Security Checkpoint', ''), page('Are you a robot?', ''),
    page('kitchen.example', '<h1>Verify you are human</h1>'), page('kitchen.example', '<p>Please complete the CAPTCHA to continue.</p>'),
    page('', '<div id="challenge-form">Checking your browser before accessing the site.</div>'),
  ]) assert.equal(looksLikeBotCheck(html), true, html.slice(0, 60));
});

test('an ordinary page is not taken for one', () => {
  for (const html of [
    page('Kitchen', '<p>No recipe here</p>'), page('Just a Moment Cake | Kitchen', article),
    page('Kitchen notes', `${article}<form>Please complete the captcha to comment.</form>`), page('Robot coupe review', article),
  ]) assert.equal(looksLikeBotCheck(html), false, html.slice(0, 80));
});
