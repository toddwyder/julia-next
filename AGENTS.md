# AGENTS.md — Julia

This file holds what is specific to Julia, the household recipe app.

Fix any problem in the order of `docs/principles/inverse-pyramid.md`.

## Work
- Run `pnpm decisions` first: it prints the owner's product decisions, which are tests in `.agents/skills/verify-julia/tests/decisions/`. Ask the owner before changing a decision test.
- Which tool runs what is written in `package.json`. GitHub runs the type check, lint, repository checks and whole suites (but the map replay before a merge, on this server until GitHub runs it), once per push; on this server run only the named test files you touched and the card's real case, and push when a piece is ready, not after every small edit.
- `pnpm may-auto-merge <pull request>` says whether GitHub may finish a pull request by itself, and `--enable` turns that on for the reviewed commit only; `scripts/may-auto-merge.ts` says when.
- `pnpm secret-scan` fails on a committed secret, and CI runs it on every pull request. Run it with `--staged` before committing anything that came near a key, because CI only sees what is already pushed; `scripts/secret-scan.ts` says the rest.
- `pnpm live-check` drives import, review and cook mode with the real AI. No check enforces running it; `scripts/live-check.ts` says when and how.
- `pnpm daily-check` runs the live check once a day on a fixed list of links and says which passed. Exit 1 needs a builder, and `scripts/daily-check.ts` lists the other codes.
- `pnpm keep-sync` puts what was said to Google ("add oregano to my shopping list", saved in Google Keep) on Julia's list, running on this server as the service `pnpm install-keep-sync` sets up; the owner signs in to Google once on the site's Settings, Voice adding page. `scripts/keep-sync.ts` says how, and what needs a person.
- `pnpm observe` shows what production logged. Run it before fixing a bug in production behaviour and after a merge (`pnpm observe --since 1h --fail-on-errors`). No check enforces running it; `scripts/observe.ts` says how.
- Put temporary work of your own in a `julia-*` folder in `/tmp` or in the `julia-scratch` folder; `pnpm clean-server` removes it after 3 days, so keep nothing there that you need.
- After every merge the supervisor runs `pnpm clean-server --apply --after-merge` in the main checkout. `pnpm clean-server` lists what agents left on the server and `--check` says when the disk is too full, something needs a person or the disk alert has stopped; `scripts/clean-server.ts` says the rest.
- `pnpm install-disk-alert` sets up the timer that tells the owner's phone when the server disk fills; `scripts/disk-alert.ts` says when.
- Once 70 of the day's 100 Vercel deployments are used, a push to a preview branch or `temp-live-check` and `scripts/publish-test-site.ts` are refused; `pnpm install-preview-stop` sets the hook up, and `scripts/preview-stop.ts` says the rest.
- A card goes to Todd only through `pnpm ready-for-todd JUL-n --post <steps file>`; `scripts/ready-for-todd.ts` says what it asks.
- `pnpm uat-due` lists the cards in UAT that are not ready for Todd, lack his click steps or have waited a day for his pass; `scripts/uat-due.ts` says the rest.
- Vercel's free plan stops deployments for a day after 100, so `vercel.json` deploys only `main`, `temp-live-check` and branches whose name starts with the word preview and a slash. For a preview of a builder's work, push `HEAD` to a new branch named that way and delete the branch afterwards. `scripts/vercel-config.test.ts` guards this.
- `pnpm free-slot` says what the end of the coordinator's turn would be told about free builder slots, and `--reason` saves why a card is not being started; the command does not show the restart decision, only the hook does. `scripts/free-slot.ts` says how.
- `pnpm triage` lists the production errors that need a builder and `pnpm triage --weekly` prints the owner's weekly note; `scripts/triage-handled.ts` holds the failures that do not count. It also lists Julia's real address missing from the allowed sign-in addresses, which `pnpm sign-in-address` checks alone. A pull request that fixes a listed error carries its `Triage: <key>` line in the description, or the error is handed out again.
- `pnpm vercel-cap` warns before Vercel's free daily deployment limit, which all the account's projects share: exit 0 is fine, 3 is getting close so cut disposable previews, 4 is nearly full so pause previews and builder branches, and 2 means Vercel could not be read. Releases and rollbacks of the real Julia are always allowed.
- A change the household can notice is proven by ONE e2e test as a household member on the test site and goes live only on the Chief of Staff’s release yes; any other shows its tool working. `CODING_STANDARDS.md` holds the approved plan. Only the Chief of Staff writes a card's done list; `scripts/done-plan.ts` says its form, and an app change's brief carries it.
- A card closes only with `pnpm close-card JUL-n`, after its merge, if it has one. `scripts/check-agent-brief.ts` refuses a builder brief without "A change the household can notice is proven by ONE e2e test as a household member on the test site and goes live only on the Chief of Staff’s release yes; any other shows its tool working; a change to what is stored also shows that the version now live reads what the new one stores.", "It reports its failures, proven in `pnpm observe`." and "Push when a piece is ready, not after every small edit, first as a draft pull request; GitHub runs the suites, type check and lint once per push, so run here only the test files you touch and the card’s own case; mark it ready when its Proof section is in." (a draft's hygiene job is red until then and runs again with the push or a rerun), or without one line saying whether it repairs a fault: "Repairs a fault: no" or ``Repairs a fault: cause in `<path of the report>` ``. `scripts/close-card.ts` says the rest.
- `pnpm smoke` signs in to the live site as the test household, never the real one, empties its data but two seed recipes, and screenshots its shopping list and recipes; `pnpm smoke --setup` writes the seed again and `scripts/smoke.ts` says how.
- The test site (JUL-511) is https://julia-next-test.vercel.app, the permanent branch `preview/test-site` of the real Julia's Vercel project, with a Firebase project of its own; never delete that branch. `node scripts/publish-test-site.ts <ref>` puts a commit on it, `node scripts/setup-test-branch.ts` writes that branch's settings, `node scripts/provision-test-site.ts` sets up its Firebase project, `pnpm -s restore <file> --test-site` copies a backup into it and `pnpm smoke --test-site --setup` makes the agents' account there; `lib/site.ts` refuses it any other project. There agents use saved recipes and make at most 5 AI reads a day between them, of the 20 it has, so the owner has room.
- `pnpm repeat-e2e` runs browser tests again and again, one run at a time, and counts which fail only sometimes; `scripts/repeat-e2e.ts` says when and how.
- A change to `firestore.rules` reaches the live site only through `pnpm publish:rules --publish`, never `pnpm provision:firebase`, which also rewrites the household's member list; `scripts/publish-rules.ts` says the rest.
- The household project has 50,000 free document reads a day, and `pnpm observe` shows how many are used. A build or script that names nothing is on the emulator or the test site; only the jobs listed in `lib/site.ts` reach the household project, and an agent's run stops before the allowance is gone; `scripts/doorway.ts` says how, and `docs/audits/household-reads.md` what else reads it.
- `pnpm -s amounts-proof` says what a change to how amounts are read does to every saved ingredient line, from the newest backup, and which hand-worked examples hold; `scripts/amounts-proof.ts` says the rest.
- `pnpm uptime` says whether the live site is up; `scripts/uptime-check.ts` says how to schedule it.
- `pnpm -s backup` saves the household's recipes to a file and `pnpm -s restore` puts one back; always with `-s`, so that pnpm adds no lines of its own. Take one backup before a whole session of writes to the household and one after it; a rehearsal or a proof uses the emulator or the newest file. The daily morning check runs the backup: any exit code but 0 needs a builder (`scripts/backup.ts` lists them; 4 means recipes went missing). `scripts/backup.ts` and `scripts/restore.ts` say how.
- `pnpm -s backup-copy`, run after it, sends the newest backup to a private GitHub repository, and `pnpm observe` says when that copy is over 26 hours old; `scripts/backup-copy.ts` says the rest.

## Enforced rules

Each rule's detail is in the check, which says what is wrong when it fails.

| Rule | Check |
| --- | --- |
| Skill names are unique. | `scripts/check-skill-names.mjs` |
| Agent-read files point at paths that exist. | `scripts/check-agent-links.ts` |
| This repo keeps its own skills and no copies of others. | `scripts/agent-docs.test.ts` |
| `docs/adr` stays retired. | `scripts/check-no-adr-folder.mjs` |
| Agent-facing docs and card briefs name no specific model. | `scripts/check-doc-models.mjs`, `scripts/check-agent-brief.ts` |
| A script with a rounds, runs or reloads option refuses the household project. | `scripts/doorway.test.ts` |
| Code reaches the database and the AI only through the doorway. | `scripts/check-doorway.ts` |
| Test runs pick their own emulator ports. | `scripts/check-emulator-ports.test.ts` |
| Packages are installed with pnpm. | `scripts/check-lockfiles.mjs` |
| Lint and types pass. | `scripts/static-checks.test.ts` |
| Source under `app/`, `lib/`, `scripts/` and `browser-tests/` is TypeScript once touched. | `scripts/check-new-files-typescript.ts` |
| A working branch without an open pull request is warned about, and so is a preview branch over a day old, other than the test site's. Archive branches need none. Neither turns a check red. | `scripts/check-branch-pr.ts` |
| Every pull request has a Proof section. | `scripts/check-proof.ts` |
| A card with an app change closes only with the Chief of Staff's release yes for the merged commit, and an app brief carries the done list. | `scripts/close-card.ts`, `scripts/check-agent-brief.ts` |
| Every API route, page and catch reports its failures. | `scripts/check-failure-reporting.ts` |
| Scripts and skills put scratch only where `pnpm clean-server` removes it. | `scripts/check-scratch-paths.test.ts` |
| Workflow actions are pinned and set no literal Node version. | `scripts/renovate-config.test.mjs` |

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
