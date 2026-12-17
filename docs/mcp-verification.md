# VANTIQ MCP verification

Status update, 17 December 2026: Route A below is done. The MCP
tools are verified in Atlassian Studio Connected apps and were
invoked from a published test agent, and the MCP tool path returned
a live direct-read summary for pull request 3. Route B, external
third-party client invocation, has not been run and is not claimed.

Researched 13 December 2026. Question: how is a Forge `rovo:mcp` MCP server discovered and invoked, and can we verify VANTIQ's module on the demo site before claiming the Codegeist MCP bonus?

## What VANTIQ declares

From `manifest.yml`:

```yaml
rovo:mcp:
  - key: contextguard-mcp
    name: VANTIQ MCP
    tools:
      - analyze-pull-request
      - analyze-supplied-context
```

Both tools are existing `action` modules with `actionVerb: GET`, shared with the `rovo:agent` module. `app.rovo` metadata (tag, description, keywords) is present, which matters because from 5 January 2027 Atlassian blocks deployment of `rovo:mcp` apps without it. App ID: `ari:cloud:ecosystem::app/3052775c-f3df-42c7-90cc-fff838b50af0`.

This declaration matches the documented manifest structure exactly: `key`, `name` (max 30 characters), `tools` (action keys, max 50). Source: https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/

## How Forge MCP servers are exposed

Rovo MCP is in Preview, fully supported, suitable for early adopters in production, with shorter deprecation windows than GA features. There are two invocation surfaces, and neither is the Developer Console, which explains why the console shows no MCP URL or status: the console is simply not where MCP exposure is managed.

### 1. Custom agents in Rovo Studio (no admin toggle)

Tools declared in `rovo:mcp` are available to custom agents in Rovo Studio on any site where the app is installed and Rovo is activated. Discovery is through the agent builder:

1. In Jira, select **Ask Rovo** in the top menu.
2. In the Rovo side panel, open the agent selector and choose **Create agent**.
3. Select **skip to manual step** to open agent configuration.
4. In the **Tools** section, select **Add tools**.
5. Scroll to **Connected apps**, select the app, tick the tool, select **Add**.
6. Name the agent, **Publish**, select it in the agent selector, and chat. The agent calls the tool with input from the conversation.

Source: https://developer.atlassian.com/platform/forge/read-jira-issues-with-a-rovo-mcp-tool/ (same flow in https://developer.atlassian.com/platform/forge/build-a-hello-world-rovo-mcp/)

### 2. Third-party MCP clients (admin must enable, Preview)

External exposure is **disabled by default**. A site or org admin enables it per app installation:

1. Atlassian Administration (admin.atlassian.com) → **Apps → Sites → your site → Connected apps**.
2. Select the Forge app, open its app details, turn on the tools to expose (Tools / Tools selection tab).

Each installed app then exposes its tools at:

```
https://mcp.atlassian.com/forge/<appId>
```

where `<appId>` is the UUID after `ari:cloud:ecosystem::app/`. For VANTIQ:

```
https://mcp.atlassian.com/forge/3052775c-f3df-42c7-90cc-fff838b50af0
```

Auth is OAuth 2.1: the client opens a consent screen where the user picks a site (limited to sites where the app is installed and exposure is enabled), reviews scopes and tools, and approves. Invocations run subject to the invoking user's own permissions. Any MCP-compatible client works (Claude Code, Cursor, ChatGPT, and similar) via remote MCP server configuration.

Sources: https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/ and https://support.atlassian.com/organization-administration/docs/configure-tools-for-an-external-mcp-server/

Known caveat from Atlassian's tutorial: for reliable `asUser()` execution from a third-party client, the invoking user needs an app consent entry for the app in their Atlassian Connected apps; without it, remote `asUser()` calls can fail. Atlassian suggests `asApp()` as the workaround. VANTIQ's actions read Jira as the user, so the supplied-context tool is the safer first test, and a consent entry likely already exists for the demo account because Bitbucket consent was granted through the app. Source: https://developer.atlassian.com/platform/forge/read-jira-issues-with-a-rovo-mcp-tool/

Other restrictions:

- Rovo must be activated on the site to expose tools to Rovo. The demo site already runs Rovo (the VANTIQ agent was tested live), so this is satisfied.
- App-based tools access only data in the workspace where the app is installed. VANTIQ is installed on Jira on the demo site, which is where project CG lives.
- When multiple products have different versions installed, exposed tools reflect the latest version.
- MCP calls consume Rovo credits from the organisation pool.
- No Runs on Atlassian or specific plan requirement is stated in the module documentation. The app's "not eligible for Runs on Atlassian" deploy notice is unrelated to MCP exposure.

## Evidence the endpoint already exists

Probed 13 December 2026 from the sandbox, unauthenticated:

- `GET https://mcp.atlassian.com/.well-known/oauth-protected-resource/forge/3052775c-f3df-42c7-90cc-fff838b50af0` returns 200 with OAuth metadata naming the resource, the authorization server, and scopes including `read:jira-work` and `write:jira-work`.
- `POST` of an MCP `initialize` JSON-RPC request to the endpoint returns 401 `invalid_token` with a `WWW-Authenticate` header pointing at that metadata. That is the expected response for an unauthenticated MCP client, and it confirms Atlassian has registered an MCP server for this app ID. A plain GET returns 404 because MCP uses POST.

So the server is deployed and discoverable; what remains unproven is an authenticated tool invocation.

## Verification path on the demo site

Two independent routes, either of which proves invocation. Route A is faster and needs no admin settings change.

### Route A: Rovo Studio custom agent (recommended first)

1. Sign in to one-atlas-lxky.atlassian.net, open Jira, select **Ask Rovo**.
2. Agent selector → **Create agent** → **skip to manual step**.
3. **Tools → Add tools → Connected apps** → select VANTIQ → tick **Analyse supplied context** (and optionally **Analyse pull request**) → **Add**.
4. Name it, for example "VANTIQ MCP test", **Publish**, select it.
5. Chat: "Check this change against Jira. Title: CG-3 Migrate session storage to Redis. Description: Moves sessions to Redis. Branch: feature/CG-3-session-redis."
6. Success looks like: the agent calls the tool and replies with the R-01 finding for CG-3 (linked issue not done), matching the supplied-context result already proven in the UI and via the Rovo agent. Screenshot the Tools section showing the VANTIQ tools under Connected apps, and the reply, for the submission and video.

Note: this proves the `rovo:mcp` tools are invocable by an agent. It is distinct from the built-in `rovo:agent`, which uses the same actions through a different module.

### Route B: external MCP client (strongest proof, needs admin toggle)

1. admin.atlassian.com → **Apps → Sites → one-atlas-lxky → Connected apps** → VANTIQ → app details → turn on both tools.
2. In an MCP client, add remote server `https://mcp.atlassian.com/forge/3052775c-f3df-42c7-90cc-fff838b50af0`. For Claude Code: `claude mcp add --transport http vantiq https://mcp.atlassian.com/forge/3052775c-f3df-42c7-90cc-fff838b50af0`, then authenticate via `/mcp` and approve the OAuth consent, selecting the demo site.
3. List tools: success is `analyze-pull-request` and `analyze-supplied-context` appearing with their descriptions and input schemas.
4. Invoke `analyze-supplied-context` with title "CG-3 Migrate session storage to Redis", branch "feature/CG-3-session-redis". Success is a findings payload naming CG-3 and rule R-01.
5. Then invoke `analyze-pull-request` for preshly90-dev/contextguard-demo PR 3. This may return the honest "Bitbucket is not connected" result if external-auth consent does not carry into MCP invocation, the same behaviour seen in the Rovo agent. That still proves MCP invocation; the supplied-context result proves the analysis.

Route B needs a desktop MCP client and an org-admin toggle. The account owns the demo site, so admin rights should be available, but this route cannot be done from the phone alone.

## Codegeist MCP bonus criteria

Devpost lists "Best app with Atlassian MCP: $1,500 to 6 projects that use a Forge app exposing an MCP server", and the resources page specifies exposing tools via the Rovo MCP server using the `rovo:mcp` module. The demo video must demonstrate bonus prize specifics. Sources: https://codegeist2026.devpost.com/ and https://codegeist2026.devpost.com/resources

## Recommendation

Claim the MCP bonus, but only after Route A (or B) invocation is captured. The declaration is correct, the endpoint is live and OAuth-gated, and the tools are the same actions already proven through the UI and Rovo agent, so verification is a demonstration step, not a build step. Route A should take minutes in the browser and gives screenshot and video material. If Route A fails to list VANTIQ under Connected apps, fall back to Route B; if both fail, drop the MCP claim and keep the Rovo agent bonus, which is already proven.

For the submission text, describe it accurately: tools exposed via `rovo:mcp`, invocable from Rovo Studio custom agents and, once a site admin enables external exposure, from third-party MCP clients at the app endpoint. Do not claim third-party client use unless Route B is actually run.
