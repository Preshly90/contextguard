# VANTIQ product specification

A clearer view of engineering risk.

VANTIQ is an Atlassian Forge platform for software teams. It
connects development activity in Bitbucket, project issues in Jira and
organisational knowledge in Confluence, identifies and explains
delivery risk around a pull request, and helps resolve it with
human-confirmed Jira actions.

## Users

Reviewers deciding whether a change is ready, team leads watching
delivery risk across a project, and engineers checking their own
change before requesting review.

## Core journey

1. Install on a Jira site and connect Bitbucket with read-only OAuth.
2. Pick a workspace and repository, or type them, and enter a pull
   request number. Recent selections are offered in the session.
3. VANTIQ reads the pull request, its commits and changed files
   (paginated, with honest truncation warnings), correlates Jira
   issue keys from title, description, branch and commits, reads the
   linked issues as the user, searches Confluence for related
   knowledge, and maps relationships including Teamwork Graph where
   scopes and data allow.
4. The investigation report shows the pull request summary, linked
   issues and states, evidence timeline, what changed since the last
   analysis, files and sensitive paths, findings with explanations,
   recommended next actions, and reviewer decisions. The same
   analysis carries a Merge Readiness Score, Blast Radius Map, Risk
   Timeline Replay and Smart Reviewer Routing.
5. The reviewer confirms any Jira write in the dashboard: follow-up
   issue with an editable preview, findings comment, in-progress
   transition, or linking the follow-up to the original issue. Every
   confirmed action is recorded in the audit log.

## Rules

Six deterministic rules, R-01 to R-06: linked issue not done, linked
issue blocked, no linked work item (configurable), acceptance
criteria terms missing, stale linked issue (configurable window),
sensitive paths changed. Each finding carries severity, a confidence
tier (confirmed, strong or suggestion) with its basis, evidence links
and a recommendation. Findings flag missing context. They never claim
a change is unsafe.

## Change detection

Each analysis stores a minimal snapshot per pull request in Forge
storage; supplied-context checks are keyed by a hash of the supplied
title and branch, never the text itself. The next analysis diffs against it: issue reopened,
dependency became blocked, critical file added, linked issue replaced
or removed, and the reverse of each. The first analysis says plainly
there is no previous snapshot.

## Surfaces

Jira global page dashboard, Jira issue panel, Rovo agent, and MCP
tools exposing the same two read-only analysis actions. Writes exist
only in the dashboard behind human confirmation.

## Non-goals

No autonomous merge, deploy or issue closure. No code contents read.
No vulnerability scanning claims. No personal data stored beyond the
audit log account id described in PRIVACY.md.
