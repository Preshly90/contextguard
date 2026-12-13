# ContextGuard sample data

Status: **seeded 13 Dec 2026.** All four pull requests below were
created in preshly90-dev/contextguard-demo and verified by API
read-back (title, source branch, state OPEN, changed files and commit
messages). Nothing was merged.

Seeded PRs:

- PR #1 CG-1 Add password reset flow, branch
  `feature/CG-1-password-reset`:
  https://bitbucket.org/preshly90-dev/contextguard-demo/pull-requests/1
- PR #2 Update dependencies and tidy config, branch
  `chore/update-dependencies`:
  https://bitbucket.org/preshly90-dev/contextguard-demo/pull-requests/2
- PR #3 CG-3 Migrate session storage to Redis, branch
  `feature/CG-3-session-redis`:
  https://bitbucket.org/preshly90-dev/contextguard-demo/pull-requests/3
- PR #4 CG-2 Add CSV export for reports, branch
  `feature/CG-2-csv-export`:
  https://bitbucket.org/preshly90-dev/contextguard-demo/pull-requests/4

Earlier blocker, resolved: the first seed token was rejected by
api.bitbucket.org (HTTP 401) because it had been copied truncated
(100 characters). A fresh scoped token (192 characters, read/write
repository + pullrequest) replaced it and authenticated first try.
The Atlassian gateway route `https://api.atlassian.com/ex/bitbucket/2.0/...`
returns HTTP 404 even unauthenticated and is not a valid route for
Bitbucket; scoped Bitbucket tokens authenticate against
api.bitbucket.org with the account email in HTTP Basic.

Jira demo issues (one-atlas-lxky.atlassian.net, project CG):

- CG-1 Add password reset flow. Acceptance: link expires 30 min, rate
  limited, tests cover expiry.
- CG-2 Fix invoice rounding error. Acceptance: totals match line items
  to the cent, regression test.
- CG-3 Migrate session storage to Redis. Acceptance: no session loss on
  deploy, rollback plan documented.
- CG-4 Update landing page hero copy. Acceptance: headline matches
  approved text.

## Seeded pull requests (preshly90-dev/contextguard-demo)

### 1. Clean, well linked: CG-1

- Branch: `feature/CG-1-password-reset`
- Title: `CG-1 Add password reset flow`
- Description addresses all three acceptance points (30 minute expiry,
  per-account rate limiting, tests covering expiry).
- Commits carry the CG-1 key; files `src/accounts/password-reset.ts`,
  `src/accounts/reset-rate-limit.ts`, `test/password-reset.test.ts`
  (deliberately outside `src/auth` so R-06 stays quiet).
- Designed findings: R-01 only, while CG-1 is not done. No R-03 (key in
  title, branch, description and commits), no R-04 (criteria terms
  present), no R-06 with critical paths `src/auth`, `src/session`.

### 2. No work item anywhere

- Branch: `chore/update-dependencies`
- Title: `Update dependencies and tidy config`
- No issue key in title, description, branch or commit.
- Files: `config/app.config.json`, `docs/dependencies.md`.
- Designed findings: R-03 (info, low confidence). Nothing else.

### 3. Sensitive paths, thin description: CG-3

- Branch: `feature/CG-3-session-redis`
- Title: `CG-3 Migrate session storage to Redis`
- Description is one line ("Moves sessions to Redis."), no tests, no
  mention of session loss on deploy or a rollback plan.
- Files: `src/session/redis-store.ts`,
  `src/auth/session-middleware.ts`.
- Designed findings: R-01, plus R-06 for each configured critical path
  it touches (`src/session` and `src/auth` if both are configured).
  R-04 does not fire because "session" appears in the title; the thin
  description is a human-review point, not a rule trigger.

### 4. Scope mismatch: CG-2

- Branch: `feature/CG-2-csv-export`
- Title: `CG-2 Add CSV export for reports`
- Description covers CSV columns, quoting and row endings. It
  deliberately avoids every significant term from CG-2's acceptance
  criteria (totals, match, line, items, cent, regression, test), and the
  issue summary shares none of them either.
- Files: `src/reports/csv-export.ts`.
- Designed findings: R-01, plus R-04 (info review suggestion) when the
  CG-2 acceptance criteria are supplied to the analysis.

## Notes for whoever runs the seed

- R-02 (blocked) and R-05 (stale) depend on Jira-side state, not on
  these PRs: flag an issue blocked, or age one past the stale threshold,
  to exercise them.
- R-01 fires on every linked PR until the issue is done; that is the
  rule working as designed, not seed noise.
- Do not merge the sample PRs; they are demo fixtures.
