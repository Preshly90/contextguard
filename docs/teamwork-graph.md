# Teamwork Graph in VANTIQ

VANTIQ reads connected organisational context from the Atlassian
Teamwork Graph. This note records what is genuinely available, what
the app does with it, and where the limits are.

## Availability, checked 13 December 2026

- The Teamwork Graph Consumption API entered Preview on 15 October
  2026 and is available to all users in Forge Preview.
  Source: https://developer.atlassian.com/platform/teamwork-graph/changelog/
- Forge apps call it with `api.asUser().requestTeamworkGraph(query,
  variables, operationName)` in the backend, or `requestTeamworkGraph`
  from `@forge/bridge` in the frontend. VANTIQ uses the backend
  form so the Rovo agent and MCP tools get the same context.
  Source: https://developer.atlassian.com/platform/forge/call-the-teamwork-graph-api/
- Queries are curated GraphQL fields or persisted Cypher. Raw Cypher
  at request time is not available to new apps. Curated fields need
  no registration.
  Source: https://developer.atlassian.com/platform/teamwork-graph/curated-queries/
- Operation names must match the `[company]_[operation]` shape.
  VANTIQ uses one operation per traversal: `vantiq_issueHierarchy`,
  `vantiq_issuePullRequests`, `vantiq_issueGoals`,
  `vantiq_pageContributors` and `vantiq_pageLinkedPages`. Invalid
  names can fail with HTTP 200
  plus GraphQL errors, so the code checks the errors array, not only
  the HTTP status.
- Scopes are read-only and per object type, and must be granted by a
  site or organisation admin. Missing scopes do not error. Results
  silently omit unreadable types or return empty, so an empty graph
  result is ambiguous and the dashboard labels it as such.
  Source: https://developer.atlassian.com/platform/teamwork-graph/scopes/

## What VANTIQ queries

For up to three linked Jira issues per analysis, separate traversal
operations read:

- `jiraWorkItemHierarchy`: parent, child, blocking, blocked-by and
  linked work items.
- `jiraWorkItemLinkedExternalPullRequests`: pull requests linked to
  the work item in the graph.
- `jiraWorkItemGoals`: goals the work item contributes to.

For up to three related Confluence pages, separate traversal
operations read:

- `confluencePageContributors`: people who contributed to the page.
- `confluencePageLinkedConfluencePages`: pages linked from it.

Arguments are ARIs built from the site cloud id:
`ari:cloud:jira:{cloudId}:issue/{numericIssueId}` and
`ari:cloud:confluence:{cloudId}:page/{pageId}`.

## Scopes requested

Least privilege for the fields above:

- `read:graph:issue:jira`
- `read:graph:goal:atlassian`
- `read:graph:pull-request:external`
- `read:graph:page:confluence`
- `read:graph:user:atlassian`

Adding these scopes makes the next deployment a major version upgrade
that needs admin approval on each site. Forge lint confirms this.

## Honest labelling

Graph relationships are merged with relationships assembled from the
retrieved Jira, Bitbucket and Confluence records. The result is
labelled Teamwork Graph only when at least one relationship actually
came from the graph. When the graph returns nothing or errors, the
dashboard shows connected context assembled from the records and
explains that graph scopes may not be granted yet. Nothing is
fabricated.

## Verification status

Implemented and unit tested with stubbed graph responses, including
success, empty and GraphQL-error shapes. Verified live on the demo
site: graph relationships returned and were labelled as Teamwork
Graph. Results still depend on the site granting the graph scopes
and on data existing; when no relationships return, the dashboard
labels the fallback as connected context assembled from the records.

## Live schema correction, 13 December 2026

The first live read on the demo site failed validation: field
`title` in type `JiraWorkItem` is undefined, at
jiraWorkItemHierarchy/edges/node/title. The fallback labelling worked
honestly and no graph data was claimed.

Field audit against the object type reference:

- JiraWorkItem: no `title`. Use `key`, `summary`, `webUrl`,
  `status { name }`. The curated-queries examples still show `title`;
  the live schema and the object type page win.
- AtlassianGoal: no `title`. Use `name`, `key`, `url`.
- ExternalPullRequest: `title`, `displayId`, `url` exist.
- ConfluencePage: `title`, `webUrl` exist.
- AtlassianUser: `id` and `name` selected. The normaliser also
  accepts a displayName field if one is ever returned, but the query
  does not select it.

Queries are now one traversal per request (hierarchy, linked pull
requests, goals, contributors, linked pages) so one schema surprise
cannot fail the rest. A fixture test in
test/change-detection.test.ts pins the corrected field selections and
the response shape. Sources:
https://developer.atlassian.com/platform/teamwork-graph/api-reference/object-types/JiraWorkItem/
https://developer.atlassian.com/platform/teamwork-graph/api-reference/object-types/AtlassianGoal/
https://developer.atlassian.com/platform/teamwork-graph/api-reference/object-types/ExternalPullRequest/
https://developer.atlassian.com/platform/teamwork-graph/api-reference/object-types/ConfluencePage/
