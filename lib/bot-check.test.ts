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

test('the common challenge titles are enough on their own', () => {
  const boilerplate = '<noscript>Enable JavaScript and cookies to continue.</noscript>'.repeat(40);
  for (const title of ['Checking your browser', 'Checking your browser before accessing kitchen.example', 'Just a moment...', 'Attention Required!', 'Access denied', 'Verify you are human', 'Are you a robot?']) {
    assert.equal(looksLikeBotCheck(`<title>${title}</title>`), true, title);
    assert.equal(looksLikeBotCheck(`<title>${title}</title><body>${boilerplate}</body>`), true, `${title}, with boilerplate`);
  }
});

test('an ordinary page is not taken for one', () => {
  for (const html of [
    page('Kitchen', '<p>No recipe here</p>'), page('Just a Moment Cake | Kitchen', article),
    page('Kitchen notes', `${article}<form>Please complete the captcha to comment.</form>`), page('Robot coupe review', article),
  ]) assert.equal(looksLikeBotCheck(html), false, html.slice(0, 80));
});

test('a challenge title written with HTML entities or odd spacing is still known', () => {
  const boilerplate = '<noscript>Enable JavaScript and cookies to continue.</noscript>'.repeat(40);
  for (const title of [
    'Just&nbsp;a&nbsp;moment...', 'Checking&#160;your&#x20;browser', 'Access&#x000A0;denied', 'Attention&#32;Required!', '&#74;ust a moment...',
    'Verify\n  you   are\thuman', 'Are you&nbsp;&nbsp;a robot?', 'Please verify you&#39;re a human',
  ]) assert.equal(looksLikeBotCheck(`<title>${title}</title><body>${boilerplate}</body>`), true, title);
});
