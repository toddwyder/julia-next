# Finish review packet — Julia recipe page (JUL-341)

## Original request
Linear JUL-341: "Library and recipe page in the Apothecary look (Impeccable Start)". Julia is a household recipe web app (Next.js). The library and the recipe page are being rebuilt in the look Todd locked on 6 Nov 2026 ("Apothecary 1750"), so Todd can critique both pages on a preview with his advisor. The build must end with each page's Impeccable finish-review verdict, DESIGN.md plus a token sidecar, and provenance for every shipping raster.

Todd's acceptance criteria for this page, in his words: recipe text shows apostrophes, dashes and accents as characters (the stored text arrives with HTML entities); the last-open step shows "You stopped here" and still shows after leaving the page and returning; the full ingredient list shows the engraved basket picture beside every ingredient; nutrition sits open at the bottom; the step is readable at arm's length on a phone.

## Confirmed answers
- `PRODUCT.md` (repo root): every recipe shows a Score (0–100, "~" when estimated) and Glycemic load (low ≤10, medium to 19, high ≥20) plus per-serving Nutrition estimate, always as estimates; vintage cookbook feel is fixed, no food photos; kitchen-tablet use undecided so the page must work cold on a phone.
- Surface brief `.impeccable/surfaces/app-recipes-id-page-jsx.md` carries the locked direction, palette 3, the logo lock, and Todd's settled decisions (nutrition open at the bottom, every recipe linked, phone bottom bar).
- **Deferred to a later card (JUL-436), not part of this build:** changing servings and switching US/Metric. The locked sketch draws a servings stepper and a US/Metric pill; this build replaces them with a static, non-interactive "Serves N" in the same position and renders amounts as the recipe writes them (US). Do not raise their absence as a material fix; the card's scope explicitly excludes them.
- Individual per-ingredient pictures beyond the basket are out of scope: every ingredient in the full list shows the one basket picture, as the card asks.
- Import, shopping list, Share, Edit and Riff are not built yet; the page says so in place instead of leaving dead controls.

## Artifact
- Live page: `/recipes/demo-crackers` on a local production-equivalent build (same commit as the PR), source `app/recipes/recipe-view.jsx`, page `app/recipes/[id]/page.jsx`, styles `app/recipes/recipes.module.css`, shell `app/site-nav.jsx` + `app/apothecary.module.css`, data model `lib/recipe-display.js`, demonstration data `lib/recipe-demo-data.js`.
- Repo root: `/home/ubuntu/.local/state/julia-scratch/card-jul-341-1796229954828`
- The page is served with authored, labelled synthetic demonstration recipes (badge "Synthetic", provenance line "Demonstration only").

## Screenshots (read these files)
- Desktop 1440x900: `/home/ubuntu/.local/state/julia-scratch/verify-julia/d7152b51a34b33e4/2026-12-02T17-09-26-109Z-5b69f0/shots/final-recipe-1440.png`
- Phone 390x844: `.../shots/final-recipe-390.png`
- Stopped step marked after Start cooking and Next: `.../shots/recipe-stopped-step.png`
- Locked sketch rendered at 1440x900 (critique reference): `.../shots/sketch-recipe-desktop.png`
- Locked sketch rendered at 390x844 (critique reference): `.../shots/sketch-recipe-phone.png`

## Direction contract (verbatim from the surface brief)
THESIS: A cooking page where every step carries its own ingredients and amounts, so the cook never scrolls between list and step. Refuses the default of one list on top and bare steps below.
OWN-WORLD: Apothecary, 1750, a used household receipt book. Parchment ground, umber ink, madder for step numbers and Start cooking, sage for top bar, heads and label borders. Each step's ingredients in a jar label: sage double border, pointed ends, plain paper inside. IM Fell English titles; Libre Caslon Text reading text at arm's-length size. Engraved ingredient pictures in the full list. No photos, no dark backgrounds.
STORY: At a glance the cook sees what this step needs and how much, scaled to the chosen servings, and where they stopped.
FIRST VIEWPORT (phone): sage bar with logo; back to Library; title; servings stepper; US/Metric; Start cooking (primary); Add to shopping list; full ingredient list on a parchment panel with pictures and right-aligned amounts; then steps, each label above its instruction, "you stopped here" marked. Nutrition open at the bottom. Main menu in a bottom bar.
FORM: the locked sketch, seed:c5295090e4f5cfb5.
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.

Note on FIRST VIEWPORT: the servings stepper and US/Metric named there are the deferred JUL-436 controls (see Confirmed answers); everything else is promised by this build.

## Hook findings
None. This harness has no design hook installed, so no `impeccable detect` findings travel with this packet; judge the screenshots against the craft floor yourself.

## QUALITY BAR card
Not recorded for this world — the direction was locked by hand on 6 Nov 2026 before a quality-bar board existed. Calibrate finish against the locked sketch and the surface brief instead, and say so if that limits a judgement.

## Approved comp
None — this is a **code-led** build (a Read surface). The workflow ran no image generation and produced no comp for this page. The locked sketch `recipe-page-locked.html` (screenshots above) rides in the comp slot as the **critique reference**: it is the composition the build matches. No comp diff exists (`.impeccable/review/diff/hero/` and `/final/` are absent), so the sketch screenshots are the fidelity evidence.

## Spec
`.impeccable/surfaces/app-recipes-id-page-jsx.md` (job, success, look, scope, ranges, layout, selected direction, settled decisions, direction contract). Ranges the demonstration data reaches: 5 to 30 ingredients, 3 to 20 steps, long and short titles, notes with entities.

## Craft floor
`/home/ubuntu/home/.agents/skills/impeccable/reference/craft-floor.md` — read the Refuse list and hold the screenshots against it.

## Build path line
Code-led build of a Read surface, no image generation existed, no detector ran.

## Rasters shipping on this page
`public/apothecary/julia-logo.png` (locked logo, unchanged copy) and `public/apothecary/basket.png` (old Julia's engraved basket, taken from a frozen public deployment and resized, complete basket preserved). Provenance for both is in `public/apothecary/SOURCES.md`; the basket is fetched from the page as the ingredient picture for every row of the full list.
