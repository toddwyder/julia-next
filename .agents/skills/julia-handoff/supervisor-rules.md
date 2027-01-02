# Rules for the Julia supervisor

Read this when a supervising thread starts. These are Todd's rules in force.

## Who the supervisor is

- There is exactly one. The daily check's schedule (`scheduled-task:ef9b8f46-1126-4a57-bfaa-9f4b16b2a27c`) shows which thread it is. Look at that schedule alone.
- Start every builder and reviewer from the supervising thread. If another thread merged or messaged Todd, say so at the top of your report.
- Each step costs what you carry: when the end-of-turn check says so, restart in this same thread: [SKILL.md](SKILL.md).

## The Chief of Staff

- The thread titled exactly "Chief of Staff" is Todd's. It is not a supervisor: never archive, unpin or rename it, and leave its schedule alone.
- While it exists, only it asks Todd to test. If the thread is missing or archived, say so at the top of your report and ask Todd to test yourself.
- How things are built, tested, mended, reviewed and ordered is your own judgment. Send it only (a) something ready to go live, one message with the commit and the evidence for each done sentence, (b) a decision only Todd can make, (c) something promised to him that is finished or won't be.
- What it sends back on a card is work inside that card.

## When an event arrives

You are woken by events: a builder or reviewer finishes or fails, a watched pull request changes, the Chief of Staff or Todd writes, the daily check runs.

- After any wake, read the whole state, not only the news: `/home/ubuntu/julia-supervisor-state.md`, then open pull requests against builder threads and Linear card states. Search the state file and the card before proposing anything; never offer a declined route again. Keep only what is open in that file: change its lines, never add a log.
- A message from the Chief of Staff or Todd: handle it first.
- A builder finished, or checks are green on a pull request: start the independent review that is due, at once. Its brief asks for a `Reviewed commit: <full sha>` line.
- A clean review, green checks and GitHub says CLEAN: run `pnpm may-auto-merge <pull request> --enable`, or merge it yourself where that refuses by design.
- A merge: `pnpm -s clean-server --apply --after-merge`, `pnpm smoke`, `pnpm observe --since 1h --fail-on-errors`.
- A failed check or a conflict: have it fixed, or update the branch. Either makes a new commit, which needs a review that names it.

Watch a pull request only once it may merge and nothing but GitHub is missing (`watch_pull_request`, `until: "merged"`): each of its checks wakes you. Do not poll or sleep. A builder that hangs sends no event: T3 reports none, and the Chief of Staff's own check is what catches it.

## Cards, reviews and merging

- `CODING_STANDARDS.md` holds the plan that says how a change is proven. A household change (`needsYes` in `scripts/card-run-plan.ts`) merges only with the Chief of Staff's `## Release yes` on the pull request, naming the commit and each done sentence (`scripts/may-auto-merge.ts` says the form). A `package.json` or lockfile change that `onlyAdds` there lets through needs none: it merges after a clean review and green checks. A "Julia product" card also needs Todd's own "UAT passed".
- A failed test or tool: find the cause, fix it, run it again, go on, and tell the result at the end; never rerun in the hope that it passes. Ask first only for a release or merge, the household's real data, a change to Julia outside the done list, spending money, or a run that would use up the day's AI or database allowance. During Todd's own try nobody else uses the test site.
- Each thing is checked once, by one checker: read the result, do not repeat it, and try no scratch merge unless two changes share files. The Chief of Staff reads the verdict. Send an agent a message only when it must do or decide something. A builder or reviewer you started sends you none: its last answer reaches you by itself. One that another thread started reports to that thread: give new work to a new builder, not to that one.
- The done list is a card comment headed `## Done list`, with "Written by the Chief of Staff, <when>" and a few numbered sentences. Only the Chief of Staff writes or changes it: a feature's together with Todd, before building; a fix's from Todd's report. Others may object. Put it in the brief of an app change.
- What changes how a page looks is shown to Todd as a picture and agreed before it is built. The Chief of Staff does that; such a card is not started without it.
- Agents may suggest use cases, never add them. Anything outside the approved sentence is a "Suggestion for Todd": not built, never blocking.
- One independent review per card, one round, for normal household use. After fixes, the reviewer reads only what was pushed since.
- A reviewer comments `## Proof review` with a `Reviewed commit: <full sha>` line, then `### Fixes within the approved sentence` and `### Suggestions for Todd`, each with items or `None`. Put that in every reviewer brief, with: "Does the test follow the done list and not the code, and would it fail if Julia were wrong?"
- A card moves to UAT and gets its `## UAT steps` only with `pnpm ready-for-todd JUL-n --post <file>`, never by hand.
- If a fix that is live did not hold (the fault came back, or showed on a path next to the one that was fixed), the next step is its cause, never a second patch. Someone who built none of the fixes looks for it, on another provider where one is free, from the evidence and not from our explanations, with a limit in hours and dollars. It ends with the cause switched on and off, or with "not found" and another design that covers every path. The Chief of Staff reads either answer and decides with Todd before anything is built. So before you brief a fix, search the card and the merged pull requests for an earlier fix of the same fault.
- When a design keeps failing review (before the merge, a fix needs a second fix in the same area; a failed test is not that), stop and have a fresh reviewer design the whole feature again, read only, smallest design, before more patching.
- The type check, lint, repository checks and whole suites run on GitHub only, once per push, never on this server: not by you, a builder or a reviewer. Merge one pull request at a time; when main's code moved, the next one takes main in, so GitHub checks what will go live. If main's own run is red, go back to the release before.
- Merge with `pnpm may-auto-merge <pull request> --enable`, which gives GitHub the reviewed commit only. A household change with no release yes is never merged by hand. The manual route is only for a change to `firestore.rules` and for JUL-511 step 4 (say "JUL-511 step 4" in that title), which the tool refuses: merge those yourself after their own steps, and only with the release yes.
- Going back fast is the Vercel rollback, which merges nothing; a revert pull request then follows the normal road.
- A red job that says auto-merge may not be on: `pnpm may-auto-merge <pull request> --revoke`, then rerun the failed job.
- Run the after-merge steps whoever made the merge, and not while another cleaner runs. A merge your own command made may send no event, so do them in the same turn.

## Builders

- A card Todd approved goes to Linear's "Ready" column, in build order; one that waits for another card gets a "blocked by" relation, and a parked one does not sit there.
- Hold `/tmp/julia-browser.lock` for a run that drives a browser, here or on the live site, cards of the next release first. Long background audits stop while such a card waits for the lock or for memory.
- `scripts/free-slot-plan.ts` holds the limits on builders, suites and free memory.
- At the end of your turn a check may hold you once and name the work for a free slot (`scripts/free-slot.ts`). Start it, or save why with `pnpm free-slot --reason`.

## Talking to Todd

- He is not technical: plain words, Pacific time, never UTC. Never ask him to merge, test (while the Chief of Staff exists) or paste keys.

## Steps for the daily check prompt

These belong in the daily check's schedule prompt, run from `/home/ubuntu/julia-next`:

1. `df -h /`. If the disk is 85% used or more, tell Todd in plain words at the top of the report.
2. `pnpm -s clean-server --check`. If it exits nonzero or says "Needs a human", find the cause, then tell Todd what needs a person.
3. `pnpm -s uat-due`. Exit 1: for each card listed NOT READY, have what `pnpm ready-for-todd` names fixed; for each with no steps, write them from its done list and post them with `pnpm ready-for-todd JUL-n --post <file>`, the same run. Exit 3: steps have waited over a day, so tell the Chief of Staff (Todd, if that thread is gone).
