# ContextGuard

ContextGuard is an Atlassian Forge app for Jira. It checks a Bitbucket
pull request against the Jira issues it mentions and reports
delivery-risk findings to a human reviewer. Findings flag missing
context. They never claim a change is unsafe.

Every finding carries the rule that matched, the evidence behind it with
links, and a recommendation. The rules are deterministic TypeScript.
There is no model call in the analysis path, so the same inputs always
produce the same findings.

## Rules

| Rule | Fires when | Severity |
| --- | --- | --- |
| R-01 | A linked issue is not done | Medium, High if the issue priority is Highest or High |
| R-02 | A linked issue is blocked | High |
| R-03 | No Jira key appears in the pull request and the project requires a work item | Info, low confidence |
| R-04 | None of the significant terms from the acceptance criteria appear in the pull request or linked issues | Info, review suggestion only |
| R-05 | A linked, unresolved issue has not been updated within the configured stale window | Info |
| R-06 | Changed files fall under a critical path | Medium |

Issue keys are read from the pull request title, description, source
branch and commit messages. Keys match uppercase only, with a denylist
for lookalikes such as UTF-8 and SHA-256.

Default critical paths cover auth, session, payments, billing and
migrations. Acceptance criteria are read from the linked issue
description when the caller does not supply them.

## Surfaces

- Jira global page. Analyse a live Bitbucket pull request by workspace,
  repository and number, or run a supplied-context check by pasting the
  pull request title, description and branch.
- Jira issue panel. The same checks from inside an issue, with the
  issue key prefilled.
- Rovo agent. Ask in chat and the agent runs the same analysis actions.
- MCP server. The same two read-only actions exposed as MCP tools.

Follow-up issue creation is deliberately not an agent or MCP action. It
runs only from the app interface, after a human reviews the findings
and confirms. An agent cannot create issues by claiming confirmation.

## Bitbucket access

Bitbucket access is per-user OAuth through Atlassian, read-only. The app
reads the pull request you name: title, description, source branch,
commit messages and the list of changed files. It does not read file
contents. The supplied-context check needs no Bitbucket connection and
checks pasted context against live Jira.

See PRIVACY.md for what the app reads, writes and stores. It stores no
personal data and keeps no database.

## Sample data

The demo site runs project CG with issues CG-1 to CG-4 and four sample
pull requests in the contextguard-demo Bitbucket repository. Each pull
request is designed against the rules: one clean and well linked, one
with no work item, one touching session and auth code, one whose change
does not match its linked issue. The design and the expected findings
are in docs/sample-data.md. scripts/seed-sample-prs.py recreates the
pull requests through the Bitbucket API.

## Running the tests

Requires Node.js 22.18 or newer.

```sh
npm install
npm test
npm run typecheck
```

The core in src/contracts.ts, src/correlation.ts and src/rules.ts has
no dependencies and no network calls. The service layer in
src/backend/service.ts is tested with stub ports. src/backend/index.ts
is the only file that touches the Forge API.

## Deploying

You need the Forge CLI and an Atlassian account.

```sh
npm install -g @forge/cli
forge login
forge deploy -e development
forge install --site <your-site>.atlassian.net --product jira -e development
```

To read live pull requests, create a Bitbucket OAuth consumer with
account and pull request read permissions, put its client ID in
manifest.yml, and set the client secret per environment:

```sh
forge providers configure bitbucket -e development --read-oauth-client-secret
```

The secret is read from standard input and held by Atlassian. It is
never committed to this repository.

## Limitations

- In Rovo chat, the direct Bitbucket read depends on the connection
  being available to the agent action. When it is not, the agent says
  so and offers the supplied-context check, which works.
- The MCP module is declared in the manifest and shares the tested
  action backend, but the Atlassian Developer Console shows no MCP
  server details for the app, so the MCP surface is not yet verified
  end to end.
- R-04 is a term-matching suggestion. It prompts a reviewer to check
  coverage. It is not proof that acceptance criteria are unmet.
- R-02 and R-05 depend on Jira issue state, so they only fire when a
  linked issue is blocked or stale.
