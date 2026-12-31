// Reads a recipe page the person's own browser already read. Nothing here asks
// the network for anything: the address only says where the page came from. The
// page is untrusted and can be large, so it is walked once, left to right.

import { decode } from 'html-entities';

import type { PageResult } from './fetch-recipe-page.ts';
import { readRecipePage, readRecipeText } from './lost-space.ts';
import type { Draft } from './recipe-import.js';
import { MAX_SOURCE_LENGTH } from './recipe-record.js';

// What a reader of the page never sees. Their words are dropped with them.
const UNSEEN = new Set(['script', 'style', 'iframe', 'noscript', 'template', 'svg', 'canvas', 'object', 'video', 'audio', 'title', 'select']);
// Tags that start a new line when a page is copied.
const BLOCKS = new Set(['address', 'article', 'aside', 'blockquote', 'br', 'caption', 'dd', 'details', 'div', 'dl', 'dt', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'summary', 'table', 'tr', 'ul']);
const TAG_START = /<(\/?)([a-z][a-z0-9:-]*)|<[!?/]/iy;

/** Where the tag that is open at `from` ends, or -1. A ">" inside a quoted value does not end it. */
function tagEnd(html: string, from: number): number {
  let quote = '';
  let afterEquals = false;
  for (let at = from; at < html.length; at += 1) {
    const char = html[at];
    if (quote) { if (char === quote) quote = ''; continue; }
    if (char === '>') return at;
    if (afterEquals && (char === '"' || char === "'")) quote = char;
    if (char.trim()) afterEquals = char === '=';
  }
  return -1;
}

/**
 * The text a reader would copy off the page: no tags, so no attributes or
 * handlers either. `heading` is the first main heading among it.
 */
function visibleText(html: string): { text: string; heading: string } {
  const parts: string[] = [];
  let headingFrom = -1;
  let heading: string | undefined;
  const words = (from: number, to?: number) => parts.push(html.slice(from, to).replace(/\s+/g, ' '));
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf('<', at);
    if (open < 0) { words(at); break; }
    words(at, open);
    if (html.startsWith('<!--', open)) {
      const end = html.indexOf('-->', open + 4);
      at = end < 0 ? html.length : end + 3;
      continue;
    }
    TAG_START.lastIndex = open;
    const tag = TAG_START.exec(html);
    if (!tag) { parts.push('<'); at = open + 1; continue; }
    const end = tagEnd(html, TAG_START.lastIndex);
    if (end < 0) break;
    at = end + 1;
    const [, closing, name = ''] = tag;
    const element = name.toLowerCase();
    if (element === 'h1' && heading === undefined) {
      if (!closing) headingFrom = parts.length;
      else if (headingFrom >= 0) heading = decode(parts.slice(headingFrom).join('')).replace(/\s+/g, ' ').trim() || undefined;
    }
    if (BLOCKS.has(element)) parts.push('\n');
    else if (element === 'td' || element === 'th') parts.push(' ');
    if (closing || !UNSEEN.has(element) || html[end - 1] === '/') continue;
    const close = new RegExp(`</${element}(?=[\\s/>])`, 'gi');
    close.lastIndex = at;
    const found = close.exec(html);
    const closed = found ? html.indexOf('>', found.index) : -1;
    at = closed < 0 ? html.length : closed + 1;
  }
  return { text: decode(parts.join('')), heading: heading ?? '' };
}

/** The address as it will be kept, or `null` when it is not a web address. */
function webAddress(address: unknown): string | null {
  if (typeof address !== 'string') return null;
  let url: URL;
  try { url = new URL(address); } catch { return null; }
  url.hash = '';
  const web = ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
  return web && url.href.length <= MAX_SOURCE_LENGTH ? url.href : null;
}

/** Recipe data sent beside the page, put back where `readRecipePage` looks for it. */
const asScripts = (jsonLd: unknown) => (jsonLd === undefined || jsonLd === null ? [] : [jsonLd].flat())
  .map(block => {
    let data: string;
    // Writing out a block nested thousands deep overflows the stack; no recipe is shaped like that.
    try { data = typeof block === 'string' ? block : JSON.stringify(block); } catch { return ''; }
    return `<script type="application/ld+json">${data.replaceAll('<', '\\u003c')}</script>`;
  })
  .join('');

/** The recipe data the site publishes is read first, as for a link; then the words on the page. */
function draftFrom(html: string, source: string): Draft | null {
  const published = readRecipePage(html, source);
  if (published.kind === 'recipe') return published.draft;
  const { text, heading } = visibleText(html);
  const copied = readRecipeText(text);
  // Ordinary pages have numbered lines too, so words alone must give both halves of a recipe.
  if (!copied.ingredients || !copied.steps) return null;
  // Among the words alone a neighbouring recipe's heading can pass for the title; the page says which heading is its own.
  return { ...copied, title: heading || copied.title };
}

export function readBrowserPage({ url, html, jsonLd }: { url?: unknown; html?: unknown; jsonLd?: unknown }): PageResult {
  const source = webAddress(url);
  if (!source) return { status: 'bad-address' };
  // Recipe data alone is enough: a button whose page did not arrive still brings it.
  const draft = draftFrom(asScripts(jsonLd) + (typeof html === 'string' ? html : ''), source);
  return draft ? { status: 'recipe', draft: { ...draft, source }, via: 'browser' } : { status: 'no-recipe' };
}
