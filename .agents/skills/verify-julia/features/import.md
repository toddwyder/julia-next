# Import: paste a link or a page's text, review, then Keep or Discard

Import brings a recipe in from its web link, or from the text of its page. A site that blocks links says so and points to the Send to Julia bookmark button. Everything is checked on a review screen first, and only Keep saves.

**Driven by** `tests/import.e2e.ts`, against a preview or a local server started with `JULIA_VERIFY_DEMO=1`, and `tests/household/import.e2e.ts` in a plain local run, which serves its own recipe page and writes to the emulators. `tests/household/share.e2e.ts` opens the share address directly, as Android would; that "Julia" is in the Android Share menu and that tapping it opens her is shown only by Todd's UAT. `tests/decisions/import.e2e.ts` runs in both.

## Sub-features

- `import-link`: a link to a page that publishes its recipe opens the review with title, serves, total time, ingredients, preparation and source filled in.
- `import-refused`: a site that refuses, or a page with no recipe Julia can pick out, says so, keeps and shows the link, clears the box and puts the cursor in it. Text pasted next keeps that link as its source.
- `import-saved-copy`: a recipe that came from a saved copy rather than the site says so on the review's `From` line, with the day a saved copy was captured.
- `import-text`: a whole copied page, menus and comments included, opens the review. Lines that fit nowhere are under `Left out (N lines)`, folded when there are many, and opened with a warning when they look like more of the recipe. Lines left out between the steps, or after them when nothing was served yet, are listed at the top of the review.
- `import-nothing-found`: text with no recipe in it still opens the review, with every line under Left out and a sentence saying so.
- `import-keep`: Keep needs a title, and ingredients or preparation. It asks once before keeping a recipe without one of the two. Enter in a one-line box does not keep. It opens the kept recipe; Back does not offer it again. Pressing it twice, or again after a failure, stores one recipe.
- `import-discard`: Discard returns to an empty box and saves nothing.
- `import-same-link`: a link already in the library answers `You already have this: <title>` with a link to it. Scheme, `www.`, tracking parameters and the part after `#` do not make a link different. A recipe with a name, or the same ingredients and steps, already in the library is asked about at Keep. Both can be overruled.
- `import-share`: with Julia on an Android home screen, sharing a page to her opens `/recipes/import` with the link in the address (`shared-title`, `shared-text`, `shared-url`), and she reads it at once, as a pasted link. A share with no web link says so. Signed out, the review opens after sign-in.
- `import-comeback`: a reload, or the browser loading a dropped tab again, brings back the box or the review with its corrections. Opening Import any other way starts with an empty box.
- `import-facts`: serves, time and source show on the recipe page and in the library, `Under 30 minutes` counts the time, and search finds the site's name.

## How to get to it (user POV)

Press `Import` in the masthead, or beside `Add recipe` under the search box on a phone. Paste, press `Read recipe`, fix anything wrong, then press `Keep` or `Discard`.

## Driving it with Playwright CLI

1. Run "Before any feature" in [README.md](README.md). For a preview's library launch with `JULIA_PREVIEW_DEMO=1`, or point at a preview.
2. `pw goto "$RUN_URL/recipes/import"`, then `pw snapshot --filename "$EVIDENCE/import.yml"` for the refs.
3. Paste a real copied page into the box with `pw fill <box-ref>`, press `Read recipe`, and `pw screenshot --full-page --filename "$EVIDENCE/import-review.png"` at 390 and 1440 wide.
4. Change the title, press `Keep`, and screenshot the recipe. Go to `/recipes`, search for it, and `pw reload`: it is still there.
5. Import again and press `Discard`: the library count does not change.
6. `pw console error > "$EVIDENCE/console-errors.txt"` must list nothing.

## Gotchas

- A preview keeps imports in this browser under `julia.practice-library.v1`. It is never `julia.recipes.v1`, because signing in moves that key into the household library.
- Next keeps a page's state while another page is on screen. Leaving Import forgets the half-finished import, so it is not there on return.
- `/api/recipe-import` reads 127.0.0.1 only when the app runs against the emulators. A local server started with `JULIA_PREVIEW_DEMO=1` alone refuses it, like every other private address.
- For a refused page the Internet Archive is asked for a saved copy (`lib/other-sources.ts`), but only when the link is a plain public one: https, no sign-in, no query beyond the listed tracking keys, and a path of plain words and numbers. A local run against the emulators does not ask it, and no test stands in for it: `pnpm live-check` with a refused link is what drives that path, and `--button` drives the bookmark button on a real site.
- On a preview anyone may ask for a page to be read. Elsewhere only a household member or the test household (`lib/test-household.ts`) may, and both count against one daily limit.
- Whether a real site lets Julia read it depends on where the server is, so check that on a preview, not on a local server.
