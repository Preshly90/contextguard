# VANTIQ architecture

A clearer view of engineering risk.

VANTIQ is an Atlassian Forge platform that connects development
activity, project issues and organisational knowledge to identify,
explain and help resolve engineering risks. Category: Apps for
Software Teams. Bonus targets: Best Agents and Best Atlassian MCP.
Additional target: Teamwork Graph.

## Diagram

```
Atlassian ecosystem
  Jira          project issues, statuses, people, links
  Bitbucket     development activity: pull requests, branches, commits
  Confluence    organisational knowledge: decisions, runbooks, designs
        |
        v
VANTIQ intelligence engine
  Context retrieval      fetch the change, its linked issues and
                         related Confluence knowledge
  Relationship mapping   Teamwork Graph traversals plus relationships
                         from the retrieved records
  Risk analysis          deterministic rules R-01 to R-06 over the
                         retrieved context
        |
        v
Capability blocks
  Risk engine       identify and explain risks, with evidence and
                    recommendations
  Rovo agent        reason over the evidence and recommend next steps
  MCP tools         expose the analysis as actionable, read-only tools
  Teamwork Graph    connect organisational context: related work
                    items, linked pull requests, goals, page people
        |
        v
VANTIQ dashboard (the Jira global page)
  Risk reports, evidence, recommendations and confirmed Jira actions
```

The Jira issue panel shares the dashboard components inside an issue.

## How each part maps to code

- Atlassian ecosystem access lives in `src/backend/index.ts` as live
  ports: Jira REST, Confluence CQL search, Teamwork Graph curated
  queries, and Bitbucket through per-user OAuth. Everything runs as
  the invoking user.
- The intelligence engine lives in `src/backend/service.ts`. Context
  retrieval fetches linked issues and searches Confluence for pages
  mentioning the issue keys or relevant terms. Relationship mapping
  queries Teamwork Graph and assembles connected context from the
  retrieved records. Risk analysis is the deterministic rule set in
  `src/rules.ts`. `src/intelligence.ts` derives the Merge Readiness
  Score, Blast Radius Map, Risk Timeline Replay and Smart Reviewer
  Routing from the same analysis, returned to the dashboard, Rovo
  agent and MCP tools.
- The risk engine is the rule set plus evidence and recommendations
  on every finding.
- The Rovo agent and MCP tools share two read-only actions,
  `analyze-pull-request` and `analyze-supplied-context`. The agent
  reasons over returned evidence and recommends. Neither surface can
  write to Jira.
- Teamwork Graph reads use curated GraphQL queries through
  `api.asUser().requestTeamworkGraph`. See `docs/teamwork-graph.md`.
- The dashboard is `src/frontend/main-ui-kit/shared.jsx` rendered on
  the Jira global page. It shows risk reports, related knowledge,
  connected context, an engineering intelligence summary, and the
  confirmed Jira actions: create follow-up, comment findings,
  transition to in progress, and link the follow-up to the original
  issue. Each write needs an explicit confirm step in the dashboard.

## Honesty rules built into the design

- Findings flag missing context and delivery risk. They never claim a
  change is unsafe or has a vulnerability.
- Connected context is labelled Teamwork Graph only when graph
  relationships were actually read. Empty or failed graph reads fall
  back to relationships assembled from Jira, Bitbucket and Confluence
  records, and the dashboard says so.
- Confluence knowledge shows an honest empty or unavailable message
  when nothing is found or search cannot run.
- The dashboard summary uses live Jira data and counts from the
  current session only. Stored data in Forge storage is one minimal
  analysis snapshot per pull request, for change detection (pull
  request identity, linked issue keys with status and blocked state,
  matched critical file paths, finding rule ids and severities,
  timestamp; supplied-context checks are keyed by a hash of the
  supplied title and branch), plus the confirmed-action audit log,
  latest 50 entries. Snapshots hold no personal data, no file
  contents and no tokens; the audit log holds the confirming account
  id described in PRIVACY.md. Each analysis overwrites the previous
  snapshot for that pull request.
- Every analysis is an investigation report with fixed sections,
  and every finding carries a Context Confidence Engine tier
  (confirmed, strong, suggestion) with its basis signals, separate
  from severity.
- Writes are human-confirmed in the dashboard only. The Rovo agent
  and MCP tools are read-only by construction.
