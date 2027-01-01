# Scripts and services that read the household project

As of 30 Dec 2026. The free plan allows 50,000 document reads a day, starting again at midnight
Pacific. `pnpm observe` shows how many are used.

## keep-sync (service `julia-keep-sync`)

**About 60 reads an hour until somebody signs in, about 1,500 a day.** Worked out from the code, not
measured: one look for a new sign-in every 60 seconds, and a round every 15 minutes.

It used to be about 700 an hour, a third of the allowance, measured on Google's usage graph on
30 Dec: nobody had ever signed in on this server, and the sync looked for a sign-in every 5 seconds.

Signed in and working it should cost about 40 an hour (worked out from the code, not measured): one
read a round, every 90 seconds, and the shopping list only when Keep has a new line. If Google
refuses a saved sign-in (`rejected`), it looks for a new one every 5 seconds: 720 an hour.

## Everything else

| What | Reads of the household project |
| --- | --- |
| `pnpm backup` (the daily check runs it) | Every kept document once a run: 7 in the copy of 29 Dec. |
| `pnpm live-check`, card runs, `pnpm daily-check` | The test household's collections and the daily counts. Refused or stopped at the agents' daily limit (`scripts/doorway.ts`). |
| The cookbook recipe importer (job `recipe-import`) | About 1,500 a run: the library once before and once after. Not held to the agents' limit, so that it is never stopped halfway. |
| `pnpm smoke` | The test household's collections, once a run. Run by hand. |
| `pnpm restore` | By hand, after a loss. |
| `scripts/sync-timing.ts` | None: it is refused there (`scripts/doorway.ts`). |
| `pnpm repeat-e2e`, the browser tests | None: emulators. |
| `record-proof`, `prove-household-rules` | None: the proof project or emulators. |
| `pnpm observe`, the read guard | None: Google's usage numbers are not document reads. |

The app itself, open in a browser, reads too. It is not a script and is not counted here.
