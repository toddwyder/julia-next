# Apothecary look: Library and Recipe pages

The recipe pages carry the locked Apothecary 1750 look: sage masthead, parchment ground, jar-label entries, hand-drawn step cartouches. The locked compositions are `.impeccable/mocks/decision/library-locked.html` and `.impeccable/mocks/decision/recipe-page-locked.html`. The system is recorded in `DESIGN.md` and its token sidecar `.impeccable/design.json`.

**Driven by** `tests/apothecary.e2e.ts`, against a preview, or against a local server started with `JULIA_VERIFY_DEMO=1`. A plain local run serves the household library instead, so it leaves this file out.

## Sub-features

- **apothecary-shell**: on `/recipes*` the sage masthead is 112px tall on desktop and 76px on phone, with a 4px madder rule under it, the cream-on-sage Julia logo, and the five menu destinations. Library is the active tab; Lab, Menus and Prep List announce they are not available yet.
- **library-list**: one centred column of pasted jar labels, each with the title, `N min · serves N`, and up to four key ingredients. Letter heads are madder italic IM Fell English with a sage rule.
- **library-search**: typing narrows the list across title, ingredients and source. "Under 30 minutes" narrows further.
- **library-alphabet**: the A–Z strip jumps to a letter head. Letters with nothing under them are disabled.
- **library-recents**: "Recently opened" keeps the last five recipes in this browser.
- **apothecary-recipe**: parchment recipe page with the left-aligned title, `← Library`, "Serves N" as written, the full ingredient list with the engraved basket beside every row, and each step in its own cartouche carrying that step's ingredients.
- **apothecary-stopped-step**: the last step looked at keeps a madder ring and the words "You stopped here" after leaving the page and coming back.
- **apothecary-nutrition**: nutrition sits at the bottom of the recipe page, open, with score, glycemic load and per-serving values.

## How to get to it (user POV)

Open Library from the menu. Type in the search box, or press a letter in the A–Z strip on the right. Press a jar label to open the recipe. On the recipe, press "Start cooking" to walk the steps; leave the page and come back to see where you stopped.

## Driving it with Playwright CLI

1. Run "Before any feature" in [README.md](README.md).
2. `pw goto "$RUN_URL/recipes"`, `pw resize 1440 900`, `pw screenshot --filename "$EVIDENCE/library-1440.png"`, then `pw resize 390 844` and `pw screenshot --filename "$EVIDENCE/library-390.png"`. Repeat with `--full-page` for the whole page.
3. `pw click "input[type=search]"`, `pw type "cuc"`, `pw screenshot --filename "$EVIDENCE/library-search-cuc.png"`. Clear it, then `pw click 'a[aria-label="Jump to H"]'` and screenshot the jump.
4. `pw goto "$RUN_URL/recipes/demo-crackers"`. Screenshot at both sizes; screenshot the ingredients list and one step cartouche by scrolling.
5. Stopped step: press "Start cooking", press "Next twice", go to `$RUN_URL/recipes` and back to the recipe; "You stopped here" is still on the same step. The keys are `julia.recipe-ui.v1:<scope>:step:<id>` and `...:opened:<id>` in localStorage.
6. Run the drift check: `JULIA_VERIFY_URL="$RUN_URL" pnpm run test:e2e -- .agents/skills/verify-julia/tests/apothecary.e2e.ts`.

## Gotchas

- The Apothecary pages are only reachable in the demonstration dataset, which is served outside production. Drive them with `JULIA_VERIFY_DEMO=1 pnpm run test:e2e -- tests/apothecary.e2e.ts`, which starts a local server on that dataset. To drive them in the Playwright CLI instead, launch with `JULIA_PREVIEW_DEMO=1 node .agents/skills/verify-julia/verify-julia.mjs launch` and open that address.
- The demonstration dataset is synthetic. Its entries carry a "Synthetic" provenance line and it never mounts the household gate, so it cannot touch household storage.
- Changing the number of demonstration recipes breaks the counts in `tests/apothecary.e2e.ts`. Update the dataset and the spec together.
- `playwright cli open` starts a fresh browser context, so localStorage does not carry across it. Check history persistence inside one session.
- `/recipes/new` shows "Preview only" instead of the manual-entry form. Import works on a preview and keeps recipes in that browser only; see [import.md](import.md).
