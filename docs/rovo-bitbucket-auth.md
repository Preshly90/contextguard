# Bitbucket read inside the Rovo agent

## Symptom

Dashboard analysis reads Bitbucket after consent. The Rovo agent
action can report Bitbucket not connected for the same user.

## What the code and manifest already do correctly

The analyze-pr-fn, resolver and resolver-2 functions all declare
providers.auth with the bitbucket provider. The backend uses
api.asUser().withProvider("bitbucket", "bitbucket-api"), the remote
is listed in the provider remotes, and both Bitbucket hosts are in
backend egress. The action checks hasCredentials and returns the
honest not-connected result instead of throwing a consent prompt into
chat. requestCredentials is documented as UI-oriented: the app is
replaced with a button to start the flow, so calling it from a chat
action is not a documented consent path.

Sources:
https://developer.atlassian.com/platform/forge/runtime-reference/external-fetch-api/
https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-action/

## Most likely cause: environment isolation

Forge environments are isolated for outbound auth. Atlassian states
an environment has its own code, manifest, modules, outbound auth
container, environment variables and installations. Provider secrets
are per environment too.

Sources:
https://developer.atlassian.com/platform/forge/security/
https://developer.atlassian.com/platform/forge/cli-reference/providers-configure/

ContextGuard runs development and production side by side, and Rovo
shows both agents. Consent granted on one environment does not carry
to the other. The fix is operational: connect Bitbucket on the
dashboard of the same site, installation and environment as the agent
being invoked, confirm dashboard analysis works there, then ask the
agent again. The not-connected result now names the environment when
the platform supplies it, and explains the per-environment container.

## If same-environment consent still fails

No documented manifest field remains to change. Treat it as a
platform gap in outbound-auth injection into action invocations:
keep the supplied-context fallback, and report it with timestamps,
environment, installation, app version and invocation logs showing
dashboard hasCredentials true and action hasCredentials false for the
same user. Until a same-environment live run proves otherwise,
ContextGuard does not claim direct Bitbucket read inside Rovo.
