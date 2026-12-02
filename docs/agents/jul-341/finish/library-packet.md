# Finish review packet — Julia library page (JUL-341)

## Original request
Linear JUL-341: "Library and recipe page in the Apothecary look (Impeccable Start)". Julia is a household recipe web app (Next.js). The library and the recipe page are being rebuilt in the look Todd locked on 6 Nov 2026 ("Apothecary 1750"), so Todd can critique both pages on a preview with his advisor. The build must end with each page's Impeccable finish-review verdict, DESIGN.md plus a token sidecar, and provenance for every shipping raster.

## Confirmed answers
- `PRODUCT.md` (repo root): one household, two Google accounts; Library is one alphabetical list with search across title, ingredients and source, a Recent strip of five, an Under-30-minutes switch, no folders/tags/categories; vintage cookbook feel is fixed, no food photos; named for Julia Child, "established 1961"; Scale cards on colour type are in `docs/design/vintage/DESIGN-LANGUAGE.md`.
- Surface brief `.impeccable/surfaces/app-recipes-page-jsx.md` carries the locked direction, the logo lock, and Todd's settled decisions (4 key ingredients never staples, phone bottom bar, Import and Add recipe under the search box, no Score/GL on entries).
- Servings scaling and US/Metric switching are explicitly out of scope for this card (JUL-436); amounts render as the recipe writes them.

## Artifact
- Live page: `/recipes` (Next.js App Router), source `app/recipes/page.jsx`, styles `app/recipes/recipes.module.css`, shared shell `app/site-nav.jsx` + `app/apothecary.module.css`, data model `lib/recipe-display.js`, demonstration data `lib/recipe-demo-data.js`.
- Repo root: `/home/ubuntu/.local/state/julia-scratch/card-jul-341-1796229954828`
- The page is served with 13 authored, labelled synthetic demonstration recipes (badge "Synthetic"), because a preview deployment has no household Firebase data.

## Screenshots (read these files)
- Desktop 1440x900: `/home/ubuntu/.local/state/julia-scratch/verify-julia/d7152b51a34b33e4/2026-12-02T17-09-26-109Z-5b69f0/shots/final-library-1440.png`
- Phone 390x844: `/home/ubuntu/.local/state/julia-scratch/verify-julia/d7152b51a34b33e4/2026-12-02T17-09-26-109Z-5b69f0/shots/final-library-390.png`
- Search narrowing as typed ("cuc"): `.../shots/library-search-cuc.png`
- A–Z jump to H: `.../shots/library-jump-to-h.png`
- Locked sketch rendered at 1440x900 (critique reference): `.../shots/sketch-library-desktop.png`

## Direction contract (verbatim from the surface brief)
THESIS: Find a known recipe in seconds by typing, or browse by title then ingredients. Refuses grids and cards.
OWN-WORLD: The recipe page's world and palette. Each recipe a jar label in one centred column under madder italic letter heads.
STORY: The visitor types and the list narrows as they type, or jumps by letter and picks by title and ingredients.
FIRST VIEWPORT (desktop): sage bar with logo, main menu (current underlined), Import (outline) and Add recipe (madder) at right; search on top with the Under 30 minutes switch; Recently opened flap; the column with title left, time and servings right, 4 distinctive key ingredients in italic beneath; A–Z strip on the right edge. Phone: main menu in a bottom bar; Import and Add recipe under the search box.
FORM: the locked sketch, seed:b5c9d9efefdbbeb1.
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.

## Hook findings
None. This harness has no design hook installed, so no `impeccable detect` findings travel with this packet; judge the screenshots against the craft floor yourself.

## QUALITY BAR card
Not recorded for this world — the direction was locked by hand on 6 Nov 2026 before a quality-bar board existed. Calibrate finish against the locked sketch and the surface brief instead, and say so if that limits a judgement.

## Approved comp
None — this is a **code-led** build (an Operate surface). The workflow ran no image generation and produced no comp for this page. The locked sketch `library-locked.html` (screenshot above) rides in the comp slot as the **critique reference**: it is the composition the build matches. No comp diff exists (`.impeccable/review/diff/hero/` and `/final/` are absent), so the sketch screenshot is the fidelity evidence.

## Spec
`.impeccable/surfaces/app-recipes-page-jsx.md` (job, success, look, scope, ranges, layout, locked layout, settled decisions, direction contract). Ranges the demonstration data reaches: titles 2 words to 60 characters, 5 to 30 ingredients, letters with no recipes, a search with no matches.

## Craft floor
`/home/ubuntu/home/.agents/skills/impeccable/reference/craft-floor.md` — read the Refuse list and hold the screenshots against it.

## Build path line
Code-led build of an Operate surface, no image generation existed, no detector ran.

## Rasters shipping on this page
`public/apothecary/julia-logo.png` (locked logo, unchanged copy) and `app/icon.png` / `app/icon1.png` (locked Julia tab icon, rendered at 192 and 512). Provenance for all three is in `public/apothecary/SOURCES.md`.
