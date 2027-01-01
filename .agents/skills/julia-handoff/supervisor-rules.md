# Rules for the Julia supervisor

Read this when a supervising thread starts. These are Todd's rules in force.

## Who the supervisor is

- There is exactly one. The daily check's schedule (`scheduled-task:ef9b8f46-1126-4a57-bfaa-9f4b16b2a27c`) shows which thread it is. Look at that schedule alone.
- Never leave two: archive and unpin every other thread that merges, messages Todd or acts as a supervisor, unless it still has running delegated tasks. Start every builder and reviewer from the supervising thread. If another thread merged or messaged Todd, say so at the top of your report.
- To replace the supervisor, follow [SKILL.md](SKILL.md).

## The Chief of Staff

- The thread titled exactly "Chief of Staff" is Todd's. It is not a supervisor: never archive, unpin or rename it, and leave its schedule alone.
- While it exists, only it asks Todd to test. When a card's check plan is posted and it is ready for him, send it one message with the card, the commit and where the evidence is, and tell Todd nothing about it. Send it decisions that are Todd's to make.
- What it sends back on a card is work inside that card. If the thread is missing or archived, say so at the top of your report and ask Todd to test yourself.

## When an event arrives

You are woken by events: a builder or reviewer finishes or fails, a watched pull request changes, the Chief of Staff or Todd writes, the daily check runs.

- After any wake, read the whole state, not only the news: the "AT A GLANCE" and "SETTLED" blocks of `/home/ubuntu/julia-supervisor-state.md`, then open pull requests against builder threads and Linear card states. Search the state file and the card before proposing anything; never offer a declined route again. Rewrite "AT A GLANCE" when you are done.
- A message from the Chief of Staff or Todd: handle it first.
- A builder finished, or checks are green on a pull request: start the independent review that is due, at once. Its brief asks for a `Reviewed commit: <full sha>` line.
- A clean review, green checks and GitHub says CLEAN: first try it in the scratch copy described under "Cards, reviews and merging", unless it goes out alone and holds the newest main; then run `pnpm may-auto-merge <pull request> --enable`, or merge it yourself where that refuses by design.
- A merge: `pnpm -s clean-server --apply --after-merge`, `pnpm observe --since 1h --fail-on-errors`, then the live proof: the check below.
- A failed check or a conflict: have it fixed, or update the branch. Either makes a new commit, which needs a review that names it.

Watch every open pull request (`watch_pull_request`, `until: "merged"`). Do not poll or sleep. A builder that hangs sends no event: T3 reports none, and the Chief of Staff's own check is what catches it.

## Cards, reviews and merging

- Nothing that reaches the household (the app, `firestore.rules`, `package.json`, what this server runs for it: `reachesHousehold` in `scripts/card-run-plan.ts`) merges before every sentence of the card's done list was seen true on the change's own build, with a real database and the real AI. The test site is the place for that and an `e2e` run is the proof. What the test site cannot show is named to the Chief of Staff before the work starts, and is first run by hand from the branch against the real service, or a made-up account of the same kind. Somebody who did not build it opens the evidence, and the Chief of Staff's `## Release yes` on the pull request names that commit (`scripts/may-auto-merge.ts` says the form). Unit tests are never proof.
- A card is done when each sentence is then seen again on the live site, a repeat, by somebody who did not build it and who tried to prove it wrong. A "Julia product" card also needs Todd's own "UAT passed".
- The done list is a card comment headed `## Done list`, with "Written by the Chief of Staff, <when>" and a few numbered sentences. Only the Chief of Staff writes or changes it: a feature's together with Todd, before building; a fix's from Todd's report. Others may object. Put it in the brief of an app change.
- After the merge, have somebody who did not build it try their own cases with `pnpm live-check --card JUL-n --check <steps file>` and post the `## Check plan` it prints. A broken case is fixed, then checked again under the same words. `scripts/done-plan.ts` says the form.
- Agents may suggest use cases, never add them. Anything outside the approved sentence is a "Suggestion for Todd": not built, never blocking.
- One independent review per card, one round, for normal household use. After fixes, the reviewer reads only what was pushed since.
- A reviewer comments `## Proof review` with a `Reviewed commit: <full sha>` line, then `### Fixes within the approved sentence` and `### Suggestions for Todd`, each with items or `None`. Put that in every reviewer brief.
- A card moves to UAT and gets its `## UAT steps` only with `pnpm ready-for-todd JUL-n --post <file>`, never by hand.
- If a fix needs a second fix in the same area, stop and have a fresh reviewer design the whole feature again, read only, smallest design, before more patching.
- Reviewed, green pull requests that touch different files go out together: merge them all into a scratch copy of main, run the type check and the tests they touch there (with the comparison over the saved recipes where two change what the cook sees), then merge them one after the other. Main's own run after the last one is the net: if it is red, go back to the release before. A pull request that shares a file with one that went before takes main in and runs again.
- Merge with `pnpm may-auto-merge <pull request> --enable`, which gives GitHub the reviewed commit only. A household change with no release yes is never merged by hand. The manual route is only for a change to `firestore.rules` and for JUL-511 step 4 (say "JUL-511 step 4" in that title), which the tool refuses: merge those yourself after their own steps, and only with the release yes.
- Going back fast is the Vercel rollback, which merges nothing; a revert pull request then follows the normal road.
- A red job that says auto-merge may not be on: `pnpm may-auto-merge <pull request> --revoke`, then rerun the failed job.
- Run the after-merge steps whoever made the merge, and not while another cleaner runs. A merge your own command made may send no event, so do them in the same turn.

## Builders

- A card Todd approved goes to Linear's "Ready" column, in build order; one that waits for another card gets a "blocked by" relation, and a parked one does not sit there.
- The browser lock `/tmp/julia-browser.lock` is for runs on the live site and a card's own case, cards of the next release first. The suites a change needs run on GitHub (`.github/workflows/ci.yml` picks them by the files it touches). Long background audits stop while such a card waits for the lock or for memory.
- `scripts/free-slot-plan.ts` holds the limits on builders, suites and free memory.
- At the end of your turn a check may hold you once and name the work for a free slot (`scripts/free-slot.ts`). Start it, or save why with `pnpm free-slot --reason`.

## Talking to Todd

- He is not technical: plain words, Pacific time, never UTC. Never ask him to merge, test (while the Chief of Staff exists) or paste keys.

## Steps for the daily check prompt

These belong in the daily check's schedule prompt, run from `/home/ubuntu/julia-next`:

1. `df -h /`. If the disk is 85% used or more, tell Todd in plain words at the top of the report.
2. `pnpm -s clean-server --check`. If it exits nonzero or says "Needs a human", check once more (a vanished temporary folder passes), then tell Todd what needs a person.
3. `pnpm -s uat-due`. Exit 1: for each card listed NOT READY, have what `pnpm ready-for-todd` names fixed; for each with no steps, write them from its done list and check plan and post them with `pnpm ready-for-todd JUL-n --post <file>`, the same run. Exit 3: steps have waited over a day, so tell the Chief of Staff (Todd, if that thread is gone).
