# AI reading: how much of each ingredient each step uses

On the review screen an AI can read the recipe into ingredients (quantity, unit, one clean name) and say how much of each ingredient every step uses. The person checks it, puts right what is wrong, and presses Keep. Cook mode then shows exactly what was read; where a step gives no amount, such as flour for dusting, it shows the name alone. A recipe with no reading cooks as before.

**Driven by** `tests/household/reading.e2e.ts` and `tests/household/cook-measures.e2e.ts`, in a plain local run, and `tests/decisions/`, in a plain local run and on the demonstration library. The local server has no AI key and sets `JULIA_AI_READ_FAKE=1`, so a hand-written stand-in (`lib/recipe-reading/stand-in.js`) reads its three sample recipes and refuses every other. No run here reaches the real AI.

## Sub-features

- `reading-ask`: the review screen sends the two boxes to be read as soon as it opens, once, and says `Julia is reading it…`. `Stop` ends it. `Try again`, or `Have the AI read it again` once a reading is shown, sends the boxes as they are then. Nothing is saved until Keep.
- `reading-check`: `How Julia read it` shows each ingredient line as written with what was read on the line below, red flags, and each step's uses with `uses all`, `uses half` or `no amount given`. A heading line has no boxes.
- `reading-edit`: the amount, unit, name and icon (or the basket) can be changed under each line. Flags and step amounts follow, and Keep stores the reading as left. An amount that is not a number holds Keep back.
- `reading-stale`: editing either box afterwards marks the reading out of date, and Keep stores the words alone. `Have the AI read it again` asks to be pressed twice when there are changes it would replace.
- `reading-heading`: a line that is only a heading is shown as a heading, and no step can use it.
- `reading-fail`: a refusal, a timeout, a server error or a lost connection is said in red, with the HTTP status when there is one, beside `Try again`. Keep still stores the words.
- `reading-icons`: each ingredient shows its own icon from `public/icons` on the review screen and the recipe page, and the basket when the AI found no matching icon or the reading was made before icons.
- `reading-icons-todo`: `/icons-todo`, linked from Settings ([settings.md](settings.md)), counts the ingredients that had no matching icon, most often first, and `Copy list` copies them.
- `reading-cook`: with a reading, each amount the step gives is put in front of the ingredient where the step first names it, ahead of the whole mention (`⅓ cup brown sugar`) and in place of "the" (`Beat 1 cup butter`). It follows in brackets for part of the whole (`half the sugar (¼ cup)`), a part such as `lemon juice`, or a divided or plus note. A step that gives or already states no amount is left as written, and the step's ingredients are listed under it.

## How to get to it (user POV)

`Import`, paste, `Read recipe`, fix the draft, check and correct the reading, `Keep`, then `Start cooking`.

## Driving it with Playwright CLI

The suite drives it end to end. By hand, launch with `JULIA_AI_READ_FAKE=1` in the environment and paste a sample recipe from the stand-in file under the headings `Ingredients` and `Method`.

## Gotchas

- The real AI runs only on the live site, signed in: a preview asks nobody to sign in, so it never uses the key.
- `firestore.rules` must be deployed to the household project before the live site can keep a recipe with a reading.
- The rules check only the outside of `reading`. `parseReading` checks its insides before a save and on every read.
