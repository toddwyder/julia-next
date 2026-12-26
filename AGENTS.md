# AGENTS.md — Julia

This file holds what is specific to Julia, the household recipe app.

## Work
- A specific model lives in the pstack models file or settings; `node scripts/check-agent-brief.mjs` flags a criterion that names one.
- `check-branch-pr` fails any branch that is pushed without a pull request.
- Before committing code, run `pnpm lint` and `pnpm typecheck`.
- Write new source in TypeScript. Editing a `.js`, `.jsx`, `.mjs` or `.cjs` file under `app/`, `lib/` or `scripts/` means renaming it to `.ts` or `.tsx` and typing it in the same change.
- pnpm installs packages and Next.js builds the app. Bun runs the `check:*` scripts; tests run on Node.
- This repo keeps its own three skills in `.agents/skills/`: `verify-julia`, `verify-recipes-formally`, and `verify-slice-latch`.

## Enforced rules

| Rule | Enforcement |
| --- | --- |
| Skill names are unique across this repo's skills. | `node scripts/check-skill-names.mjs` rejects duplicate frontmatter names. |
| Current agent-read files point only at paths that exist. | `node scripts/check-agent-links.mjs` checks the entry points and this repo's skills. |
| The ADR folder stays retired; no document may be added to `docs/adr`. | `node scripts/check-no-adr-folder.mjs` runs in the `repository-hygiene` CI job. `scripts/check-no-adr-folder.test.mjs` plants a document in `docs/adr` and fails if the check stops catching it. |
| Agent-facing docs name kinds of model only (free or paid), never specific models. | `node scripts/check-doc-models.mjs` runs in the `repository-hygiene` CI job. `scripts/check-doc-models.test.mjs` plants a specific model name in an agent-facing doc and fails if the check stops catching it. |
| Every dependency owner installs with pnpm: one `pnpm-lock.yaml` beside its `package.json`, no npm or Yarn lockfile anywhere. | `node scripts/check-lockfiles.mjs` runs in the `repository-hygiene` CI job. `scripts/check-lockfiles.test.mjs` plants a `package-lock.json`, a `yarn.lock` and an owner without a lockfile to prove the check still catches them. |
| Lint correctness rules and type checks pass. A lint finding is turned off only for a named file, with the reason beside it in `.oxlintrc.json`. | `scripts/static-checks.test.ts` runs `pnpm run lint` and `pnpm run typecheck` in the `package-tests` CI job. The end-to-end test files are not type-checked. |
| New and changed source under `app/`, `lib/` and `scripts/` is TypeScript. `scripts/typescript-allowlist.txt` names the exceptions, each with a reason. | `scripts/static-checks.test.ts` runs `node scripts/check-new-files-typescript.ts` in the `package-tests` CI job. `scripts/check-new-files-typescript.test.ts` plants new and edited JavaScript and fails if the check stops catching it. |
| Every branch except `main` and the archive-prefixed branches kept as a record has an open pull request to `main`. | `node scripts/check-branch-pr.mjs` audits GitHub branches and open pull requests in CI. |
| Every workflow `uses:` reference is pinned to a full commit SHA, no workflow sets a literal `node-version`. | `scripts/renovate-config.test.mjs` runs with the local package tests and plants one violation per rule to prove each check catches it. |

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
