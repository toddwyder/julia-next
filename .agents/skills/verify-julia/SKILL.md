---
name: verify-julia
description: "Drive any Next.js app served from this repo the way a user does on this Linux server, including Julia the household cookbook and the dashboard's Ready list, Start screen and health address: launch an isolated local server or point at a given address such as a Vercel preview or the tailnet address, confirm the address serves the build under review, run its e2e suite against that address or against a local server wired to the Firebase emulators, drive the pages in a named Playwright CLI browser, and keep the proof. Use after changing anything a user sees, when a change needs driving on its pull request preview three runs in a row, or to check a candidate build or preview address."
---

# Verify Julia

Julia is a Next.js web app. Its user surface is the home page (`/`), the install manifest and icons, and the household recipe library (`/recipes`) behind a Google sign-in. `/api/health` is a machine check, not a user surface. A local run uses the Firebase Auth and Firestore emulators, so nothing touches the household's real library; the household specs sign in as the fake accounts in `tests/household/household.ts`.

The dashboard is a second Next.js app in `dashboard/`. Its surfaces are the Ready list (`/`), the Start screen (`/start/<card>`) and the health address (`/api/health`), which is a machine check. It has its own dependencies and its own service, so `launch` below, which builds and serves the cookbook at the repository root, does not drive it. Start it from `dashboard/` the way its service does (`npm ci && npm run build`, then `node server.js` with `DASHBOARD_HOST`, `DASHBOARD_PORT` and `DASHBOARD_STATE_DIR` set), and drive it and keep the proof the same way. Its lane runner is `dashboard/scripts/lanes.mjs`.

All commands run in bash from the repository root. Each command below reads the active run from the scratch run file, so a new shell picks the run back up.

## Launch

Start one run. On a fresh checkout with no `node_modules`, launch runs `npm ci` first. If `package-lock.json` changed since the last install, run `npm ci` yourself before launch.

```bash
node .agents/skills/verify-julia/verify-julia.mjs launch                 # local candidate
node .agents/skills/verify-julia/verify-julia.mjs launch --url https://<preview-address>/   # a deployed build
eval "$(node -e 'const r=require(process.argv[1]);console.log(`RUN_URL=${r.url} RUN_SESSION=${r.session} EVIDENCE=${r.evidenceDir}`)' "$(node .agents/skills/verify-julia/verify-julia.mjs run-file)")"
```

Local launch picks a free port on 127.0.0.1, starts `next dev` in its own process group with output in `$EVIDENCE/next`, and logs to `$EVIDENCE/server.log`. So it runs beside any other Julia server, including one on port 3000. Local launch also starts the Auth and Firestore emulators through `scripts/firebase-emulators.mjs`, logging to `$EVIDENCE/emulators.log`, unless both emulator ports already answer, in which case it reuses them and leaves them running at Cleanup. The emulator ports are fixed at 127.0.0.1:8080 and 127.0.0.1:9099, so one local run at a time. Remote launch starts nothing.

Launch returns only when Julia is usable: both emulators answer, `/api/health` answers `{"status":"ok"}` and `/` returns 200 with a `<main>` element. The first local compile takes about 10 to 30 seconds and the emulators about 20, so a first launch can take 40; the limit is 120 seconds. If Julia is not usable by then, including a `--url` that cannot be reached, launch exits 1 with `Julia did not become usable at <url>` and the last probe result. Launch writes `$EVIDENCE/launch.json` before it waits, and again with the readiness result, with the run ID, URL, browser session name, commit, branch, dirty flag, worktree SHA-256, and Node, Next.js and Playwright versions. It refuses to start while another run is active; run Cleanup first. If launch is interrupted or fails, run Cleanup: it stops the server and emulators launch started and keeps the evidence.

Before you hand an address to a person, launch that exact address yourself and drive it cold. A server you started on another port, and a lane that starts its own `127.0.0.1` server, prove nothing about the address they will open: the address they were given has to be the one you loaded, after a normal page load, in the browser you kept the proof from.

## Doctor

Run before driving and whenever anything looks wrong:

```bash
node .agents/skills/verify-julia/verify-julia.mjs doctor
```

It is read-only and writes `$EVIDENCE/doctor.json`. For a local run it checks that the commit and worktree digest still match the launch record (an edit since launch fails it), the server process is alive, every listener on the port is in that process group, and both emulators still answer. For both modes it checks that health and home are usable. A remote run reports `servedCommit` from `/api/health` (Vercel sets it); compare it to the commit you meant to check. Exit code 1 means do not drive. Clean up and launch again.

Doctor proves the surface renders, not which build rendered it. Matching the strings you expect on the page passes just as well on an older build that shows the same marks, so record the commit that address reports and compare it to the commit you meant to check. When the app reports no commit, say the address's build is unproven instead of calling the address OK.

## Drive

Use the Playwright CLI bundled with the locked `@playwright/test` (see the `playwright-cli` skill for every command). Always pass this run's session, so you never touch another agent's browser:

```bash
pw() { npx --no-install playwright cli "-s=$RUN_SESSION" "$@"; }
pw open --browser chromium "$RUN_URL"
pw snapshot --filename "$EVIDENCE/home-snapshot.yml"
```

`--browser chromium` is required: without it the CLI looks for Google Chrome, which this server does not have. If Chromium is missing, run `npx --no-install playwright install chromium` once.

Find elements by role and text from the snapshot (`main`, the `Julia <version>` line, the welcome line), not by coordinates. Each feature in [features/README.md](features/README.md) gives the exact steps. Keep snapshots and console output in files; read only the parts you need.

## The e2e suite

e2e is the engine here. `.agents/skills/verify-julia/e2e.config.ts` is the config, and every feature in [features/README.md](features/README.md) names the e2e file under `tests/` that drives it. Run the whole suite from the repository root:

```bash
npm run test:e2e                                        # local build: emulators, one Next dev server, household suite
JULIA_VERIFY_DEMO=1 npm run test:e2e                    # local server on the demonstration dataset a preview serves
JULIA_VERIFY_URL=https://<preview>/ npm run test:e2e     # a deployed address: nothing is started
```

| Setting | What it does |
| --- | --- |
| no `JULIA_VERIFY_URL` | Starts the Auth and Firestore emulators and one `next dev` on a free port, and runs the top level plus `tests/household/**` and `tests/decisions/`, skipping `tests/apothecary.e2e.ts`, `tests/vintage.e2e.ts` and `tests/import.e2e.ts`, which need the demonstration dataset. The emulators are reused when both already answer on `127.0.0.1:8080` and `127.0.0.1:9099`, so a `launch`ed run can supply them. One worker, because the household library is shared. |
| `JULIA_VERIFY_URL=<address>` | Drives that address and starts nothing, not even the emulators. It runs `tests/*.e2e.ts` only, so a preview can never reach Firebase. |
| `JULIA_VERIFY_DEMO=1` | No address, but a local server started with the demonstration dataset, which is what a preview serves. It runs `tests/*.e2e.ts` and `tests/decisions/*.e2e.ts` and starts no emulators, so `tests/apothecary.e2e.ts`, `tests/vintage.e2e.ts` and `tests/import.e2e.ts` run here. |
| `JULIA_VERIFY_HOUSEHOLD=1` | Adds `tests/household/**`. A local run implies it. Against a URL the address has to be a local-server shape with the emulator wiring, so never set it for a preview. |
| `JULIA_SMOKE_COMMIT=<sha>` | The commit `/api/health` must name, asserted with the home page loading without browser errors. A `JULIA_VERIFY_URL` run takes it from the checkout that runs the suite, so the report always says which build the address served; set it to name a different commit. A local run leaves it unset and the assertion skips. |

The run writes `.agents/skills/verify-julia/.e2e/`, which `.gitignore` keeps out of the tree: `report.json` for the run, and a folder per test with its trace, video and screenshots. To record one file through a launched run, `node .agents/skills/verify-julia/verify-julia.mjs test .agents/skills/verify-julia/tests/home.e2e.ts` sets `JULIA_VERIFY_URL` from the run, adds `JULIA_VERIFY_HOUSEHOLD=1` when the run is local, and appends the output to `$EVIDENCE/e2e-run.txt`. A nonzero exit is a failed proof.

Put the run on the card. This turns the report into the card's Linear document: the address, the commit it served, the command, and each feature with its pictures.

```bash
node .agents/skills/verify-julia/evidence.mjs --card JUL-000 --url https://<preview>/ \
  --report .agents/skills/verify-julia/.e2e/report.json --command "JULIA_VERIFY_URL=https://<preview>/ npm run test:e2e -- --repeat-each 3"
```

## Every change that touches a feature

Drive that feature on its pull request preview, three runs in a row, and put the evidence document on the card.

```bash
JULIA_VERIFY_URL=https://<preview>/ npm run test:e2e -- --repeat-each 3 --no-cache
```

The run also asserts the address serves this commit, so a preview built from an older head fails here instead of passing quietly on pages that look the same.

The address is the one a reviewer opens, loaded cold by this run. A local server, a lane on another port or a URL you did not drive proves nothing about it. Three runs rather than one, because a preview built a minute ago and a cold cache turn a flake into a failure the reviewer finds instead of you.

## Evidence

Everything goes in `$EVIDENCE` under `~/.local/state/julia-scratch/verify-julia/` by default. A proof includes:

- `launch.json` and `doctor.json`, which say which build was checked.
- For each step, the action and what changed: the snapshot or text saved before and after, and a screenshot of the result.
- Real responses for anything that is not on screen. For example, save the manifest body and icon headers as files.
- `console-errors.txt` from `pw console error`. It must be empty, or explain each line.
- `e2e-run.txt` when you ran the suite, the `.e2e/report.json` it wrote, and `server.log` for a local run.

Drive the real user path: open the URL and read what renders. Do not call internal functions or add test-only routes. Manifest and icon checks prove the browser can read them. They do not prove that installing on a phone works; say so when you report.

## Cleanup

```bash
node .agents/skills/verify-julia/verify-julia.mjs cleanup
ls "$EVIDENCE"
```

Cleanup closes this run's browser session, stops only the process groups it started (SIGTERM, then SIGKILL after 5 seconds for the server and 50 for the emulators, which stop their Java children themselves), removes that run's `.next/verify-julia/<run>` folder, and clears `run.json`. It never kills by name or port. It keeps `$EVIDENCE` and exits 1 if `launch.json` is missing afterwards. Run it after every failed attempt too.

## Helpers

`.agents/skills/verify-julia/verify-julia.mjs` (executable, Linux only, uses `ss` and `/proc`):

| Command | Does |
| --- | --- |
| `launch [--url <address>]` | Starts a local server, or records a deployed address, and waits until it is usable. |
| `doctor` | Read-only check that the run is worth driving. Exit code 1 means no. |
| `test <spec...>` | Runs e2e files against the run's URL and saves the output in `$EVIDENCE/e2e-run.txt`. |
| `cleanup` | Stops what launch started and keeps the evidence. |

The e2e files live in `tests/`, one per feature, with the household suite under `tests/household/`. CI runs the suite in the `browser-tests` job after the emulators' Java and the application's dependencies are in place.
