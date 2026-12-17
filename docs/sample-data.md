# VANTIQ sample data

Status: **seeded 13 Dec 2026.** All six pull requests below were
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
- PR #5 CG-6 Add audit log export, branch
  `feature/CG-6-audit-log-export`:
  https://bitbucket.org/preshly90-dev/contextguard-demo/pull-requests/5
- PR #6 CG-7 Refactor billing calculations, branch
  `feature/CG-7-billing-refactor`:
  https://bitbucket.org/preshly90-dev/contextguard-demo/pull-requests/6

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
- CG-5 is the human-confirmed follow-up issue created from PR #3's
  findings, not a seed issue.
- CG-6 Add audit log export, labelled blocked. Acceptance: export
  covers the last 90 days, permission checked.
- CG-7 Refactor billing calculations. Acceptance: totals unchanged,
  tax rounding tests.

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
  CG-2 acceptance criteria are supplied to the analysis or derived
  from the CG-2 issue description.

### 5. Blocked linked issue: CG-6

- Branch: `feature/CG-6-audit-log-export`
- Title: `CG-6 Add audit log export`
- Description covers the acceptance terms (export, 90 days, permission
  checked); commit carries the CG-6 key.
- Files: `src/audit/export.ts` (outside the default critical paths, so
  R-06 stays quiet).
- Designed findings: R-01 plus R-02, because CG-6 is labelled blocked
  in Jira.

### 6. Stale linked issue: CG-7

- Branch: `feature/CG-7-billing-refactor`
- Title: `CG-7 Refactor billing calculations`
- Description covers totals unchanged and tax rounding tests; commit
  carries the CG-7 key.
- Files: `src/pricing/calculations.ts`, deliberately outside
  `src/billing` (a default critical path) so R-06 stays quiet.
- Designed findings: R-01 plus R-05 when the stale threshold is set to
  0 days for the demonstration; at the default threshold CG-7 must age
  past it before R-05 fires.

## Notes for whoever runs the seed

- R-02 (blocked) and R-05 (stale) depend on Jira-side state: CG-6
  carries the blocked label, and CG-7 demonstrates R-05 with the stale
  threshold set to 0.
- R-01 fires on every linked PR until the issue is done; that is the
  rule working as designed, not seed noise.
- Do not merge the sample PRs; they are demo fixtures.
