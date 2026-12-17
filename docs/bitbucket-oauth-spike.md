# Bitbucket external OAuth — draft and live spike plan

Status update, 17 December 2026: **this spike is complete and the
plan below is historical.** The OAuth consumer exists, its client id
is in `manifest.yml`, the secret is set per environment, and live
Bitbucket reads through per-user OAuth are verified on the dashboard
(consent, pull request, commits, diffstat, workspace and repository
selectors). Provider `scopes` remain deliberately omitted. The one
path still not claimed is direct Bitbucket read inside the Rovo app
agent; see docs/rovo-bitbucket-auth.md. The original status and
steps are kept below as the record of how it was proven.

Why this route: a single Forge app cannot span Jira and Bitbucket
modules, so VANTIQ is a Jira app (global page, issue panel, Rovo
agent, MCP tools) that reads Bitbucket through Forge external OAuth
(`providers.auth` + `remotes` + egress allowlist), per user, read-only.
The fallback if this spike fails is already built: supplied-context
analysis (user pastes PR title/description/branch, checked against live
Jira issues) needs no Bitbucket access at all.

## What is already in the manifest

- Provider key `bitbucket`, type `oauth2`, bearer token in the
  `Authorization` header.
- Authorization: `https://bitbucket.org/site/oauth2/authorize`
  (remote `bitbucket-auth`, path `/site/oauth2/authorize`).
- Exchange and refresh: `https://bitbucket.org/site/oauth2/access_token`
  with `useBasicAuth: true`, because Bitbucket's token endpoint expects
  the consumer key/secret as HTTP Basic credentials.
- Profile: `GET https://api.bitbucket.org/2.0/user`, resolvers
  `id: uuid`, `displayName: display_name`.
- API remote `bitbucket-api` = `https://api.bitbucket.org`; the backend
  calls `/2.0/repositories/{workspace}/{repo}/pullrequests/{id}` plus
  `/commits` and `/diffstat`, and the workspace and repository list
  endpoints behind the dashboard selectors.
- Egress allowlist: `https://api.bitbucket.org` and
  `https://bitbucket.org` under `permissions.external.fetch.backend`.
- Functions that touch Bitbucket (`resolver`, `resolver-2`,
  `analyze-pr-fn`) declare `providers.auth: [bitbucket]`.
- `scopes` are deliberately **omitted** from the provider. Bitbucket
  defines scopes on the OAuth consumer and does not support the scope
  parameter on grant requests, and Forge provider scopes cannot be
  removed once set (removing one means a new provider key). Omitting
  first is the reversible choice; see spike step 6.
- No `revokeToken` action: Bitbucket documents no revocation endpoint
  for this flow. Users revoke from their Bitbucket connected-apps
  settings; Forge then fails `hasCredentials`/fetch and the UI offers
  reconnect. Verify behaviour in spike step 5.

## Exact spike steps (build window, needs the user's accounts)

Timebox: half a day on 18 Dec. If step 4 is not working by then, ship
the supplied-context path as the Bitbucket story and revisit only if
time remains after the demo video is safe.

1. **Create the OAuth consumer** (user's Bitbucket, phone browser is
   enough): workspace `preshly90-dev` → Workspace settings → Apps and
   features → OAuth consumers → Add consumer.
   - Name: `VANTIQ`.
   - Callback URL: exactly
     `https://id.atlassian.com/outboundAuth/finish`.
   - Permissions: `account` and `pullrequest` only. `pullrequest`
     implies read access to the destination repository. Do **not** grant
     `pullrequest:write` or `repository:write`; VANTIQ is
     read-only against Bitbucket.
   - Private consumer: check what the toggle says in the UI. If
     "private" restricts authorisation to workspace members, leave it
     off if judges should connect their own Bitbucket; on only if the
     demo uses the user's workspace. Record the choice.
   - Copy the consumer **Key** (client id) and **Secret**. The secret
     goes nowhere near the repo, chat logs or manifest.
2. **Wire the client id**: replace
   `PLACEHOLDER_BITBUCKET_OAUTH_CLIENT_ID` in `manifest.yml` with the
   consumer key. This value is not secret and is versioned with the app.
3. **Deploy and set the secret per environment** (sandbox, Forge CLI
   logged in with the user's token):
   - `forge lint` (passes as of 13 Dec 2026, including `app.rovo`).
   - `forge deploy` (development), then
     `forge providers configure bitbucket --read-oauth-client-secret`
     with the secret on stdin, never as a CLI argument.
   - `forge install --demo-site` (or `--upgrade` if already installed)
     on the demo site `one-atlas-lxky.atlassian.net`.
   - Repeat deploy + `forge providers configure bitbucket
     --read-oauth-client-secret -e production` before the judges'
     installation link is made. A secret set in development does not
     carry to production.
4. **Prove the happy path in the UI first** (consent prompts belong in
   the UI, not chat):
   - Seed data: a Jira issue in a known project (for example a High
     priority, In Progress issue, plus a Blocked one) and a pull request
     in `preshly90-dev/contextguard-demo` whose title/branch mention
     those keys and which touches a `src/auth` path.
   - Open VANTIQ from the Jira Apps menu → Connect Bitbucket →
     approve consent → status shows connected.
   - Analyse the seeded pull request; expect R-01 (and R-02/R-06 as
     seeded) with evidence links that open the real PR and issues.
   - Run the supplied-context check with the same title/branch; expect
     the same Jira-side findings with no Bitbucket call.
   - Create a follow-up from the findings via the two-step confirm;
     expect a real Jira issue created as the user. Confirm there is no
     way to trigger creation from the agent or MCP tools.
5. **Prove the failure paths**:
   - Before connecting, ask the Rovo agent to analyse the PR: expect the
     honest "Bitbucket is not connected" answer pointing at the Jira
     page, not an error or a fabricated result.
   - Revoke VANTIQ in Bitbucket's connected-apps settings, then
     analyse again in the UI: expect a reconnect prompt, not a crash.
   - Analyse a PR mentioning a non-existent Jira key: expect a warning
     naming the key, with other findings still returned.
   - Wait for / force token expiry if practical (Bitbucket access
     tokens live about 1–2 hours) and confirm refresh works silently.
6. **Only if consent loops or `hasCredentials` never turns true**: try
   adding `scopes: [account, pullrequest]` to the provider, redeploy,
   reinstall/upgrade, retest. Remember this is sticky: scopes cannot be
   removed later without changing the provider key and making every
   user re-authorise. Do not add scopes speculatively.
7. **Agent and MCP surfaces**: enable the VANTIQ agent in Rovo
   Chat on the demo site and run both actions from chat; add the MCP
   tools to a custom agent in Rovo Studio and run them there. External
   (third-party client) MCP exposure is off by default and needs a site
   admin toggle per installation; only demo it if that toggle is
   reachable in time.

## Open questions the spike must answer

- Does omitting provider `scopes` complete consent and make
  `hasCredentials()` true, given Bitbucket scopes live on the consumer?
- Does `useBasicAuth: true` satisfy Bitbucket's token exchange and
  refresh through Forge, and does refresh rotate correctly?
- Do the profile resolvers (`uuid`, `display_name`) satisfy Forge, or
  does it need `nickname` / a nested avatar path?
- Does Forge backend fetch follow the pull-request `diffstat` redirect?
- Does `requestCredentials()` work from a Rovo/MCP action, or only from
  a UI resolver? Current code assumes UI-only and answers honestly from
  actions; switch only if the spike proves otherwise.
- What exactly do resolver and action contexts contain (`siteUrl`,
  issue/project keys, invoking user), and does `api.asUser()` in an
  action run as the chatting user for Jira reads?
- Answered 13 Dec 2026: the Forge bundler (ts-loader + webpack) rejects
  `noEmit` tsconfigs and cannot resolve `.ts`-extension or rewritten
  `.js` imports. The repo now uses extensionless imports, tests run via
  `tsx`, and lint passes. Still open: do the UI Kit controlled
  `Textfield`/`TextArea` `onChange` handlers behave as written?
- Can a judge outside the workspace authorise against the consumer
  (private-consumer setting), and what setup instructions do judges
  need for Bitbucket versus the supplied-context path?

## Fallback if the spike fails

Ship Jira-only: global page + issue panel + Rovo agent + MCP tools over
supplied-context analysis and live Jira reads, with human-confirmed
follow-up creation. That is a genuine, working entry; live Bitbucket
reads become a stretch goal, not a submission blocker. Do not fake
Bitbucket data in the demo.

## Sources

- Forge providers reference:
  https://developer.atlassian.com/platform/forge/manifest-reference/providers/
- Forge external OAuth tutorial:
  https://developer.atlassian.com/platform/forge/use-an-external-oauth-2.0-api-with-fetch/
- Forge external authentication runtime API:
  https://developer.atlassian.com/platform/forge/runtime-reference/external-fetch-api/
- `forge providers configure`:
  https://developer.atlassian.com/platform/forge/cli-reference/providers-configure/
- Bitbucket Cloud OAuth:
  https://support.atlassian.com/bitbucket-cloud/docs/use-oauth-on-bitbucket-cloud
- Rovo agent module:
  https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-agent/
- Rovo MCP module:
  https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/
- Action module:
  https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-action/
