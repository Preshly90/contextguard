# VANTIQ MCP, independent test path

The MCP tools must be demonstrable without the Rovo agent. A manifest
declaration alone is not evidence. There are three layers of proof,
from weakest to strongest. Run all three after deployment.

Tools under test, declared in `rovo:mcp` in manifest.yml:

- `analyze-pull-request`: workspace, repository, pull request number.
  Returns the investigation report, reviewer brief, change summary
  and intelligence output (merge readiness, blast radius, timeline
  replay, reviewer routing).
- `analyze-supplied-context`: title, optional description, branch and
  changed files. Same return shape, no Bitbucket access needed.

Both are read-only. Neither can write to Jira.

## Layer 1: tool contracts, local, no deployment needed

```sh
npm test
```

`test/change-detection.test.ts` exercises both tool contracts through
the service layer with stub ports and asserts the structured output:
investigation report sections, reviewer brief, change summary,
confidence tier and basis on every finding. This proves the tools'
behaviour, not their exposure.

## Layer 2: endpoint probe, no credentials

```sh
node scripts/mcp-probe.mjs
```

Checks that Atlassian has registered the MCP server for this app:
OAuth protected-resource metadata answers, and an unauthenticated MCP
`initialize` is refused with 401 and a `WWW-Authenticate` challenge.
Endpoint: `https://mcp.atlassian.com/forge/3052775c-f3df-42c7-90cc-fff838b50af0`.
This proves the server is deployed and discoverable. It does not
prove authenticated invocation.

## Layer 3: authenticated invocation, independent of the agent

Route A, Rovo Studio custom agent. This uses the MCP tools through
Connected apps, not the built-in VANTIQ agent:

1. In Jira, select Ask Rovo, open the agent selector, choose Create
   agent, then skip to manual step.
2. Tools, Add tools, Connected apps. Select VANTIQ. Both tools
   must be listed: Analyse pull request and Analyse supplied context.
   Tick both, Add, name the agent, Publish, select it.
3. Ask: "Check this change against Jira. Title: CG-3 Migrate session
   storage to Redis. Branch: feature/CG-3-session-redis."
4. Success: the reply carries the investigation report with the R-01
   finding for CG-3, its confidence tier and basis, and the change
   summary. Ask again and the change summary must compare against the
   stored snapshot instead of saying first analysis.
5. Ask: "What is blocking pull request 3 in workspace preshly90-dev,
   repository contextguard-demo?" Success: blockers answered from the
   report, or the honest Bitbucket-not-connected answer.

Route B, external MCP client. Strongest proof, needs an admin toggle.
Rovo MCP is Preview but fully supported. External exposure is
disabled by default and is set per app installation, per site, by an
organisation admin. MCP calls consume Rovo credits from the
organisation pool. Sources:
https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/
https://support.atlassian.com/organization-administration/docs/configure-tools-for-an-external-mcp-server/

1. admin.atlassian.com, select the organisation, then Apps, Sites,
   the site, Connected apps, VANTIQ.
2. View app details, Tools tab. Enable both tools:
   analyze-pull-request and analyze-supplied-context.
3. Add the remote server to an MCP client, for example Claude Code:
   `claude mcp add --transport http vantiq https://mcp.atlassian.com/forge/3052775c-f3df-42c7-90cc-fff838b50af0`
   then run /mcp to connect. Generic remote HTTP clients take
   {"mcpServers": {"vantiq": {"type": "http", "url":
   "https://mcp.atlassian.com/forge/3052775c-f3df-42c7-90cc-fff838b50af0"}}}.
   No static auth header: the client discovers OAuth from the
   endpoint.
4. Approve the OAuth 2.1 consent, selecting the site where exposure
   is enabled. Tools then run as the invoking user on that site.
5. List tools. Success: `analyze-pull-request` and
   `analyze-supplied-context` with descriptions and input schemas.
6. Invoke `analyze-supplied-context` with the CG-3 title and branch
   above. Success: investigation report naming CG-3 and rule R-01.
   This is the cleanest first external proof because it needs no
   Bitbucket provider credentials.
7. Invoke `analyze-pull-request` for preshly90-dev/contextguard-demo
   pull request 3. A Bitbucket-not-connected answer still proves MCP
   invocation; a full report proves the Bitbucket path too. Consent
   must exist in the same Forge environment; see
   docs/rovo-bitbucket-auth.md.

Probe script: `node scripts/mcp-probe.mjs --external` prints these
steps and the client configuration. With an OAuth access token from
the consent flow in MCP_ACCESS_TOKEN it also runs authenticated
initialize, tools/list and a supplied-context tools/call, failing
loudly if either tool is missing. The token is never printed.
Without a token it states plainly that authenticated external
invocation was not run.

Caveat: for reliable asUser execution from a third-party client the
user needs an app consent entry in their Atlassian Connected apps;
Atlassian documents this as a known issue. Source:
https://developer.atlassian.com/platform/forge/read-jira-issues-with-a-rovo-mcp-tool/

## What still needs live verification after deployment

Done: layer 2 probe, and Route A listing and invocation in Studio
Connected apps, including a live direct-read summary for pull
request 3 through the MCP tool path.

Still open:

- Route B external client listing and invocation. Not run yet; do not
  claim third-party MCP client use until it is.
- Re-run layers 1 and 2 and Route A against any newly deployed
  build before claiming its changes live.
