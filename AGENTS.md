# AGENTS.md — Julia

Julia uses pstack (adopted 22 October 2026). pstack builds and proves. This file is the whole rulebook.

## Work
- Build with the poteto-mode skill and follow it as written.
- Before planning a card, read [docs/plans/path-forward.md](docs/plans/path-forward.md) for Todd's delivery flow and decisions.
- Fix every correction as high in [the inverse pyramid](docs/principles/inverse-pyramid.md) as it will go; a written rule is the last resort.
- Framework facts come from the installed packages and their version-matched official docs.
- A rule, agent-facing doc, or acceptance criterion names a kind of model, a free model or a paid model. A specific model lives in the pstack models file or settings, never in docs; `node scripts/check-agent-brief.mjs` flags a criterion that names one.
- Commit and push as you go, and open the pull request in the same step: `check-branch-pr` fails any branch that is pushed without one. Publish with gh using the ordinary signed-in GitHub access.

## Todd
Todd decides what Julia does for the household and gives UAT. Everything else is yours: decide it and record it in the decision log. When a step truly needs his own account, show that nothing else can do it, reduce it to one approval he clicks, and keep working while it is pending.
Todd gives every builder session pstack's full-autonomy grant. It pre-approves deleting server files and folders from finished or closed work, changing server configuration and schedulers, and merging to main once required checks pass. Bring Todd only decisions about what Julia does for the household, UAT, steps requiring his own account, and deletion of household data.

- A turn ends finished or blocked on a named decision he can answer from the message; never on a progress line.
- An approval with conditions is one open item per condition, quoted as he wrote it, closed only with evidence.
- Telling him means a channel that reaches him; a tracker comment notifies nobody until you read back what his end shows.

## Server
- Agents run as ubuntu with admin rights; Todd accepts the risks.
- Put disposable checkouts, copies, and run artifacts under `~/.local/state/julia-scratch`, including when a skill suggests a different temporary path.
- Before changing the server, read `docs/agents/server-runbook.md`. When a card uses a Julia word you don't know, read [GLOSSARY.md](GLOSSARY.md).
- Linear holds cards and requirements. GitHub holds code.

## Finish
A card is finished when its PR is merged to main (after Todd's UAT yes when the card changes something he uses), main CI is green on the merge commit, and the card is Complete in Linear with that commit in a comment.

## Enforced rules

| Rule | Enforcement |
| --- | --- |
| Skill names are unique across the installed catalogs. | `node scripts/check-skill-names.mjs` rejects duplicate frontmatter names. |
| Current agent-read files point only at paths that exist. | `node scripts/check-agent-links.mjs` checks the entry points, pstack skills, and `ask-matt`. |
| The ADR folder stays retired; no document may be added to `docs/adr`. | `node scripts/check-no-adr-folder.mjs` runs in the `repository-hygiene` CI job. `scripts/check-no-adr-folder.test.mjs` plants a document in `docs/adr` and fails if the check stops catching it. |
| Agent-facing docs name kinds of model only (free or paid), never specific models. | `node scripts/check-doc-models.mjs` runs in the `repository-hygiene` CI job. `scripts/check-doc-models.test.mjs` plants a specific model name in an agent-facing doc and fails if the check stops catching it. |
| Every branch except `main` has an open pull request to `main`. | `node scripts/check-branch-pr.mjs` audits GitHub branches and open pull requests in CI. |
| Renovate configuration is valid and strict-checked. | `npx --yes --package renovate@44.251.0 -- renovate-config-validator --strict` runs in the `repository-hygiene` CI job. |
| Every workflow `uses:` reference is pinned to a full commit SHA, no workflow sets a literal `node-version`, and `renovate.json` preserves minor/patch grouping. | `scripts/renovate-config.test.mjs` runs with the local package tests and plants one violation per rule to prove each check catches it. |

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
