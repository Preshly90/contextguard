# Bitbucket read inside the Rovo agent

Status, 17 December 2026: still not claimed. The dashboard read
works, the MCP tool path returned a live direct-read summary, and
the Rovo app agent still returns the honest supplied-context
fallback. The record below is how that was established.

## Symptom

Dashboard analysis reads Bitbucket after consent on the demo site.
Both Rovo VANTIQ agents (development and production; neither
is marked development in Rovo) return the not-connected fallback for
the same user on the same site. Verified live 2026-12-13 on
development 5.1.0.

## What the code and manifest already do correctly

The analyze-pr-fn, resolver and resolver-2 functions all declare
providers.auth with the bitbucket provider. The backend uses
api.asUser().withProvider("bitbucket", "bitbucket-api"), the remote
is listed in the provider remotes, and both Bitbucket hosts are in
backend egress. requestCredentials is documented as UI-oriented: the
app is replaced with a button to start the flow, so calling it from
a chat action is not a documented consent path.

Sources:
https://developer.atlassian.com/platform/forge/runtime-reference/external-fetch-api/
https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-action/

## Environment isolation ruled out as the whole story

Forge environments are isolated for outbound auth, with separate
code, manifest, modules, outbound-auth container, environment
variables and installations. Consent on one environment does not
carry to the other. That explained earlier single-agent failures,
but both agents now fail while the dashboard on the same site
analyses successfully, so isolation alone does not explain it.

Sources:
https://developer.atlassian.com/platform/forge/security/
https://developer.atlassian.com/platform/forge/cli-reference/providers-configure/

## Platform evidence

Atlassian staff confirmed a bug in November 2026 where internal
authentication fails in actions via MCP when an app has both Jira
and Confluence scopes. VANTIQ declares both. That report is
about MCP invocation, but it shows action-context auth injection is
fragile for cross-product apps, which matches the Rovo symptom.

Source:
https://community.developer.atlassian.com/t/forge-rovo-asuser-tools-always-return-mcp-unauthenticated-user-consent-required-consent-does-not-persist/104088

## Fix applied

hasCredentials is no longer trusted as the only gate in action
context. The action attempts the Bitbucket read and treats an
authentication failure (NEEDS_AUTHENTICATION_ERR, or Bitbucket 401
or 403) as the honest fallback. If credentials are present but
hasCredentials misreports in action context, the read now succeeds.
This needs a live Rovo run to prove; until then direct Bitbucket
read inside Rovo is not claimed.

## Fallback behaviour

When the read still cannot run, the result and the agent prompt
direct the agent to ask for the pull request title, description and
branch and run the supplied-context check immediately, and give the
dashboard path for the full live read. The conversation does not
dead-end at not connected.

## Reporting a platform gap

If the attempt-read fix still fails live, report it with timestamps,
environment, installation, app version and invocation logs showing
dashboard hasCredentials true and the action fetch failing for the
same user.
