# Shopping list

The household's one shopping list at `/shopping`, live on every phone and usable with no signal. A preview keeps a practice list in the browser instead and never calls Firebase.

**Driven by** `goals/shopping-menu.e2e.ts` (the menu and what a line shows), `tests/household/shopping.e2e.ts` and `tests/household/add-to-list.e2e.ts`, in a plain local run, and `tests/decisions/shopping.e2e.ts`, in a plain local run and on the demonstration library.

## Sub-features

- `shopping-recipe`: Add to shopping list on a recipe shows a checklist at the chosen servings; pantry staples start unticked and only ticked lines go on. Recipe lines of one name are one row where their units fit. Under an item from one recipe stands its name; from several, "2 recipes", which opens their names and amounts. A reading is needed to add up: an unread recipe's lines go on as said.
- `pantry-staples`: Settings, then Pantry staples, adds and removes them. Each line of the checklist also has a pantry jar: tapping it adds the ingredient under the name the line wrote and unticks the line at once; tapping a filled jar removes it and ticks the line. Cancel keeps the change.
- `shopping-add`: typing and Add or Enter puts the item under its store aisle. Aisles come in the standard order until the household changes it, and unknown words go to Miscellaneous.
- `shopping-line`: the amount follows the name in the text; after a long name it stands behind the last word. Box, first line and menu are level at the top.
- `shopping-line-menu`: each unticked line has a menu: change name or amount, move to another aisle, or remove. A change is written to every item behind the line at once; the line then says what was typed, is never added to, and each recipe still says its own under it. Move does what a swipe does. Remove ticks the items at once, hides the line here and offers Undo for 5 seconds, then deletes them; if the page is closed, there is no signal or the delete fails, they stay under Done.
- `shopping-aisle`: swiping a row sideways with a finger (never the mouse) opens a list of aisles. The one picked is remembered for that name, by the whole household, and moves it at once. An item still under Miscellaneous is looked up again whenever the list is shown.
- `shopping-aisle-order`: Aisle order, under the list, moves aisles up or down to match the household's store, or goes back to the standard order. One order for the whole household; a refused save says so and is reported (`shopping-aisle-order`).
- `shopping-tick`: a tick is saved at once, stays in place with Undo for 2.5 seconds, then moves to Done.
- `shopping-clear`: Clear completed asks first, then removes what is ticked.
- `shopping-offline`: with no signal it opens, takes changes and sends them when the signal returns.
- `shopping-voice`: what is said to Google lands in the Keep list "Shopping list", and `scripts/keep-sync.ts` on the server moves it to Julia's. The screen warns when Google refuses the sign-in or nothing has been checked for three hours (`keep-sync` events). Not on a preview.
- `shopping-reporting`: a refused change (also after a reload; `shopping-edit` for the menu's), an unreadable list, staples (`shopping-staples`) or corrected aisles (`shopping-aisle`), a device that will not keep the list or the pages, and a sign-out that leaves data behind are sent to `/api/recipe-events`, and held on the device until Sentry or Axiom has it.

## How to get to it (user POV)

`Shopping List` on the toolbar, or on the home page.

## Driving it with Playwright CLI

`pw open --browser chromium "$RUN_URL/shopping"`, sign in (not on a preview), type in `Add an item` and press Enter.

## Gotchas

- "No signal" is only real in a browser taken offline; a stopped server alone does not show it.
- `next.config.mjs` turns Next's development debug channel off, without which a development page reloaded offline never starts.
