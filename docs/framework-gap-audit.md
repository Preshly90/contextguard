# VANTIQ framework gap audit

Current state is in the latest addendum at the end of this file
(17 December 2026). The tables below are the dated 13 December audit
and are kept as history; where they conflict with a later addendum,
the addendum wins.

Audited 13 December 2026 against
`ContextGuard_Complete_Build_Framework_0_wf8z.pdf` (v1.0, 12 December
2026), the code in this repository, and the verified live state on the
demo site. Nothing is marked verified beyond what was actually
demonstrated live.

Status key:

- ✅ LIVE — implemented and verified live on the demo site
- 🟦 IMPL — implemented and unit-tested, not yet demonstrated live
- 🟨 PARTIAL — partially implemented, or implemented with a gap
- ⬜ NOT — not implemented
- 🔀 CHANGED — deliberately changed or dropped, reason given

## Project setting and thesis

| Framework item | Status | Evidence |
| --- | --- | --- |
| Codegeist 2026, confirm live rules and deadline | 🟨 PARTIAL | Devpost joined, deadline 22 Dec 21:00 WAT known. Submission not yet made, so final rules check still owed. |
| Individual entrant, AI-assisted build | ✅ LIVE | Solo entry as planned. Whether agent-built code counts as the entrant's own work remains unconfirmed in the rules. |
| Primary track: Apps for Software Teams | ✅ LIVE | App built and positioned for that track. |
| Prize targets: main track + Rovo + MCP bonuses | 🟨 PARTIAL | Rovo agent proven live. MCP module declared but unverified, so the MCP bonus claim is not yet safe. |
| Teamwork Graph as stretch scope | ⬜ NOT | Not investigated or built. Correctly deferred behind P0/P1, but also not documented as out of scope anywhere yet. |
| Android phone, GitHub Codespaces cloud workspace | 🔀 CHANGED | Built in the agent sandbox instead of Codespaces. Same constraint satisfied, different environment. |
| Free entitlements and free tiers only | ✅ LIVE | No paid dependency used. |
| Product promise: correlate change with Jira work, evidence-backed signals, authorised follow-up | ✅ LIVE | Proven end to end on seeded PRs #1 to #4 and issues CG-1 to CG-4, follow-up CG-5 created. |

## 1.3 MVP boundary

| Build in MVP | Status | Evidence |
| --- | --- | --- |
| Jira project/issue context retrieval | 🟨 PARTIAL | Issue retrieval live (`fetchJiraIssue` in `src/backend/index.ts`). Project-level retrieval (list project issues) was never built. |
| Bitbucket PR context for a selected repository | ✅ LIVE | OAuth consent plus live PR, commits and diffstat reads proven. |
| Deterministic correlation and explainable risk rules | ✅ LIVE | `src/correlation.ts`, `src/rules.ts`. R-01, R-03, R-04, R-06 demonstrated live. |
| Evidence-linked risk report and dashboard | 🟨 PARTIAL | Evidence-linked report live in `shared.jsx`. No dashboard: no risk counts, recent analyses, or project/repository selectors. |
| Human-approved Jira follow-up creation | ✅ LIVE | Two-step confirm created CG-5. Confirmation is structural (`userConfirmed: true` literal, UI resolver only). |

Do-not-build list (autonomous merge/deploy, scanner replacement,
unbounded agent autonomy, enterprise analytics, paid integrations):
all respected. ✅ LIVE by omission, and the agent prompt in
`manifest.yml` actively forbids unsafe/vulnerability claims.

## 2.1 Core user journey

| Step | Status | Evidence |
| --- | --- | --- |
| Install, grant only required permissions | ✅ LIVE | Installed dev and production; scopes `read:jira-work`, `write:jira-work` only. |
| Open UI, select Jira project and connected Bitbucket repo/PR | 🟨 PARTIAL | User types workspace, repository and PR number as free text. No project selector, no repository or PR picker. |
| Retrieve PR metadata and Jira issues via documented APIs, as the user | ✅ LIVE | `api.asUser()` for Jira, per-user external OAuth for Bitbucket. |
| Correlation: direct links first, then conservative matching | 🟨 PARTIAL | Tier 1 direct keys only. No Tier 2 development-panel linkage, no Tier 4 heuristic suggestions. |
| Signals with severity, reason, evidence, timestamp, confidence | 🟨 PARTIAL | All five exist in the data (`src/contracts.ts`). The UI displays severity, reason and evidence links, but not confidence or timestamp. |
| Inspect source records | ✅ LIVE | Evidence links open the real Jira issue and PR. |
| Create follow-up after reviewing title, description, project, type | 🟨 PARTIAL | Only the project key is editable. Title and description are generated and not previewed or editable; issue type is fixed to Task in the UI. |
| Result recorded and shown; failures explicit and retryable | 🟨 PARTIAL | Result shown (created key as plain text, not a link). Nothing is recorded: no audit log. Retry means clicking again. |

## 2.2 Functional requirements

| ID | Requirement | Status | Evidence |
| --- | --- | --- | --- |
| FR-01 | Installation and setup explains scopes and connection state | 🟨 PARTIAL | Connection state banner live. Required scopes are never explained in the UI. |
| FR-02 | Jira retrieval with pagination and API errors | 🟨 PARTIAL | Single-issue fetch by key; unreadable issue becomes a warning. No project fetch, no pagination anywhere. |
| FR-03 | Bitbucket PR retrieval, unavailable permissions reported | ✅ LIVE | Not-connected state reported honestly in UI and Rovo. |
| FR-04 | Correlation, every match has a reason | 🟨 PARTIAL | Matches carry source and excerpt (`IssueKeyMatch`), but the UI never shows where a key was found. |
| FR-05 | Deterministic findings, no unsupported vulnerability claims | ✅ LIVE | Pure rules, `RULE_VERSION`, tests include a never-claims-vulnerability case. |
| FR-06 | Every finding links to source and shows why | 🟨 PARTIAL | Links and reason shown. Confidence, category, rule version and timestamp exist in data, not displayed. |
| FR-07 | Review and confirm before Jira issue creation | ✅ LIVE | Proven, CG-5. |
| FR-08 | Auditability: outcome, actor, timestamp, source IDs recorded | ⬜ NOT | No audit record is kept. The created issue lists findings and the PR link, which is the closest thing. |
| FR-09 | Distinct permission, rate-limit, network, malformed errors | 🟨 PARTIAL | Not-connected, per-issue warnings and a generic error banner exist. No distinct 429 handling; upstream status is included in warning text only. |
| FR-10 | Responsive UI, mobile and desktop | 🟦 IMPL | UI Kit native components, but mobile-width layout was never actually tested. |

## 2.3 Non-functional requirements

| Requirement | Status | Evidence |
| --- | --- | --- |
| Security: least privilege, no frontend secrets, input validation, no tokens in logs | ✅ LIVE | Two Jira scopes, read-only Bitbucket OAuth, `requireString`/`requirePullRequestId` validation, secret scan clean before publishing. |
| Reliability: bounded calls, pagination limits, rate-limit handling, empty states | 🟨 PARTIAL | Calls are bounded (one PR, its commits pagelen 50, diffstat pagelen 100, one fetch per linked issue) and empty states exist. No pagination beyond first page, no retry or 429 handling. A PR with over 50 commits or 100 changed files is silently truncated. |
| Explainability: rule, evidence, uncertainty per risk | 🟨 PARTIAL | Rule and evidence shown; uncertainty (confidence) computed but not displayed. |
| Performance: progressive load, no whole-site fetch | ✅ LIVE | One PR analysed at a time. |
| Accessibility: keyboard focus, contrast, labels, status text | 🟦 IMPL | Labels on all fields, severity as text lozenges. Keyboard and contrast never tested. |
| Privacy: retrieve only what is needed, avoid retaining content | ✅ LIVE | No storage at all. PRIVACY.md published. |

## 3. Architecture

| Layer | Status | Evidence |
| --- | --- | --- |
| Forge app shell | ✅ LIVE | `manifest.yml`, dev and production environments, sharing enabled. |
| Custom UI (React, Forge bridge) | 🔀 CHANGED | Built with UI Kit (`@forge/react`, `render: native`) instead of Custom UI. Same surfaces, less styling control, no separate frontend build. |
| Backend resolver validates and orchestrates | ✅ LIVE | `src/backend/index.ts` resolver plus validation helpers. |
| Atlassian API adapter with pagination, retries, rate limits | 🟨 PARTIAL | Normalisation in `src/backend/service.ts` is solid. Pagination, retries and rate-limit handling absent. |
| Correlation engine records match method and evidence | 🟨 PARTIAL | Recorded in data, not surfaced in UI. |
| Risk rules engine, versioned and testable | ✅ LIVE | `RULE_VERSION = "1.0.0"`, pure functions, full trigger/non-trigger tests. |
| Action service returns created issue URL | 🟨 PARTIAL | Returns the issue key; UI shows it as plain text, not a link or URL. |
| Rovo/MCP extensions as separate bonus workstream | 🟨 PARTIAL | Rovo proven. MCP declared, unverified. |

## 3.2 Risk model fields

All nine fields exist in `RiskFinding`/`EvidenceReference`
(`src/contracts.ts`): id, category, severity, confidence, summary,
reason, evidence, recommendation, ruleVersion, plus evidence
source/recordId/url/label/observedAt. 🟨 PARTIAL overall because
category, confidence, ruleVersion and observedAt are never displayed
in the UI or the Rovo summary text. Severity bands follow section 4.3
(no blended score). The framework's "Unknown" band is not implemented
as a band; missing data surfaces as warnings instead. 🟨 PARTIAL.

## 4. Correlation tiers and rules

| Item | Status | Evidence |
| --- | --- | --- |
| Tier 1 direct reference (title, description, branch, commits) | ✅ LIVE | All four sources, uppercase keys only, lookalike denylist (UTF-8, SHA-256). Lowercase branch keys deliberately do not match. |
| Tier 2 explicit relationship (Jira development/PR association) | ⬜ NOT | No development-panel or integration API use. |
| Tier 3 user-selected context | 🟨 PARTIAL | Supplied-context path and optional acceptance criteria exist. No issue or document selector. |
| Tier 4 heuristic suggestion, labelled as suggestion | ⬜ NOT | No similarity matching. R-04 is a heuristic review suggestion, but it does not suggest links. |
| R-01 linked unresolved issue, Medium/High by priority | ✅ LIVE | Demonstrated on PRs #1, #3, #4. Priority escalation unit-tested, not demonstrated live. |
| R-02 blocked work, High, explain dependency | 🟦 IMPL | Rule plus blocked detection (status name, label, inward "blocked by" link) unit-tested. Never demonstrated live; no seeded issue is blocked. The finding does not name the blocking issue. |
| R-03 missing work item, low-confidence info, user-enabled | 🟨 PARTIAL | Demonstrated live on PR #2. But `requireWorkItem` defaults to true and no UI or action input can turn it off, so "user has enabled this check" is not really user-controlled. |
| R-04 requirement mismatch, review suggestion only | ✅ LIVE | Demonstrated on PR #4. 🔀 Criteria are now auto-derived from the linked issue description when not supplied, which is better than the framework's user-selected-only design. |
| R-05 stale context, configurable period, show last updated | 🟦 IMPL | Rule unit-tested including boundary. `staleDays` defaults to 14 and is not exposed in the UI or action inputs, so it is not configurable by a user. Never demonstrated live. |
| R-06 sensitive component, user-configured paths | ✅ LIVE | Demonstrated twice on PR #3. 🔀 Ships with default critical paths (auth, session, payments, billing, migrations) because nothing supplied configuration; override exists only as an action input, not in the UI. |

## 5. Data contracts and API design

| Item | Status | Evidence |
| --- | --- | --- |
| AnalyzePullRequestRequest | 🔀 CHANGED | Actual input is workspace/repository/pullRequestId. `cloudId` and `projectKey` from the framework contract are unused; the type remains in `contracts.ts` but nothing constructs it. |
| RiskFinding contract | ✅ LIVE | Matches the framework shape. |
| EvidenceReference contract | ✅ LIVE | Matches, including `confluence` as a possible source that is never produced. |
| CreateFollowUpRequest with `userConfirmed: true` | ✅ LIVE | Exactly as specified, enforced in the resolver. |
| Confirm Forge auth model per product before coding | ✅ LIVE | External OAuth spike documented in `docs/bitbucket-oauth-spike.md`, then proven. |
| Minimum scopes, none speculative | ✅ LIVE | Two Jira scopes; Bitbucket account + pull-request read. |
| Pagination and rate limits | ⬜ NOT | First page only (commits 50, diffstat 100), no 429 handling or retries. |
| Validate IDs against site and user context | 🟨 PARTIAL | Input shape validated; all calls run as the invoking user, which bounds access. No explicit site/project validation. |
| Normalise responses, UI independent of raw shapes | ✅ LIVE | `normaliseJiraIssue`, `normalisePullRequest` in `service.ts`. |
| Separate create permission from read analysis where feasible | 🟨 PARTIAL | One `write:jira-work` scope covers creation; separation is structural (UI-only resolver) rather than permission-based. |
| Target Bitbucket Cloud explicitly and document it | ✅ LIVE | README and spike doc state Cloud, read-only, per-user OAuth. |

## 6. Rovo, MCP, Teamwork Graph

| Item | Status | Evidence |
| --- | --- | --- |
| Rovo agent purpose defined | ✅ LIVE | Manifest prompt and description; agent selectable in Rovo Chat. |
| Rovo actions: list project risks, analyse PR, explain finding, prepare follow-up | 🟨 PARTIAL | Two of four exist: `analyze-pull-request`, `analyze-supplied-context`. No list-project-risks, no explain-finding, no prepare-follow-up (deliberately, writing stays UI-only). |
| Typed schemas, server-side validation | ✅ LIVE | Manifest action inputs; backend re-validates. |
| Agent reads/recommends; write needs confirmation | ✅ LIVE | Stronger than specified: the agent cannot write at all and directs users to the UI. |
| Rovo test cases: success, missing permission, empty, ambiguous, API failure | 🟨 PARTIAL | Success (supplied-context) and missing-permission (honest not-connected) proven live. Empty, ambiguous and API-failure cases untested. Direct Bitbucket read inside Rovo does not see the UI consent, so the headline agent path currently falls back. |
| MCP module per current bonus rules, schema verified | 🟨 PARTIAL | `rovo:mcp` declared in manifest and accepted on deploy. Developer Console shows no MCP server details, so discovery and invocation are unverified. |
| MCP tools: analyze_pull_request, list_project_risk_findings, get_finding_evidence, prepare_jira_followup | 🟨 PARTIAL | Two tools exposed, sharing the Rovo action backend. The other two do not exist. Tool names use hyphens, not the framework's underscores. |
| MCP write actions gated | ✅ LIVE | No write tool exists. |
| MCP testing: discovery, schema, invocation, authorisation, errors | ⬜ NOT | None performed; no reachable endpoint identified yet. |
| Teamwork Graph stretch, only after MVP and bonuses | ⬜ NOT | Not investigated. Not documented as out of scope in the README. |

## 7. User interface

| Screen | Status | Evidence |
| --- | --- | --- |
| Setup / connection | 🟨 PARTIAL | Connection banner with Connect button. No permissions explanation or setup guidance. |
| Overview dashboard (counts, recent analyses, selectors, empty state) | ⬜ NOT | No dashboard. The global page is the analysis form only. |
| Pull request analysis (title/author/status, linked issues, loading/error) | 🟨 PARTIAL | Title and linked issues shown. Author and PR state are fetched but not displayed. Busy state only disables the button; no loading indicator. |
| Findings list (severity, confidence, filter, sort) | 🟨 PARTIAL | Severity-sorted list with lozenges. No confidence display, no filter or sort controls. |
| Finding detail (reason, rule, evidence, recommendation, timestamp) | 🟨 PARTIAL | Inline detail with reason, evidence links, recommendation. No timestamp or confidence; rule ID appears inside the reason text. |
| Create follow-up (editable title/description/project/type, preview, confirm) | 🟨 PARTIAL | Confirm step exists. Only project key editable; no preview of the generated title or description; type fixed. |
| Agent/MCP info screen | ⬜ NOT | Not in the UI. README covers it. |
| Visual direction: professional console, severity colours not colour-alone | 🔀 CHANGED | UI Kit native Atlassian styling instead of a custom dark/navy console. Severity is text plus colour, as required. |
| Mobile-first responsive, large tap targets | 🟦 IMPL | UI Kit layout; never checked at mobile width. |
| Every async action: loading, success, empty, failure states | 🟨 PARTIAL | Success, empty (no findings) and failure states exist. Loading is only a disabled button. |
| Dashboard layout (7.3) | ⬜ NOT | Not built. |

## 8. Repository structure and git workflow

| Item | Status | Evidence |
| --- | --- | --- |
| README, package.json, manifest, tsconfig, .gitignore | ✅ LIVE | All present; README rewritten honestly at publish time. |
| LICENSE | ⬜ NOT | Missing. |
| docs/PRODUCT_SPEC, ARCHITECTURE, SECURITY, TEST_PLAN, DEMO_SCRIPT | 🟨 PARTIAL | None of the five exist. `docs/` holds `bitbucket-oauth-spike.md` and `sample-data.md` instead, which are genuinely useful but are not the specified set. |
| src layout (frontend/backend/shared, services split) | 🔀 CHANGED | Flatter layout: core at `src/`, `src/backend/`, UI Kit frontend. Framework explicitly allowed adjusting to the Forge template. No Confluence service, matching no Confluence feature. |
| tests unit/integration/fixtures | 🟨 PARTIAL | Unit tests only (`test/`, 53 tests). No integration tests or fixture directory; stub ports cover the service layer. |
| main stable, feature branches, coherent commits | 🟨 PARTIAL | Public repo on main. Work was pushed in bulk rather than feature branches. |
| No secrets in Git | ✅ LIVE | Secret scan clean; secrets held outside the repo. |
| Separate dev and production environments | ✅ LIVE | Both deployed; provider secret set per environment. |

## 9. Build sequence steps 00 to 15

| Step | Status | Evidence |
| --- | --- | --- |
| 00 Accounts, site, Devpost, GitHub repo | ✅ LIVE | All exist. Repo is public, not private as the checklist said. 🔀 |
| 01 Cloud workspace (Codespaces) | 🔀 CHANGED | Agent sandbox used instead. |
| 02 Toolchain, Forge CLI authenticated | ✅ LIVE | Forge CLI 16.1.0, scoped token. |
| 03 Scaffold, deploy, install | ✅ LIVE | Deployed and installed on the demo site. |
| 04 Render Custom UI home screen | 🔀 CHANGED | UI Kit global page renders instead. |
| 05 Jira read path, project and paginated issues | 🟨 PARTIAL | Issue-by-key read live. Project fetch and pagination not built. |
| 06 Bitbucket read path | ✅ LIVE | PR, commits, diffstat via external OAuth. |
| 07 Correlation on fixtures and live records | ✅ LIVE | Unit fixtures plus live PRs. |
| 08 Risk rules with evidence | ✅ LIVE | Six rules; four demonstrated live. |
| 09 Report UI | ✅ LIVE | Findings, evidence, errors render. |
| 10 Confirmed Jira action | ✅ LIVE | CG-5 created through the confirm step. |
| 11 Rovo agent invokes a real read-only action | ✅ LIVE | Supplied-context action proven in Rovo Chat; direct PR action answers honestly when Bitbucket is not connected in that context. |
| 12 MCP tools discoverable and invoked | 🟨 PARTIAL | Declared and deployed; discovery and invocation unverified. |
| 13 Optional graph integration or document out of scope | ⬜ NOT | Neither built nor documented as out of scope. |
| 14 Hardening tests | 🟨 PARTIAL | Security basics and regression tests done. Permission, rate-limit and mobile tests not done. |
| 15 Submission package | 🟨 PARTIAL | Install link and README done. Demo video, screenshots and Devpost form outstanding. |

## 10. Testing matrix and release gates

| Area | Status | Evidence |
| --- | --- | --- |
| Install: fresh, upgrade, missing permission | 🟨 PARTIAL | Fresh install and upgrades done live. Missing-permission install not tested. |
| Jira: valid, empty, pagination, 401/403/429/5xx | 🟨 PARTIAL | Valid and unreadable-issue warning covered (unit plus live). No pagination to test; 429 and 5xx paths untested. |
| Bitbucket: valid, missing access, deleted PR, API limit | 🟨 PARTIAL | Valid and not-connected proven live. Deleted PR and rate limit untested. |
| Correlation: title/branch/commit, no key, false match | ✅ LIVE | Unit tests cover all, including lookalikes and lowercase; live PRs confirm. |
| Rules: each trigger and non-trigger | ✅ LIVE | All six rules, 53/53 tests pass. |
| Remediation: cancel, confirm, duplicate click, API failure | 🟨 PARTIAL | Cancel and confirm proven live; API failure shows an error in code. Duplicate-click guard absent: the confirm button is not disabled while creation is in flight, so a double click could create two issues. |
| Security: tampered IDs, unauthorised project, secret scan | 🟨 PARTIAL | Input validation and secret scan done. Unauthorised-project behaviour untested live. |
| UI: mobile width, keyboard, loading, empty/error | 🟨 PARTIAL | Empty and error states exist. Mobile width and keyboard untested. |
| Rovo/MCP: discovery, valid/invalid input, denied access | 🟨 PARTIAL | Rovo valid input and denied-access honesty proven. Invalid input and all MCP cases untested. |
| Gate A: no mocked data in core demo path | ✅ LIVE | Real PRs, real issues. |
| Gate B: every finding has source and reproducible rule | ✅ LIVE | Deterministic rules, evidence links. |
| Gate C: write action user-confirmed and permission-checked | ✅ LIVE | Structural confirmation, runs as the user. |
| Gate D: installs cleanly on a separate test site/account | ⬜ NOT | Only ever installed on the demo site. The sharing link exists but no second-site install has been tried. |
| Gate E: demo video follows a fresh repeatable scenario | ⬜ NOT | No video yet. Seeded data makes the scenario repeatable. |
| Gate F: submission claims match reality | 🟨 PARTIAL | README is honest, including MCP and Rovo limitations. Devpost claims not yet written; MCP bonus must not be claimed until verified. |

## 11. Security, privacy, responsible AI

| Item | Status | Evidence |
| --- | --- | --- |
| Least-privilege scopes, explained | 🟨 PARTIAL | Least privilege achieved. Explanation lives in README/PRIVACY, not in the app UI. |
| No storing/logging tokens, secrets, personal data, full code | ✅ LIVE | No storage, no code contents read, secrets outside repo. |
| Issue/PR text treated as untrusted, prompt injection | 🟨 PARTIAL | Rules path is deterministic and immune. The Rovo agent prompt constrains reporting to action output, but retrieved text still reaches the model through the summary; no explicit delimiting layer. |
| LLM output constrained to validated schema | 🟨 PARTIAL | No LLM in the analysis path. Rovo summarises structured findings, but its prose is not schema-validated. |
| Model cannot choose arbitrary endpoints/projects/IDs | ✅ LIVE | Two fixed actions with validated inputs. |
| No automatic close/merge/permission/deploy | ✅ LIVE | Only write is confirmed issue creation. |
| Human review for all writes | ✅ LIVE | Structural. |
| No confidential code to third-party AI | ✅ LIVE | File contents never read. |
| Document data access, retention, deletion | ✅ LIVE | PRIVACY.md published and linked in distribution settings. |

## 12. Submission package

| Asset | Status | Evidence |
| --- | --- | --- |
| Name, tagline, problem statement | 🟨 PARTIAL | In README and manifest. Devpost copy not written. |
| Track and only implemented bonus categories | 🟨 PARTIAL | Track settled. MCP bonus claim pending verification. |
| Working installation link and judge instructions | 🟨 PARTIAL | Sharing link live. Judge instructions (connect Bitbucket or use supplied-context, sample data) not yet written as a standalone guide. |
| Public demo video within limits | ⬜ NOT | Not recorded. Limit is under 5 minutes, public on YouTube. |
| README with setup, permissions, test data, limitations | ✅ LIVE | Present and honest. |
| Architecture diagram and feature list | 🟨 PARTIAL | Feature list in README. No architecture diagram. |
| Screenshots of the full journey | ⬜ NOT | None captured. |
| Repeatable demo site with sample data | ✅ LIVE | Project CG, CG-1 to CG-5, PRs #1 to #4, seed script in repo. |
| Five-minute demo narrative (12.2) | ⬜ NOT | Not scripted or recorded. The MCP segment cannot be filmed until MCP is verified. |

## 13 to 16. Schedule, risks, checklist, references

| Item | Status | Evidence |
| --- | --- | --- |
| P0 core workflow | ✅ LIVE | Complete. |
| P1 Bitbucket integration and confirmed follow-up | ✅ LIVE | Complete. |
| P1 one real Rovo capability | ✅ LIVE | Complete, with the direct-read caveat. |
| P1 MCP module and working tools | 🟨 PARTIAL | Module declared; working tools unverified. This is the largest open P1 item. |
| P2 Confluence and Teamwork Graph | ⬜ NOT | Correctly deferred. Confluence appears only as an unused evidence-source type. |
| P3 Marketplace and advanced analytics | ⬜ NOT | Correctly deferred; sharing link used instead of Marketplace. |
| BLOCKERS.md working rhythm | 🔀 CHANGED | Spike doc and sample-data doc carry blocker history instead. No BLOCKERS.md. |
| Final 20 to 25 percent reserved for regression, demo, submission | 🟨 PARTIAL | Build finished early relative to 22 Dec, but demo and submission are still entirely ahead. |
| Risk mitigations (section 14) | ✅ LIVE | Fallbacks were real: supplied-context path carried the app until OAuth was proven; claims kept honest. |
| First-day checklist (section 15) | 🟨 PARTIAL | All done except Codespaces (changed) and private repo (public instead, needed for the privacy policy and judges). |
| Verify official references before relying on them (section 16) | 🟨 PARTIAL | Forge, Rovo and OAuth behaviour verified live. MCP module contract and current bonus rules still need a documentation check. |

## Summary of what remains

Needed for a credible submission by 22 December:

1. MCP verification. Find how the declared `rovo:mcp` tools are
   discovered and invoked (Rovo Studio custom agent or site-admin
   toggle), prove one invocation, or drop the MCP bonus claim.
2. Demo video under 5 minutes and screenshots, following the
   section 12.2 narrative minus any unverified MCP segment.
3. Devpost form: tagline, problem statement, track, bonus categories
   actually implemented, install link, judge instructions.
4. Second-site install test through the sharing link (Gate D),
   including the Bitbucket consent flow for a fresh user.
5. Demonstrate R-02 and R-05 live by seeding a blocked issue and
   ageing one, so all six rules are demonstrable in the video.
6. Small correctness fixes worth doing before filming: disable the
   confirm button while creation is in flight, link the created
   issue key, display confidence on findings.

Nice to have, not submission-blocking: dashboard, project/repository
pickers, editable follow-up preview, audit log, pagination and 429
handling, Tier 2/4 correlation, Confluence, Teamwork Graph, LICENSE
and the five specified docs, architecture diagram, mobile and
keyboard testing.

## Addendum, 13 December 2026: positioning gaps closed in code

The product now matches its positioning in code: engineering
intelligence, connected context, safer decisions. Architecture is
documented in docs/architecture.md using the confirmed structure:
Atlassian ecosystem (Jira, Bitbucket, Confluence) feeding the
VANTIQ intelligence engine (context retrieval, relationship
mapping, risk analysis), then the risk engine, Rovo agent, MCP tools
and Teamwork Graph capability blocks, then the VANTIQ dashboard
on the Jira global page.

Closed in this change, unit tested, not yet deployed or live-verified:

- Organisational knowledge: Confluence CQL search during analysis for
  pages mentioning linked issue keys or relevant terms, surfaced with
  titles, links and spaces. Honest empty and unavailable states.
  Scopes: search:confluence and read:confluence-content.summary.
- Teamwork Graph: genuinely available in Forge Preview since
  15 October 2026. Curated queries read work item hierarchy, linked
  external pull requests, goals, page contributors and linked pages.
  Five read-only graph scopes requested. Empty or failed graph reads
  fall back to connected context assembled from retrieved records,
  labelled honestly. See docs/teamwork-graph.md.
- Help resolve: dashboard-confirmed comment of findings on a linked
  issue, transition to an in-progress status where the workflow
  allows, and linking the follow-up to the original issue. No agent
  or MCP write actions.
- Platform breadth: engineering intelligence summary on the dashboard
  with session-only counts and a live project summary of open, done,
  blocked and stale issues. Nothing stored.

Deployment note: the new scopes make the next deployment a major
version upgrade needing admin approval on each site, confirmed by
Forge lint. Live verification of Confluence search, Teamwork Graph
reads and the new Jira actions still needs that deployment plus admin
scope grants. Statuses above this addendum that say MCP unverified,
R-02 or R-05 undemonstrated, or no fresh-site install are stale: all
three were proven live on 13 December 2026.


## Addendum, 13 December 2026: final gaps build

Closed in code and unit tested, tests 114 of 114, live verification
checklist in docs/TEST_PLAN.md. Implemented versus live-verified is
kept separate; nothing below is claimed live until the browser
checklist runs against the deployed build.

- Rovo direct Bitbucket read investigated against Atlassian docs.
  Manifest and code already match the documented shape. Forge
  environments isolate outbound auth, so consent must exist in the
  same environment as the agent. The not-connected result now names
  the environment and explains this. See docs/rovo-bitbucket-auth.md.
  Not claimed working without a same-environment live run.
- External MCP route prepared: exact admin toggle steps, OAuth
  consent flow, client configuration, and scripts/mcp-probe.mjs
  --external with an authenticated mode. Probe layers one and two
  pass live. External invocation not run, not claimed.
- Workspace and repository selectors from live Bitbucket lists, with
  session recent selections and manual entry kept.
- Pagination beyond first page for commits and diffstat, ten pages
  each, with honest truncation warnings. Pagination links followed
  only on api.bitbucket.org.
- HTTP 429 handling: one bounded retry honouring Retry-After, then
  plain retry messaging on Jira, Bitbucket and Confluence paths.
- Editable follow-up preview: summary, description, project and type
  editable before confirmation.
- Audit log of confirmed actions in Forge storage, latest 50,
  shown on the dashboard. PRIVACY.md updated.
- requireWorkItem setting in the dashboard and both action inputs.
- LICENSE and spec docs: PRODUCT_SPEC, SECURITY, TEST_PLAN,
  DEMO_SCRIPT. ARCHITECTURE already existed.


## Addendum, 14 December 2026: production 4.1.0 deployed

Development 5.2.0 and production 4.1.0 are deployed. Tests pass
117 of 117. The judge-test site production install is major
version 4 and up to date, so it receives the 4.1.0 minor update.

Live-verified on the demo site: workspace and repository selectors
populate from Bitbucket, pull request 3 findings render with
confidence tiers, and the MCP tool path returned a live direct-read
summary. Implemented and deployed but not claimed live: direct
Bitbucket read through the Rovo app agent, which still returns the
honest supplied-context fallback, and external third-party MCP
client invocation, which has not been run.

## Addendum, 17 December 2026: rename deployed, intelligence in code

The app was renamed ContextGuard to VANTIQ on 16 December 2026.
Display names in the manifest, Rovo agent, MCP server, dashboard,
README, docs and privacy policy are VANTIQ. On 17 December 2026 the
remaining internal names were also changed: module keys are now
`vantiq-agent` and `vantiq-mcp`, the audit-log storage key is
`vantiq:audit-log:v1` (with migration from the pre-rename key). The
Bitbucket sample repository slug could not be renamed with the
available token, which lacks the admin repository scope; it remains
`contextguard-demo` until renamed by an admin. Development 5.3.0 and production 4.2.0, the renamed
build, were deployed on 16 December 2026 and verified on the judge
test site. That supersedes the 14 December deployed versions above.

Current manifest scopes: `storage:app`, `read:jira-work`,
`write:jira-work`, `search:confluence`,
`read:confluence-content.summary`, and five read-only Teamwork Graph
scopes. The two-Jira-scopes statements in the tables above predate
the Confluence, graph and storage scopes.

Proven live since the tables above: all six rules, Confluence
knowledge search, Teamwork Graph relationships returned and labelled,
change detection across two analyses, confirmed comment and follow-up
creation, workspace and repository selectors, MCP tools listed in
Studio Connected apps and invoked from a published test agent, and a
fresh-site install through the sharing link.

In the current code, unit tested, tests 123 of 123, not yet claimed
live: Merge Readiness Score, Blast Radius Map, Risk Timeline Replay
and Smart Reviewer Routing (`src/intelligence.ts`), returned to the
dashboard, Rovo agent and MCP tools. The 16 December deployed
versions predate these features, so they need a deployment and live
verification before any submission or video claim uses them.

Still not claimed: direct Bitbucket read through the Rovo app agent
(honest supplied-context fallback; see docs/rovo-bitbucket-auth.md)
and external third-party MCP client invocation (prepared, not run;
see docs/mcp-independent-test.md).
