# VANTIQ test plan

## Automated

`npm test` runs the unit suite (123 tests in the current code).
Coverage: correlation including lookalikes and lowercase keys, all
six rules trigger and non-trigger, confidence tiers, change
detection for every named change type, investigation report sections
and timeline order, Confluence normalisation and empty or unavailable
states, Teamwork Graph success, empty and error labelling with the
corrected schema fixture, pagination merging and truncation, 429
retry and messaging, requireWorkItem on and off, editable follow-up
preview overrides, audit log bounding and malformed storage,
workspace and repository normalisation, both MCP tool contracts,
Merge Readiness Score, Blast Radius Map, Risk Timeline Replay and
Smart Reviewer Routing, and the 17 December debug regressions.
`npm run typecheck` and Forge lint must be clean.

## Live, demo site

Seeded project CG with issues CG-1 to CG-7 and six pull requests in
contextguard-demo, designed per rule. Verified live: all six rules,
Bitbucket consent and direct read on the dashboard, Confluence
knowledge match, Teamwork Graph relationships returned and labelled,
change detection across two analyses with a blocked label added
between them, confirmed comment and follow-up creation, Rovo
supplied-context answers, MCP tools listed in Studio Connected apps
and invoked from a published test agent, fresh-site install through
the sharing link, production deployment for judges.

## Live checklist for each release

1. Analyse pull request 3: R-01 confirmed, R-06 strong twice,
   Confluence page matched, graph context labelled correctly.
2. Analyse pull request 3 again after a state change: change section
   lists the exact changes with the previous timestamp.
3. Analyse pull request 2: R-03 suggestion; turn requireWorkItem off
   and confirm R-03 disappears.
4. Workspace and repository selectors populate when Bitbucket is
   connected; recent selections appear after an analysis.
5. Follow-up preview loads, edits save into the created issue, audit
   log shows the confirmed actions.
6. Rovo: ask what is blocking pull request 3 and what changed.
7. MCP probe: `node scripts/mcp-probe.mjs --external` passes layers
   one and two; external invocation only claimed when run with
   consent.
8. Intelligence output: merge readiness score with deductions, blast
   radius, timeline replay and reviewer routing render on the
   dashboard and appear in the agent and MCP result summary. Not
   claimed live until this passes on a deployed build.

## Not covered

Mobile-width layout and keyboard-only use are untested beyond UI Kit
native behaviour. External third-party MCP client invocation is
prepared but not run. Direct Bitbucket read inside Rovo depends on
same-environment consent; see docs/rovo-bitbucket-auth.md.
