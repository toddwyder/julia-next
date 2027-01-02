# Julia verification map

Julia's user features. Each file says what the feature is, how a user reaches it, how to drive it and what proves it works. Each feature names the e2e file in `../tests/` that drives it, and whether that file runs against a preview, locally, or both.

| Feature | File | e2e file | Runs |
| --- | --- | --- | --- |
| Home page: name, version, welcome line | [home-content.md](home-content.md) | `tests/home.e2e.ts` | Preview and locally |
| Recipes: sign in, add one, find it, share it with the other member | [recipes.md](recipes.md) | `tests/household/*.e2e.ts` | Locally only |
| Import: paste a link or a page's text, review, Keep or Discard | [import.md](import.md) | `tests/import.e2e.ts`, `tests/household/import.e2e.ts` | Preview and a local demo server, plus locally |
| AI reading: check it, Keep, cook with per-step amounts | [recipe-reading.md](recipe-reading.md) | `tests/household/reading.e2e.ts` | Locally only |
| Vintage look: fonts, colours, masthead | [vintage-look.md](vintage-look.md) | `tests/vintage.e2e.ts`, `tests/household/recipe-form-look.e2e.ts` | Preview and a local demo server, plus locally |
| Settings on the toolbar, and Icons to make inside it | [settings.md](settings.md) | `tests/household/settings.e2e.ts`, `tests/decisions/settings.e2e.ts` | Locally, and the decision also on a local demo server |
| Shared shopping list: add, tick, Undo, clear, aisles, no signal | [shopping.md](shopping.md) | `tests/household/shopping.e2e.ts`, `tests/decisions/shopping.e2e.ts` | Locally, and the decisions also on a local demo server |
| Install manifest and icons | [installation-metadata-assets.md](installation-metadata-assets.md) | `tests/install.e2e.ts` | Preview and locally |
| Written-recipe Cook mode | [written-cook-mode.md](written-cook-mode.md) | `tests/apothecary.e2e.ts`, `tests/household/library.e2e.ts` | Preview and isolated household |
| Apothecary Library and Recipe pages | [apothecary.md](apothecary.md) | `tests/apothecary.e2e.ts` | Preview and a local demo server |
| Recipe total time and servings: typed in, changed, found, left out | [recipes.md](recipes.md) | `goals/recipe-times.e2e.ts` | As the test account, in its own small library, by hand: `pnpm test:e2e:goals` on emulators, and on the test site when named (the config file says how). Not in CI |
| A recipe at another size and in other units | [recipes.md](recipes.md) | `goals/servings-units.e2e.ts` | As the times goal. Not in CI |
| Cook mode, step by step at the chosen size | [written-cook-mode.md](written-cook-mode.md) | `goals/cook-mode.e2e.ts` | As the times goal. Not in CI |
| A recipe to the shopping list, with a pantry staple left off | [shopping.md](shopping.md) | `goals/recipe-to-list.e2e.ts` | As the times goal. Not in CI |
| The menu of a shopping line, and what a line shows | [shopping.md](shopping.md) | `goals/shopping-menu.e2e.ts` | As the times goal. Not in CI |

`tests/household/contrast.e2e.ts` walks every main screen at phone width in light and dark, saves a screenshot of each and fails on text below WCAG AA. A new screen or message belongs in it.

`tests/household/` writes to the Firebase emulators, so it runs only in a local run. A run given `JULIA_VERIFY_URL` takes `tests/*.e2e.ts` alone and starts nothing, so it can never reach Firebase.

## Before any feature

Run the suite for this build, or drive it by hand:

1. `node .agents/skills/verify-julia/verify-julia.mjs launch` (or `launch --url <address>` for a deployed build).
2. Load the run into the shell and define the browser shortcut:

   ```bash
   eval "$(node -e 'const r=require(process.argv[1]);console.log(`RUN_URL=${r.url} RUN_SESSION=${r.session} EVIDENCE=${r.evidenceDir}`)' "$(node .agents/skills/verify-julia/verify-julia.mjs run-file)")"
   pw() { npx --no-install playwright cli "-s=$RUN_SESSION" "$@"; }
   ```

3. `node .agents/skills/verify-julia/verify-julia.mjs doctor` must exit 0.
4. `pw open --browser chromium "$RUN_URL"`.

Use only `$RUN_URL` and `$RUN_SESSION`. Save every file under `$EVIDENCE`. Finish with `node .agents/skills/verify-julia/verify-julia.mjs cleanup`.

To run a feature's e2e file against that address, run `node .agents/skills/verify-julia/verify-julia.mjs test .agents/skills/verify-julia/tests/<file>.e2e.ts`. It sets `JULIA_VERIFY_URL` from the run and appends the output to `$EVIDENCE/e2e-run.txt`. A local run also sets `JULIA_VERIFY_HOUSEHOLD=1`, because the emulators it started hold the household library.

When you add a user-facing feature, add a file here with the same four sections (`Sub-features`, `How to get to it (user POV)`, `Driving it with Playwright CLI`, `Gotchas`), add its e2e file to `../tests/`, say where it runs, and add a row to the table.
