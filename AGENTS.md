# AGENTS.md — Julia

Read /home/ubuntu/home/AGENTS.md first; it holds the shared rules. This file holds what is specific to Julia, the household recipe app.

## Work
- A specific model lives in the pstack models file or settings; `node scripts/check-agent-brief.mjs` flags a criterion that names one.
- `check-branch-pr` fails any branch that is pushed without a pull request.
- Skills come from `/home/ubuntu/home`; this repo keeps only its own three in `.agents/skills/`: `verify-julia`, `verify-recipes-formally`, and `verify-slice-latch`. Edit a skill in the folder it lives in.

## Enforced rules

| Rule | Enforcement |
| --- | --- |
| Skill names are unique across this repo's skills. | `node scripts/check-skill-names.mjs` rejects duplicate frontmatter names. |
| Current agent-read files point only at paths that exist. | `node scripts/check-agent-links.mjs` checks the entry points and this repo's skills. |
| The ADR folder stays retired; no document may be added to `docs/adr`. | `node scripts/check-no-adr-folder.mjs` runs in the `repository-hygiene` CI job. `scripts/check-no-adr-folder.test.mjs` plants a document in `docs/adr` and fails if the check stops catching it. |
| Agent-facing docs name kinds of model only (free or paid), never specific models. | `node scripts/check-doc-models.mjs` runs in the `repository-hygiene` CI job. `scripts/check-doc-models.test.mjs` plants a specific model name in an agent-facing doc and fails if the check stops catching it. |
| Every dependency owner installs with pnpm: one `pnpm-lock.yaml` beside its `package.json`, no npm or Yarn lockfile anywhere. | `node scripts/check-lockfiles.mjs` runs in the `repository-hygiene` CI job. `scripts/check-lockfiles.test.mjs` plants a `package-lock.json`, a `yarn.lock` and an owner without a lockfile to prove the check still catches them. |
| Every branch except `main` has an open pull request to `main`. | `node scripts/check-branch-pr.mjs` audits GitHub branches and open pull requests in CI. |
| Every workflow `uses:` reference is pinned to a full commit SHA, no workflow sets a literal `node-version`. | `scripts/renovate-config.test.mjs` runs with the local package tests and plants one violation per rule to prove each check catches it. |

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
