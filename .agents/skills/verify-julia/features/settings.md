# Settings

The toolbar has a Settings destination. It opens `/settings`, a page that lists the settings entries. The one entry is `Icons to make`, which opens `/icons-todo`.

**Driven by** `tests/household/settings.e2e.ts`, in a plain local run, and `tests/decisions/settings.e2e.ts`, in a plain local run and on the demonstration library.

## Sub-features

- `settings-toolbar`: `Settings` is on the toolbar at laptop and phone widths, and is the current destination on `/settings` and `/icons-todo`.
- `settings-page`: `/settings` lists `Icons to make` with a line saying what it is. The household sign-in guards it as it does the Library.
- `settings-back`: `/icons-todo` has a `← Settings` link.

## How to get to it (user POV)

`Settings` on the toolbar (at the bottom of the screen on a phone), then `Icons to make`.

## Driving it with Playwright CLI

`pw open --browser chromium "$RUN_URL/recipes"`, then click `Settings` in the Main navigation, then the `Icons to make` link.

## Gotchas

- The home page keeps its own small toolbar, which has no Settings.
