import { connection } from 'next/server';
import { recipePreviewEnabled } from '../../../lib/recipe-preview-mode.js';

// Temporary: which recipe sites answer Julia from where previews run. It reads
// only the addresses listed here and reports counts, never page text. Removed
// before this branch is reviewed.
const UA = 'Mozilla/5.0 (compatible; JuliaRecipeImport/1.0)';
const PAGES = [
  'https://cookieandkate.com/best-lentil-soup-recipe/',
  'https://www.budgetbytes.com/lentil-soup/',
  'https://www.recipetineats.com/garlic-butter-salmon/',
  'https://www.foodnetwork.com/recipes/oven-baked-salmon-recipe-1911951',
  'https://www.americastestkitchen.com/recipes/12003-shakshuka',
  'https://loveandlemons.com/shakshuka-recipe',
];

const isRecipe = node => [node?.['@type']].flat().includes('Recipe');
function find(node) {
  if (!node || typeof node !== 'object') return null;
  if (!Array.isArray(node) && isRecipe(node)) return node;
  for (const value of Object.values(node)) { const hit = find(value); if (hit) return hit; }
  return null;
}

async function read(url) {
  const started = Date.now();
  try {
    const response = await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html' }, signal: AbortSignal.timeout(9000), cache: 'no-store' });
    const html = await response.text();
    let recipe = null;
    for (const [, body] of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
      try { recipe ??= find(JSON.parse(body)); } catch {}
    }
    return { html, report: { url, status: response.status, server: response.headers.get('server'), ms: Date.now() - started, kb: Math.round(html.length / 1024), recipe: Boolean(recipe), ingredients: recipe?.recipeIngredient?.length ?? 0, steps: [recipe?.recipeInstructions].flat().filter(Boolean).length, yield: Boolean(recipe?.recipeYield), time: recipe?.totalTime ?? null } };
  } catch (error) {
    return { html: '', report: { url, error: error?.cause?.code ?? error?.name, ms: Date.now() - started } };
  }
}

export async function GET() {
  await connection();
  if (!recipePreviewEnabled(process.env)) return new Response(null, { status: 404 });
  const home = await read('https://www.seriouseats.com/');
  const links = [...new Set([...home.html.matchAll(/https:\/\/www\.seriouseats\.com\/[a-z0-9-]*recipe[a-z0-9-]*/g)].map(m => m[0]))].slice(0, 4);
  const pages = await Promise.all([...links, ...PAGES].map(read));
  return Response.json({ seriousEatsHome: home.report, found: links.length, pages: pages.map(p => p.report) });
}
