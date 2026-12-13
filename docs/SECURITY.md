# ContextGuard security

## Model

ContextGuard runs on Atlassian Forge. Jira, Confluence and Teamwork
Graph calls run as the invoking user, so the app can never read more
than that user can. Bitbucket access is per-user OAuth through
Atlassian, read-only, and tokens are held by Atlassian. The app never
sees a Bitbucket password and never reads file contents.

## Scopes

Least privilege, read-only except Jira write for confirmed actions:
storage:app for snapshots and the audit log, read:jira-work,
write:jira-work, search:confluence,
read:confluence-content.summary, and five read-only Teamwork Graph
scopes. Graph scopes must be granted by an admin; missing scopes
return empty and the dashboard labels the fallback honestly.

## Writes

Jira writes exist only as dashboard resolvers requiring the literal
userConfirmed flag from an explicit confirm step. The Rovo agent and
MCP tools share only two read-only analysis actions, so an agent
cannot write by claiming confirmation. Transitions only move an issue
to an in-progress status, never Done. Every confirmed action appends
an audit entry: action, timestamp, confirming account id, issue keys
and finding ids, latest 50 kept.

## Input handling

Workspace, repository and pull request inputs are validated in the
backend. Pagination next links are followed only on
api.bitbucket.org. Issue and pull request text is treated as
untrusted data: rules are deterministic, and the agent prompt directs
answers to the returned report only.

## Secrets

No secret is committed. The Bitbucket OAuth client secret is set per
environment through the Forge CLI and held by Atlassian. The
repository is secret-scanned before every push.

## Rate limits and bounds

Calls are bounded: pagination caps at ten pages per collection with
truncation warnings, one retry after HTTP 429 honouring Retry-After
up to five seconds, then plain retry guidance. Nothing is invented
from missing data.

## Known limits

Direct Bitbucket read inside the Rovo agent depends on consent in the
same Forge environment; see docs/rovo-bitbucket-auth.md. External
MCP client invocation needs the admin exposure toggle; see
docs/mcp-independent-test.md.
