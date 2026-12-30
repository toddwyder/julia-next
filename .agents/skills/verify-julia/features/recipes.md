# Julia recipes: sign in, add one and find it by title

The Library lists the household's recipes, alphabetical by title. Add recipe adds one, and each recipe opens at its own address with the typed text unchanged. The recipe pages open only for a Google account on the household list.

**Driven by** `tests/household/edit.e2e.ts`, `tests/decisions/edit.e2e.ts`, `tests/household/delete.e2e.ts`, `tests/household/sign-in.e2e.ts`, `tests/household/library.e2e.ts`, `tests/household/saving.e2e.ts` and `tests/household/recipe-form-look.e2e.ts`, in a local run only: they sign in and write, so they need the Firebase emulators, which the config starts and a preview has none of.

## Sub-features

- `recipe-sign-in`: a signed-out browser sees the button `Sign in with Google` and the line `The recipe library is private to the household.` on `/recipes`, `/recipes/new` and any recipe address, and no form or search. A signed-in member sees the library and a notice reading `Signed in as <email>` with a `Sign out` button.
- `recipe-household-only`: a Google account outside the household is turned away with `<email> is not part of this household.`, is signed out, and is reported as `{ action: 'sign-in', outcome: 'turned-away' }`. A reload shows the sign-in again.
- `recipe-library-list`: `/recipes` shows a `ul` with `aria-label="Recipes"`, one link per recipe whose text is the recipe title, alphabetical by title.
- `recipe-search`: the input labelled `Search your collection` matches any part of a title in any case. An empty or whitespace-only search shows every recipe.
- `recipe-add`: `/recipes/new` has the fields `Recipe Title`, `Ingredients` and `Instructions`, the button `Save Recipe` and the link `Cancel`. A save opens the new recipe at `/recipes/<id>`.
- `recipe-edit`: a kept recipe has the link `Edit`, which opens `/recipes/<id>/edit` with the title, each ingredient (icon, amount, unit and name when Julia has read the recipe, otherwise the line as text) and each step. `Save` replaces the stored recipe and returns to it. `Cancel`, or leaving the page, changes nothing. An empty title is refused with `A recipe needs a title.` When two members save the same recipe, the last save wins.
- `recipe-delete`: a kept recipe has the button `Delete`, which asks `Delete “<title>”?` before anything happens. `Cancel` changes nothing. `Delete recipe` removes it for the household and returns to `/recipes`; shopping items from it stay. A refused delete, or one with no connection, says `Julia could not delete this recipe.`, keeps the recipe and is reported as `{ action: 'delete', outcome: 'failed' }`.
- `recipe-cancel`: `Cancel` goes back to `/recipes` and writes nothing.
- `recipe-double-save`: saving the same form twice, by a double click or two submits in one task, still gives one recipe.
- `recipe-detail-verbatim`: `/recipes/<id>` shows the title, the ingredients and the steps exactly as they were typed, including leading and trailing spaces, blank lines and a trailing newline. The one exception: a line that is a name and then a measured amount, such as `flour 1/2 cup`, is shown amount first (`lib/amount-first.ts`); the stored words do not change. The three elements carry `data-testid` `recipe-title`, `recipe-ingredients` and `recipe-steps`; the last two use `white-space: pre-wrap`.
- `recipe-reload`: a reload, a bookmark or a shared address of `/recipes/<id>` shows the same recipe, because the address is a real route and the recipe is read from the household library.
- `recipe-move`: recipes kept in this browser under the `localStorage` key `julia.recipes.v1` move into the household library on sign-in, are reported as `{ action: 'move', outcome: 'ok', count: n }`, and the browser's copy is removed.
- `recipe-save-failure`: a save that cannot reach the library says `Julia could not save this recipe.` and keeps the form, and is reported as `{ action: 'save', outcome: 'failed' }`; pressing Save again once the connection is back stores one recipe.

## How to get to it (user POV)

- Every page has the masthead at the top: the Julia logo (link named `Julia`) goes home, the `Library` tab goes to `/recipes`.
- A signed-out Library offers `Sign in with Google`. The Google popup comes from the Auth emulator, where any email and password is accepted; the household is the two addresses in `tests/household/household.ts`.
- Signed in, `Add recipe` opens the form. A recipe row opens that recipe. Both members see the same library, because it belongs to the household rather than the browser.
- `Back to the Library` returns to the list; the browser's own Back button works too.

## Driving it with Playwright CLI

Preconditions: the steps in [README.md](README.md#before-any-feature) are done and the browser is open at `$RUN_URL`.

- **Sign in.** `pw goto "$RUN_URL/recipes"`, click `Sign in with Google`, then in the popup `Add new account`, the email `todd@household.test`, and `Sign in with Google.com`. The Library appears with the `Signed in as todd@household.test.` notice. The emulator's household is set by `resetHousehold()` in `tests/household/household.ts`; run it through the e2e files below if the household is missing.
- **Add a recipe.** Run `pw goto "$RUN_URL/recipes/new"` and `pw snapshot --filename "$EVIDENCE/new-form.yml"` to get the refs of `Recipe Title`, `Ingredients`, `Instructions` and `Save Recipe`. Fill them by ref, typing the values you will compare later, for example `pw fill <title-ref> "  Coq au Vin  "`, then `pw click <save-ref>`. Save the typed values to `$EVIDENCE/typed.json` yourself; the page is the thing being checked.
- **Read the recipe back.** The address is now `/recipes/<id>`. Run `pw reload`, then
  `pw --raw eval "JSON.stringify(['recipe-title','recipe-ingredients','recipe-steps'].map(id => [id, document.querySelector('[data-testid=\"' + id + '\"]').textContent]))" > "$EVIDENCE/recipe-detail.json"`.
  Compare that file with `$EVIDENCE/typed.json`: every string must be identical, character for character.
- **Find it by title.** Run `pw goto "$RUN_URL/recipes"`, `pw fill <search-ref> "COQ AU"` and `pw snapshot --filename "$EVIDENCE/library-search.yml"`. One row remains and its text is the whole title. Click the row and read the three elements again.
- **Screenshot.** Run `pw screenshot --filename "$EVIDENCE/recipe-detail.png"` on the detail page.
- **Console.** Run `pw console error > "$EVIDENCE/console-errors.txt"`. The file must list no errors.
- **e2e files.** Run `node .agents/skills/verify-julia/verify-julia.mjs test .agents/skills/verify-julia/tests/household`. It must end with `exitCode=0`.
- **Side effects.** The run writes to the Auth and Firestore emulators, which hold nothing real. Empty them with `resetHousehold()` between runs; the e2e files do it before every test.

## Gotchas

- Text fidelity is the whole feature. `toHaveText` collapses whitespace, so the e2e files compare `textContent` strings instead. A trimmed comparison passes while the page is wrong.
- The recipe id is minted once, when the form mounts. That is what makes a double Save one recipe; re-minting it per submit would store two.
- Both pages read the library inside `useEffect`, because reading it during render would hydrate a different list than the server sent. The first paint says `Opening the household library...` and then `Loading your collection…`; wait for the `data-testid` elements before reading text.
- A run's emulators hold one household library, so the e2e config runs one worker. Each run has its own emulators on free ports, so runs do not see each other.
- The emulator's sign-in popup draws its account chooser before it can give it a click handler: the page's own script waits on `material-components-web` from unpkg.com, which is a blocking script on a slow network. A tap landing in that gap reports success and leaves the form closed, which on a slow machine looks like a tap that did nothing. `openSignInPopup()` waits for the popup's parsing to finish, which cannot happen before that script has run, before it taps `Add new account`. Do not tap the chooser without that wait.
- Two members at once is not something these files cover: a run gives each test one browser context, so the other member arrives by signing out and back in. Two tabs saving and moving at once is proven in the `verify-recipes-formally` skill against a TLA+ model.
- Unreadable or newer stored data throws instead of being overwritten, so a page that says it cannot read the library and still lists nothing has kept the data on purpose. Do not treat that as data loss.
