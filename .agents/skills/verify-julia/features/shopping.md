# Shopping list

The household's one shopping list at `/shopping`, live on every phone and usable with no signal. A preview keeps a practice list in the browser instead and never calls Firebase.

**Driven by** `tests/household/shopping.e2e.ts`, in a plain local run, and `tests/decisions/shopping.e2e.ts`, in a plain local run and on the demonstration library.

## Sub-features

- `shopping-add`: typing and Add or Enter puts the item under its store aisle. Aisles come in a fixed order, and unknown words go to Miscellaneous.
- `shopping-tick`: a tick is saved at once, stays in place with Undo for 2.5 seconds, then moves to Done.
- `shopping-clear`: Clear completed asks first, then removes what is ticked.
- `shopping-offline`: with no signal it opens, takes changes and sends them when the signal returns.
- `shopping-reporting`: a refused change (also after a reload), an unreadable list, a device that will not keep the list or the pages, and a sign-out that leaves data behind are sent to `/api/recipe-events`, and held on the device until Sentry or Axiom has it.

## How to get to it (user POV)

`Shopping List` on the toolbar, or on the home page.

## Driving it with Playwright CLI

`pw open --browser chromium "$RUN_URL/shopping"`, sign in (not on a preview), type in `Add an item` and press Enter.

## Gotchas

- "No signal" is only real in a browser taken offline; a stopped server alone does not show it.
- `next.config.mjs` turns Next's development debug channel off, without which a development page reloaded offline never starts.
