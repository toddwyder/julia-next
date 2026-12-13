# Julia server runbook

Linear holds cards and requirements. GitHub holds code, pull requests, and CI. Mastra Factory is retired; do not use it as a server route.

## Authority

Todd's latest card decision controls server changes. Ask Todd only for an indispensable account action, spending beyond the card cap, or a household product decision.

Do not restore `julia-agent`, the old learning helper, the retired build service, the former root control deployment, or the old machine kept at tag `old-machine-final`. Do not repeat the completed one-time vault bootstrap.

## Agent commands

Run commands that need Julia credentials through this wrapper from the repository root:

```sh
node scripts/julia-agents.mjs -- <command> [args...]
```

The wrapper reads `/home/ubuntu/.config/julia-agents/service-account-token`, clears inherited 1Password authentication overrides, and invokes `op run --env-file=scripts/julia-agents.env`. It then runs the command through `scripts/linear-token.mjs`, which trades the "Julia controller" app's client pair for a Linear access token at the start of every run and passes it as `LINEAR_API_KEY` in the form `Bearer <token>`, so no long-lived Linear key sits on the machine. Never print credentials, OAuth links or codes, pairing material, or raw credential-bearing subprocess output.

## Starting a card

A card starts when `machine/launcher.ts` in `/home/ubuntu/card-machine` runs. Nothing else starts one:
mission control's Start says cards are stopped and starts nothing, and it stays that way until it is
wired to the launcher. Until then the launcher is run by hand from that checkout:

```sh
cd /home/ubuntu/card-machine
node machine/launcher.ts --run-dir <run folder> [--repo <checkout>] [--settings <file>]
```

The launcher reads the card from `<run folder>/card.json`, which holds `identifier`, `title`,
`description`, `url` and `repo`. A card missing any of them is refused, never guessed at. The
launcher writes the rest of the run into that folder:

| Path | What it holds |
| --- | --- |
| `worktree/` | The card's checkout, a git worktree on branch `card/<identifier>` made from `origin/main`. A worktree already there is left exactly as it is. |
| `home/` | The run's `HOME`. It links the shared agents and skills from `/home/ubuntu/home/.agents` and copies the stock plugin and hook lists. The operator's pstack models file is deliberately not copied. |
| `mastracode/` | The run's `MASTRA_APP_DATA_DIR`, holding a copy of the settings written 0600. |
| `events.jsonl` | The session's `--output jsonl` lines, teed there as they arrive. |
| `run.json` | The run record written 0600: the thread id and unit name, and nothing else. |

Then it starts one stock Mastra Code session with the worktree as its working directory. The first
message says "Read `/home/ubuntu/home/.agents/skills/poteto-mode/SKILL.md` in full and follow it",
then carries the card as written with its repository and worktree. The playbook, task list, helpers,
checks, Babysit and Shipping all belong to pstack, which the message asks the session to follow; the
launcher owns none of them. The session runs with a scrubbed environment and a GitHub token for the
card's repository alone: the operator's own `GH_TOKEN` when there is one, otherwise one minted for
that repository from the GitHub App keys at `/home/ubuntu/.config/julia-agents/keys.json`.

A run that dies continues the same thread. When `run.json` already names a thread, the launcher sends
"Continue this card from where you are." instead of the first message, and it resumes once more if
the session ends without completing. It prints `thread <id> completed|stopped` and exits 0 when the
session completed, 1 otherwise.

## The dashboard service

The dashboard runs here as `julia-dashboard.service` from `/home/ubuntu/julia-dashboard`, a
worktree of `main` and never the operator checkout. Its settings are in `/etc/julia-dashboard.env`
(`root:root` 0600, no secret), its state that must outlive a checkout reset is in
`/var/lib/julia-dashboard`, and two timers keep it current (update every 5 minutes) and watch it
(health every minute).

```sh
systemctl status julia-dashboard
systemctl restart julia-dashboard
journalctl -u julia-dashboard -n 100 --no-pager
sudo node dashboard/scripts/install-service.mjs --host 100.119.112.9
```

Install from the checkout the units should copy from. The installer refuses to run off this server
or from the operator checkout or a lane worktree, and running it twice is safe. When the watchdog
gives up three probes in a row it tells Todd through JUL-276 rather than creating a service issue.
Read `dashboard/docs/service.md` for the unit list, the run-file format, and what each log line
means.

## Merging a dashboard pull request

Merging is the whole step: `gh pr merge <number> --squash --delete-branch`. Nothing on the server
needs a hand afterwards.

The unit follows `origin/main`, and the updater moves the deploy checkout onto `origin/main`
itself before it installs, builds and restarts. That includes a squash merge, where the new
`main` commit is not a descendant of the branch tip the checkout was serving: the updater detaches
onto the ref instead of comparing ancestry, so there is no fast-forward to arrange and no ref to
put back. A branch ref given to the installer is used for one sync run and is never written to
`/etc/julia-dashboard.env`.

Within five minutes the update timer runs; `cat /var/lib/julia-dashboard/state/build.json` then
names the merge commit and `/api/health` reports `ok`. The update service writes `code: idle` when
it is free to update, and `code: active-run` with the run it waited for when a build is in flight,
in which case the next timer run does the work.

## Scratch and daily maintenance

Throwaway copies use `~/.local/state/julia-scratch` by default. Studio run state stays
in `.artifacts/flow` so a run waiting for Todd can resume after any number of days. The user tmpfiles configuration `~/.config/user-tmpfiles.d/julia-scratch.conf`
cleans entries untouched for three days. The cleaner does not cover `/tmp`; Ubuntu clears that directory at reboot. The stock
`systemd-tmpfiles-clean.timer` runs daily.
User lingering is enabled, so user timers continue without a login. Inspect them with
`systemctl --user list-timers --all` and inspect cleanup with
`journalctl --user -u systemd-tmpfiles-clean.service`. `julia-disk-check.timer` also runs daily. Its unit file lives in `~/.config/systemd/user`.
The disk check alerts Todd on JUL-276 only when the machine fails to recover alone (below 10 GB free disk, below 1024 MB available memory, or leftovers remain after cleanup) through the Julia controller account.
Inspect its result with `journalctl --user -u julia-disk-check.service`.

### `/tmp/mc` belongs to Mastra Code and is never deleted

Mastra Code keeps its cross-process signal sockets under `/tmp/mc`, one of them the lease socket
that says which process owns a thread, and it keeps the socket of a run that is still going
(`@mastra/code-sdk/dist/utils/signals-pubsub.js:5`). The stock `/tmp` rule removes anything there
older than 30 days and the boot pass clears the directory, so on 13 November a cleanup that deleted
`/tmp/mc` aborted every run in progress: the lease lookup failed, and the memory step reported it as
`Processor "observational-memory" stopped the run: Agent execution was aborted`, which is not what
it looked like. `/etc/tmpfiles.d/mastracode.conf` excludes the folder from every cleanup rule; the
repository holds that file as `scripts/server/mastracode-tmpfiles.conf` and installing it is the one
step needed on a new server:

```sh
sudo install -D -m 0644 scripts/server/mastracode-tmpfiles.conf /etc/tmpfiles.d/mastracode.conf
```

`systemd-tmpfiles --cat-config | grep tmp/mc` shows the exclusion is in force. No cleanup script of
ours may remove `/tmp/mc` either: an idle folder is safe, a running session's folder is not, and
telling them apart means finding its sockets in use.

## Mastra Code's trace store

Mastra Code opens its trace store once, at startup, and DuckDB lets one process write a file. The
stock install keeps one store, `~/.local/share/mastracode/observability.duckdb`, and a session that
starts while another holds it gets no tracing at all, silently, for its whole life
(`@mastra/code-sdk/dist/index.js:323`), so its tokens and cost are never recorded and the card priced
from it reads unknown. Run one traced session at a time; a session started while another is open is
the one that loses its rows. `MASTRA_APP_DATA_DIR` moves the store with the rest of the data.

Trace size is held by Mastra's storage retention (`retention.observability`), which `machine/flow/mastra.mjs` prunes at the end of every card.

Reading a trace file by hand needs a DuckDB client from somewhere that has one installed, because the
repo root does not. The dashboard's dependencies carry one, and so does the installed program:

```sh
node -e "const {createRequire}=require('node:module');const r=createRequire('/home/ubuntu/julia-dashboard/dashboard/package.json');const {DuckDBInstance}=r('@duckdb/node-api');..."
```

Four facts that cost failed runs on 30 October: `connection.runAndReadAll(sql).getRowsJS()` returns rows as arrays, not objects (`getRowObjectsJson` does not exist on the reader); values come back as `BigInt`, so `Number()` them before arithmetic; `duckdb_tables().estimated_size` is a row count, not bytes, so measure payloads with `sum(length(cast(column as varchar)))`; and `octet_length` is not implemented for `VARCHAR` here, so cast first. A connection holds a file's lock until it is closed, so close the connection and then the instance.

## GitHub boundaries

Use ordinary signed-in GitHub access for authorized cards. Keep authentication material inside its trusted process. Evidence and notes belong on the card branch and pull request.

## The runner's own GitHub identity

The runner is a GitHub App named **Julia Runner**, slug `julia-runner`, id `5561742`, installed on `julia-next` only. Its credentials came from GitHub's manifest flow on 1 November 2026 and sit in `/home/ubuntu/.config/julia-runner` at 0600 in a 0700 directory.

- `app.json` holds the app id, client id and client secret.
- `private-key.pem` holds the App's private key.
- `installation.json` holds installation `177375308`.
- `setup-status.json` holds the four steps of the setup run.

GitHub granted it checks write, statuses write, pull requests write, contents write and metadata read. Anything it opens is authored `julia-runner[bot]`: pull request 399 was the first, on `runner/identity-proof`.

To act as the runner, sign an RS256 JWT with `private-key.pem` (issuer is the app id, expiry within ten minutes), trade it for an installation token at `POST /app/installations/177375308/access_tokens`, and call the API with that token. A personal token cannot do this: `POST /check-runs` answers 403 for one.

The page that created the App was a one-off script, never a service. It ran on 1 November 2026, wrote these four files and stopped; nothing on the server starts it, and its code lived only in the closed pull request 398.

## Update notifications

`scripts/update-report.mjs` posts Julia update alerts to the ntfy topic named in `/home/ubuntu/.config/julia-runner/ntfy.json`. On ntfy.sh the topic name works as a password: anyone who knows it can read the alerts and post to it. It stays in that file and is never written in the repository.

Join the topic on a new device by reading the name from that file on the server, then:

- Desktop Chrome: open `https://ntfy.sh/<topic>` and allow notifications when the browser prompts you.
- Android: install the ntfy app and subscribe to `<topic>` on `ntfy.sh`.

To verify delivery after subscribing, post a test message from the server:

```sh
curl -H "Title: Julia update test" -d "Test notification from Julia." "$(jq -r '.server + "/" + .topic' /home/ubuntu/.config/julia-runner/ntfy.json)"
```
