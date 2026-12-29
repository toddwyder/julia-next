# Written-recipe Cook mode

Cook on a phone from an existing recipe, one nonblank instruction line at a time. Written quantities, instructions and blank lines are not altered. The whole as-written ingredient list is available while cooking; For a recipe with no AI reading, Julia does not infer step ingredients. A recipe with one is covered in [recipe-reading.md](recipe-reading.md). Progress is device-local and scoped to the recipe.

## Sub-features

- From a written recipe with at least one nonblank instruction line, Start cooking opens the first step or restores the last valid step.
- A microphone button beside Start cooking, "Start cooking and listen", opens cook mode with Voice already listening. Refused or unsupported, cook mode still opens and says why; unsupported is reported as `voice` too. Driven by `tests/household/voice-control.e2e.ts`.
- Previous and Next travel in original line order without including blank or whitespace-only lines; the unavailable boundary button is disabled. A recipe without a step has no Start cooking control.
- While cook mode is open the screen does not dim or lock, again after switching away and back; leaving cook mode lets it sleep. Driven by `tests/household/wake-lock.e2e.ts`.
- Voice starts the browser's speech recognition and shows Listening. "next" or "next step" moves on, "back", "go back" or "previous" moves back, anything else, including extra words or numbers, is shown and moves nothing. Five sessions cut off in a row with no speech or silence between stop listening and are reported. A browser without it, or a refused microphone, gets a plain message and the buttons work; a failure is reported as `voice`. Listening stops on leaving cook mode. Driven by `tests/household/voice-control.e2e.ts`.
- Ingredients as written expands and collapses without moving the current step. Exit cooking restores the entire original recipe view.
- A synthetic written recipe in the demonstration library uses the same Cook mode as an actual saved written recipe. It is clearly marked Synthetic and does not mount the household provider.

## How to get to it (user POV)

In a preview, open Library and find Lemon Herb Chickpeas. In a household emulator run, use Add recipe and save a title, original ingredient lines and multiline instructions containing a blank line. Return to Library and search for the recipe. Open it and press Start cooking.

## Driving it with Playwright CLI

Follow Before any feature in [README.md](README.md). At 390 × 844, search for the recipe and open it. Snapshot the reading view, including ingredients and original steps. Press Start cooking, record Step 1 of 3 and Previous disabled, press Next, open and close Ingredients as written, compare the original text exactly, and confirm Step 2 is retained. Press Next until the last step and confirm Next disabled. Press Previous and Exit cooking, then compare the full reading view with the original. Return to Library, open the recipe and reload; Start cooking must resume Step 2. Open another recipe and confirm its progress is unaffected. Capture screenshots and console results. The synthetic preview must not use Firebase; the household run must preserve both recipes' emulator records.

`tests/apothecary.e2e.ts` and `tests/household/library.e2e.ts` drive these journeys on their respective modes. The existing linked-recipe Cook mode stays covered by `tests/apothecary.e2e.ts`.

## Gotchas

- The Add recipe form defines one instruction line as one step. Keep the original strings unchanged, including whitespace; skip blank lines only in Cook mode.
- Persistence lives in localStorage, not the household library. Reuse the browser context for leave/reopen/reload. No timers, metric conversions, or inferred ingredient links are in this slice.
