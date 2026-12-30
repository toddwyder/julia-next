# Scripts and services that read the household project

As of 30 Dec 2026. The free plan allows 50,000 document reads a day, starting again at midnight
Pacific. `pnpm observe` shows how many are used.

## keep-sync (service `julia-keep-sync`)

**About 700 reads an hour now, about 16,500 a day, a third of the allowance.** Measured on Google's
usage graph: 11 to 14 reads of a missing document every minute, through a quiet night.

Why: Google is refusing the saved sign-in (`keep sync: Google Keep: rejected` in its journal). While
it waits for a person, `pause()` in `scripts/keep-sync.ts` looks for a new sign-in every 5 seconds,
and a look that finds nothing still costs one read: 720 an hour.

Signed in and working it should cost about 40 an hour (worked out from the code, not measured): one
read a round, every 90 seconds, and the shopping list only when Keep has a new line.

What could lower it, not done here:

1. Sign in again on the site's Settings, Voice adding page. No code. 720 an hour becomes about 40.
2. Look every 60 seconds instead of 5 while waiting: 720 becomes 60, and a new sign-in is taken
   within a minute.
3. Or stop looking once it has waited a day, and say so.

## Everything else

| What | Reads of the household project |
| --- | --- |
| `pnpm backup` (the daily check runs it) | Every kept document once a run: 7 in the copy of 29 Dec. |
| `pnpm live-check`, card runs, `pnpm daily-check` | The test household's collections and the daily counts. Refused over 30,000 reads used, stopped at 40,000. |
| `pnpm smoke` | The test household's collections, once a run. Run by hand. |
| `pnpm restore` | By hand, after a loss. |
| `scripts/sync-timing.ts` | None: it is refused there (`scripts/repeat-guard.ts`). |
| `pnpm repeat-e2e`, the browser tests | None: emulators. |
| `record-proof`, `prove-household-rules` | None: the proof project or emulators. |
| `pnpm observe`, the read guard | None: Google's usage numbers are not document reads. |

The app itself, open in a browser, reads too. It is not a script and is not counted here.
