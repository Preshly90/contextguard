# VANTIQ

A clearer view of engineering risk.

VANTIQ is an engineering intelligence platform on Atlassian Forge. It connects development
activity in Bitbucket, project issues in Jira and organisational
knowledge in Confluence to identify, explain and help resolve
engineering risks. Category: Apps for Software Teams, with Best
Agents, Best Atlassian MCP and Teamwork Graph as targets.

The Atlassian ecosystem feeds the VANTIQ intelligence engine:
context retrieval, relationship mapping and risk analysis. Four
capability blocks sit on the engine. The risk engine identifies and
explains risks. The Rovo agent reasons over the evidence and
recommends. The MCP tools expose the analysis as read-only tools.
Teamwork Graph connects organisational context. The VANTIQ
dashboard, the Jira global page, presents risk reports, evidence,
recommendations and confirmed Jira actions. See docs/architecture.md.

Findings flag missing context. They never claim a change is unsafe.

Every finding carries the rule that matched, the evidence behind it with
links, and a recommendation. The rules are deterministic TypeScript.
There is no model call in the analysis path, so the same inputs always
produce the same findings.

## Rules

| Rule | Fires when | Severity |
| --- | --- | --- |
| R-01 | A linked issue is not done | Medium, High if the issue priority is Highest or High |
| R-02 | A linked, unresolved issue is blocked | High |
| R-03 | No Jira key appears in the pull request and the project requires a work item | Info, low confidence |
| R-04 | None of the significant terms from the acceptance criteria appear in the pull request title, description, branch, commits or changed files, or in linked issue summaries | Info, review suggestion only |
| R-05 | A linked, unresolved issue has not been updated within the configured stale window | Info |
| R-06 | Changed files fall under a critical path | Medium |

Issue keys are read from the pull request title, description, source
branch and commit messages. Keys match uppercase only, with a denylist
for lookalikes such as UTF-8 and SHA-256.

Default critical paths are src/auth, src/session, src/payment,
src/payments, src/billing, db/migrations and **/migrations/**. Acceptance criteria are read from the linked issue
description when the caller does not supply them.

## Surfaces

- VANTIQ dashboard, the Jira global page. Pick a workspace and
  repository from the selectors, reuse a recent selection, or type
  them, then enter a pull request number. Or run a
  supplied-context check by pasting the pull request title, description
  and branch. Results show findings with evidence, related Confluence
  knowledge, connected context, and confirmed Jira actions. An
  engineering intelligence summary shows session counts and a live
  project summary. Settings include the stale window and whether a
  linked work item is required. Commits and changed files are read
  across pages with honest truncation warnings, and rate limits get
  one retry then plain retry guidance.
- Jira issue panel. The same checks from inside an issue, with the
  issue key prefilled.
- Rovo agent. Ask in chat and the agent runs the same analysis actions,
  reasons over the evidence and recommends next steps. It answers
  from the returned investigation report: what is blocking the pull
  request, which linked issues remain unresolved, what evidence
  supports a finding, what changed since the last analysis, and what
  to investigate next.
- MCP server. The same two read-only actions exposed as MCP tools,
  demonstrable independently of the agent. See
  docs/mcp-independent-test.md.

## Incident Room, change detection and confidence

Every analysis returns an Incident Room investigation report with the
same sections on the dashboard and in agent and MCP output: pull
request summary, linked Jira issues and current states, evidence
timeline from record timestamps only, files and sensitive paths
affected, risk findings with explanations, recommended next actions,
and reviewer decisions and resolution status. Empty sections say so
plainly.

Change detection is the differentiator. Each analysis stores a
minimal snapshot per pull request in Forge storage (supplied-context
checks are keyed by a hash of the supplied title and branch, never the
text itself) and the next
analysis diffs against it: an issue reopened, a dependency became
blocked, a critical file was added to the change, the linked issue
was replaced or removed, and the reverse of each. The first analysis
states plainly that there is no previous snapshot. Snapshots hold no
personal data; see PRIVACY.md.

The Context Confidence Engine gives each finding a transparent
confidence tier, separate from severity. Confirmed means a direct
Jira relationship or explicit state. Strong means multiple
independent signals. Suggestion means keyword matching or an
inferred relationship. The signals behind the tier are shown beside
each finding, so a high-severity finding can honestly carry
suggestion confidence.

## Connected context and knowledge

Each analysis searches Confluence for pages mentioning the linked
issue keys or relevant terms and surfaces related knowledge beside the
findings. Relationship mapping reads Teamwork Graph curated queries
for related work items, linked pull requests, goals and page
contributors, merged with relationships from the retrieved records.
The dashboard labels the source honestly: Teamwork Graph only when
graph relationships were actually read. See docs/teamwork-graph.md.

## Help resolve

Jira writes are deliberately not agent or MCP actions. From the
dashboard, after a human reviews the findings and confirms each step,
VANTIQ can create a follow-up issue from an editable preview,
comment the findings on a linked issue, move a linked issue to an
in-progress status, and link the follow-up to the original issue. An
agent cannot write by claiming confirmation. Every confirmed action
is recorded in an audit log on the dashboard, latest 50 entries.

## Bitbucket access

Bitbucket access is per-user OAuth through Atlassian, read-only. The app
reads the pull request you name: title, description, source branch,
commit messages and the list of changed files. It does not read file
contents. The supplied-context check needs no Bitbucket connection and
checks pasted context against live Jira.

See PRIVACY.md for what the app reads, writes and stores. Stored
data is the minimal per-pull-request analysis snapshot used for
change detection and the confirmed-action audit log.

## Sample data

The demo site runs project CG with issues CG-1 to CG-7 and six sample
pull requests in the contextguard-demo Bitbucket repository. Each pull
request is designed against the rules: one clean and well linked, one
with no work item, one touching session and auth code, one whose change
does not match its linked issue, one linked to a blocked issue, and one
linked to a stale issue. The design and the expected findings
are in docs/sample-data.md. scripts/seed-sample-prs.py recreates the
pull requests through the Bitbucket API.

## Running the tests

Requires Node.js 22.18 or newer.

```sh
npm install
npm test
npm run typecheck
```

The core in src/contracts.ts, src/correlation.ts, src/rules.ts,
src/snapshot.ts and src/intelligence.ts has no runtime dependencies
and no network calls. The service layer in src/backend/service.ts is
tested with stub ports. src/backend/index.ts is the only backend file
that touches the Forge APIs and Forge storage; the UI Kit frontend in
src/frontend/main-ui-kit/ uses @forge/react and @forge/bridge.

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

- In Rovo chat, the direct Bitbucket read depends on consent in the
  same Forge environment as the agent. Forge keeps a separate
  outbound-auth container per environment, so consent on development
  does not carry to production or the reverse. When consent is
  missing in that environment, the agent says so and offers the
  supplied-context check, which works. See
  docs/rovo-bitbucket-auth.md.
- The MCP tools are verified in Atlassian Studio Connected apps and
  were invoked from a published test agent. The external client route
  is prepared end to end, admin toggle steps, OAuth consent and a
  probe script with an authenticated mode, but external third-party
  invocation has not been run and is not claimed. See
  docs/mcp-independent-test.md.
- Confluence knowledge search, the engineering intelligence summary
  and the confirmed comment action are verified live on the demo
  site. Teamwork Graph reads are also verified live: relationships
  returned and were labelled as Teamwork Graph. Graph results still
  depend on the site granting the graph scopes and on data existing;
  when no relationships return, the dashboard labels the fallback as
  connected context assembled from Jira, Bitbucket and Confluence
  records. Graph data is claimed only when relationships actually
  return.
- Change detection, the investigation report and the Context
  Confidence Engine are deployed to development and production and
  verified live on the demo site. Change detection was proven
  across two analyses of the same pull request with a blocked label
  added between them. Tests pass 123 of 123.
- Deployed state, 16 December 2026: development 5.3.0 and
  production 4.2.0, the renamed VANTIQ build. Workspace and
  repository selectors are verified
  live on the demo site, populating from Bitbucket. The MCP tool
  path returned a live direct-read summary for pull request 3. The
  Rovo app agent still returns the honest supplied-context fallback,
  consistent with an Atlassian platform bug affecting action auth
  for apps with both Jira and Confluence scopes. Direct read through
  the app agent is not claimed.
- R-04 is a term-matching suggestion. It prompts a reviewer to check
  coverage. It is not proof that acceptance criteria are unmet.
- R-02 and R-05 depend on Jira issue state, so they only fire when a
  linked issue is blocked or stale.


## Intelligence features

Every analysis in the current code includes a Merge Readiness Score
with transparent deductions, a Blast Radius Map of linked issues,
sensitive areas, knowledge and connected context, a Risk Timeline
Replay of timestamped evidence, and Smart Reviewer Routing by
sensitive area, blocker and connected people. The same intelligence
is returned to the dashboard, Rovo agent and MCP tools. These
features are implemented and unit tested in the current code; they
are not claimed live until the build containing them is deployed and
verified, since the 16 December deployed versions above predate them.
