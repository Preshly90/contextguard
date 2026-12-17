import { describe, it } from "node:test";
import assert from "node:assert/strict";

import type { LinkedIssue } from "../src/contracts";
import { analyze } from "../src/rules";
import {
  buildSnapshot,
  comparedChangeSummary,
  diffSnapshots,
  firstAnalysisSummary,
  parseSnapshot,
  snapshotStorageKey,
  type AnalysisSnapshot,
} from "../src/snapshot";
import {
  TEAMWORK_GRAPH_CONTRIBUTORS_QUERY,
  TEAMWORK_GRAPH_GOALS_QUERY,
  TEAMWORK_GRAPH_HIERARCHY_QUERY,
  TEAMWORK_GRAPH_LINKED_PAGES_QUERY,
  TEAMWORK_GRAPH_PULL_REQUESTS_QUERY,
  analyzeLivePullRequest,
  analyzeSuppliedContext,
  summariseResult,
  type AnalysisPorts,
} from "../src/backend/service";

const identity = {
  workspace: "preshly90-dev",
  repository: "contextguard-demo",
  pullRequestId: 3,
};

function snapshot(overrides: Partial<AnalysisSnapshot> = {}): AnalysisSnapshot {
  return {
    version: 1,
    ...identity,
    linkedIssues: [
      {
        key: "CG-3",
        status: "In Progress",
        statusCategory: "in-progress",
        blocked: false,
      },
    ],
    criticalFiles: ["src/session/redis-store.ts"],
    findings: [{ id: "R-01:CG-3", rule: "R-01", severity: "high" }],
    analysedAt: "2026-12-13T10:00:00.000Z",
    ...overrides,
  };
}

describe("snapshot diffing", () => {
  it("reports an issue reopened", () => {
    const before = snapshot({
      linkedIssues: [
        { key: "CG-3", status: "Done", statusCategory: "done", blocked: false },
      ],
    });
    const changes = diffSnapshots(before, snapshot());
    assert.ok(changes.some((c) => c.type === "issue-reopened"));
  });

  it("reports an issue resolved", () => {
    const after = snapshot({
      linkedIssues: [
        { key: "CG-3", status: "Done", statusCategory: "done", blocked: false },
      ],
    });
    assert.ok(
      diffSnapshots(snapshot(), after).some(
        (c) => c.type === "issue-resolved",
      ),
    );
  });

  it("reports a dependency became blocked and a blocker cleared", () => {
    const blocked = snapshot({
      linkedIssues: [
        {
          key: "CG-3",
          status: "In Progress",
          statusCategory: "in-progress",
          blocked: true,
        },
      ],
    });
    assert.ok(
      diffSnapshots(snapshot(), blocked).some(
        (c) => c.type === "dependency-blocked",
      ),
    );
    assert.ok(
      diffSnapshots(blocked, snapshot()).some(
        (c) => c.type === "blocker-cleared",
      ),
    );
  });

  it("reports critical files added and removed", () => {
    const after = snapshot({
      criticalFiles: ["src/auth/session-middleware.ts"],
    });
    const changes = diffSnapshots(snapshot(), after);
    assert.ok(changes.some((c) => c.type === "critical-file-added"));
    assert.ok(changes.some((c) => c.type === "critical-file-removed"));
  });

  it("reports the linked issue replaced", () => {
    const after = snapshot({
      linkedIssues: [
        {
          key: "CG-7",
          status: "To Do",
          statusCategory: "todo",
          blocked: false,
        },
      ],
    });
    const changes = diffSnapshots(snapshot(), after);
    const replaced = changes.find((c) => c.type === "linked-issue-replaced");
    assert.ok(replaced);
    assert.match(replaced.message, /CG-3/);
    assert.match(replaced.message, /CG-7/);
  });

  it("reports the linked issue removed and added", () => {
    const removed = diffSnapshots(
      snapshot(),
      snapshot({ linkedIssues: [] }),
    );
    assert.ok(removed.some((c) => c.type === "linked-issue-removed"));
    const added = diffSnapshots(
      snapshot({ linkedIssues: [] }),
      snapshot(),
    );
    assert.ok(added.some((c) => c.type === "linked-issue-added"));
  });

  it("reports new, cleared and severity-changed findings", () => {
    const after = snapshot({
      findings: [
        { id: "R-01:CG-3", rule: "R-01", severity: "medium" },
        { id: "R-06:src/session", rule: "R-06", severity: "medium" },
      ],
    });
    const changes = diffSnapshots(snapshot(), after);
    assert.ok(changes.some((c) => c.type === "new-finding"));
    assert.ok(changes.some((c) => c.type === "finding-severity-changed"));
    const cleared = diffSnapshots(after, snapshot({ findings: [] }));
    assert.ok(cleared.some((c) => c.type === "finding-cleared"));
  });

  it("states no changes plainly when snapshots match", () => {
    const summary = comparedChangeSummary(snapshot(), snapshot());
    assert.equal(summary.status, "compared");
    assert.equal(summary.changes.length, 0);
    assert.match(summary.message, /No changes/);
  });

  it("first analysis states there is no previous snapshot", () => {
    const summary = firstAnalysisSummary();
    assert.equal(summary.status, "first-analysis");
    assert.match(summary.message, /no previous snapshot/);
  });

  it("storage key is sanitised and snapshot round-trips validation", () => {
    // Sanitised parts get a hash suffix so identities that sanitise
    // to the same string ("a/b c" vs "a-b-c") cannot collide.
    assert.match(
      snapshotStorageKey({ workspace: "a/b c", repository: "r", pullRequestId: 1 }),
      /^snapshot:a-b-c:r:1:[0-9a-f]{8}$/,
    );
    assert.notEqual(
      snapshotStorageKey({ workspace: "a/b c", repository: "r", pullRequestId: 1 }),
      snapshotStorageKey({ workspace: "a-b-c", repository: "r", pullRequestId: 1 }),
    );
    // Ordinary slugs keep their existing keys.
    assert.equal(
      snapshotStorageKey({ workspace: "ws", repository: "repo", pullRequestId: 1 }),
      "snapshot:ws:repo:1",
    );
    assert.deepEqual(parseSnapshot(snapshot()), snapshot());
    assert.equal(parseSnapshot({ version: 2 }), undefined);
    assert.equal(parseSnapshot("nope"), undefined);
  });

  it("buildSnapshot stores no personal data", () => {
    const issue: LinkedIssue = {
      key: "CG-3",
      summary: "Migrate session storage",
      status: "In Progress",
      statusCategory: "in-progress",
      priority: "High",
      blocked: false,
      url: "https://example.atlassian.net/browse/CG-3",
      updatedAt: "2026-12-13T10:00:00.000Z",
      assignee: "Ada Lovelace",
      description: "secret-ish description",
    };
    const built = buildSnapshot({
      identity,
      issues: [issue],
      criticalFiles: [],
      findings: [],
      analysedAt: "2026-12-13T10:00:00.000Z",
    });
    const serialised = JSON.stringify(built);
    assert.ok(!serialised.includes("Ada"));
    assert.ok(!serialised.includes("description"));
    assert.ok(!serialised.includes("summary"));
  });
});

function jiraBody(statusName: string, category: string, labels: string[] = []) {
  return {
    id: "10001",
    key: "CG-3",
    fields: {
      summary: "Migrate session storage to Redis",
      status: { name: statusName, statusCategory: { key: category } },
      priority: { name: "High" },
      updated: "2026-12-13T10:00:00.000+0000",
      labels,
      issuelinks: [],
    },
  };
}

function memoryPorts(state: { body: ReturnType<typeof jiraBody> }) {
  const store = new Map<string, unknown>();
  const ports: AnalysisPorts = {
    fetchJiraIssue: async () => state.body,
    fetchPullRequest: async () => ({
      id: 3,
      title: "CG-3 Migrate session storage to Redis",
      description: "",
      source: { branch: { name: "feature/CG-3-session" } },
      author: { display_name: "Dev" },
      state: "OPEN",
      created_on: "2026-12-12T09:00:00.000Z",
      updated_on: "2026-12-13T09:00:00.000Z",
      links: { html: { href: "https://bitbucket.org/x/y/pull-requests/3" } },
    }),
    fetchPullRequestCommits: async () => ({ values: [] }),
    fetchPullRequestDiffstat: async () => ({
      values: [{ new: { path: "src/session/redis-store.ts" } }],
    }),
    createJiraIssue: async () => ({}),
    getSnapshot: async (key) => store.get(key),
    setSnapshot: async (key, value) => {
      store.set(key, value);
    },
  };
  return { ports, store };
}

describe("change detection across two analyses", () => {
  it("first analysis stores a snapshot, second reports the blocker", async () => {
    const state = { body: jiraBody("In Progress", "indeterminate") };
    const { ports, store } = memoryPorts(state);
    const first = await analyzeLivePullRequest(
      identity,
      ports,
      { now: "2026-12-13T10:00:00.000Z" },
    );
    assert.equal(first.changes.status, "first-analysis");
    assert.equal(store.size, 1);

    state.body = jiraBody("In Progress", "indeterminate", ["blocked"]);
    const second = await analyzeLivePullRequest(
      identity,
      ports,
      { now: "2026-12-13T11:00:00.000Z" },
    );
    assert.equal(second.changes.status, "compared");
    assert.ok(
      second.changes.changes.some((c) => c.type === "dependency-blocked"),
    );
    assert.ok(second.changes.changes.some((c) => c.type === "new-finding"));
    assert.match(summariseResult(second), /What changed since the last analysis/);
  });

  it("without storage the change summary is honestly unavailable", async () => {
    const state = { body: jiraBody("In Progress", "indeterminate") };
    const { ports } = memoryPorts(state);
    delete ports.getSnapshot;
    delete ports.setSnapshot;
    const result = await analyzeSuppliedContext(
      { title: "CG-3 session work", sourceBranch: "feature/CG-3" },
      ports,
      { now: "2026-12-13T10:00:00.000Z" },
    );
    assert.equal(result.changes.status, "unavailable");
  });
});

describe("Context Confidence Engine tiers", () => {
  const context = {
    id: 3,
    title: "CG-3 Migrate session storage to Redis",
    description: "",
    sourceBranch: "feature/CG-3-session",
    author: "Dev",
    state: "OPEN",
    url: "https://bitbucket.org/x/y/pull-requests/3",
    commits: [],
    changedFiles: ["src/session/redis-store.ts"],
  };
  const issue: LinkedIssue = {
    key: "CG-3",
    summary: "Migrate session storage to Redis",
    status: "Blocked",
    statusCategory: "in-progress",
    priority: "High",
    blocked: true,
    blockedSignals: ['status name is "Blocked"'],
    url: "https://example.atlassian.net/browse/CG-3",
    updatedAt: "2026-11-01T10:00:00.000Z",
  };
  const config = {
    requireWorkItem: true,
    staleDays: 14,
    criticalPaths: ["src/session"],
    now: "2026-12-13T10:00:00.000Z",
    acceptanceCriteria: "quantum flux capacitor calibration",
  };

  it("confirmed for direct Jira state, with basis signals", () => {
    const findings = analyze(context, [issue], config);
    const r01 = findings.find((f) => f.id.startsWith("R-01"));
    const r02 = findings.find((f) => f.id.startsWith("R-02"));
    assert.equal(r01?.confidenceTier, "confirmed");
    assert.ok(r01?.confidenceBasis.some((b) => b.includes("title")));
    assert.equal(r02?.confidenceTier, "confirmed");
    assert.ok(
      r02?.confidenceBasis.some((b) => b.includes("explicit blocked")),
    );
  });

  it("strong for multiple independent signals", () => {
    const findings = analyze(context, [issue], config);
    const r05 = findings.find((f) => f.id.startsWith("R-05"));
    const r06 = findings.find((f) => f.id.startsWith("R-06"));
    assert.equal(r05?.confidenceTier, "strong");
    assert.ok((r05?.confidenceBasis.length ?? 0) >= 2);
    assert.equal(r06?.confidenceTier, "strong");
    assert.ok((r06?.confidenceBasis.length ?? 0) >= 2);
  });

  it("suggestion for keyword matching and inferred absence", () => {
    const findings = analyze(context, [issue], config);
    const r04 = findings.find((f) => f.id.startsWith("R-04"));
    assert.equal(r04?.confidenceTier, "suggestion");
    const noKey = analyze(
      { ...context, title: "Update dependencies", sourceBranch: "chore/deps" },
      [],
      config,
    );
    assert.equal(noKey.find((f) => f.id.startsWith("R-03"))?.confidenceTier, "suggestion");
  });

  it("severity and confidence stay separate", () => {
    const findings = analyze(context, [issue], config);
    for (const finding of findings) {
      assert.ok(finding.confidenceTier);
      assert.ok(finding.confidenceBasis.length > 0);
    }
    const r02 = findings.find((f) => f.id.startsWith("R-02"));
    assert.equal(r02?.severity, "high");
    assert.equal(r02?.confidenceTier, "confirmed");
  });
});

describe("investigation report structure", () => {
  it("has every section, timeline in time order, plain empty states", async () => {
    const state = { body: jiraBody("In Progress", "indeterminate") };
    const { ports } = memoryPorts(state);
    const result = await analyzeLivePullRequest(identity, ports, {
      now: "2026-12-13T12:00:00.000Z",
    });
    const report = result.report;
    assert.equal(report.pullRequestSummary.id, 3);
    assert.equal(report.linkedIssues[0]?.key, "CG-3");
    const times = report.evidenceTimeline.map((e) => Date.parse(e.at));
    assert.deepEqual(times, [...times].sort((a, b) => a - b));
    assert.ok(
      report.evidenceTimeline.some((e) => e.label.includes("created")),
    );
    assert.equal(
      report.filesAndSensitivePaths.sensitivePaths[0]?.criticalPath,
      "src/session",
    );
    assert.ok(report.riskFindings.length > 0);
    assert.ok(report.recommendedNextActions.length > 0);
    assert.deepEqual(report.reviewerDecisions.decisions, []);
    assert.ok(report.reviewerDecisions.unresolved.length > 0);
    const text = summariseResult(result);
    for (const heading of [
      "Pull request summary",
      "Linked Jira issues and current states",
      "What is blocking this pull request",
      "Linked issues that remain unresolved",
      "Evidence timeline",
      "Files and sensitive paths affected",
      "Risk findings with explanations",
      "What changed since the last analysis",
      "Recommended next actions",
      "Reviewer decisions and resolution status",
    ]) {
      assert.ok(text.includes(heading), `missing section: ${heading}`);
    }
    assert.match(text, /confidence confirmed/);
    assert.match(text, /Confidence basis/);
  });

  it("reviewer brief answers from analysis data only", async () => {
    const state = {
      body: jiraBody("In Progress", "indeterminate", ["blocked"]),
    };
    const { ports } = memoryPorts(state);
    const result = await analyzeLivePullRequest(identity, ports, {
      now: "2026-12-13T12:00:00.000Z",
    });
    assert.ok(result.reviewerBrief.blockers[0]?.includes("CG-3 is blocked"));
    assert.equal(result.reviewerBrief.unresolvedIssues[0]?.key, "CG-3");
    assert.ok(result.reviewerBrief.evidence.length > 0);
    assert.ok(result.reviewerBrief.nextInvestigations.length > 0);
  });
});

describe("Teamwork Graph schema fixture", () => {
  it("queries select only fields that exist on each object type", () => {
    // Live failure 13 Dec 2026: JiraWorkItem has no title field.
    assert.ok(!TEAMWORK_GRAPH_HIERARCHY_QUERY.includes("title"));
    assert.match(TEAMWORK_GRAPH_HIERARCHY_QUERY, /key summary webUrl/);
    // AtlassianGoal exposes name, not title.
    assert.ok(!TEAMWORK_GRAPH_GOALS_QUERY.includes("title"));
    assert.match(TEAMWORK_GRAPH_GOALS_QUERY, /name key url/);
    // ExternalPullRequest and ConfluencePage do expose title.
    assert.match(TEAMWORK_GRAPH_PULL_REQUESTS_QUERY, /title/);
    assert.match(TEAMWORK_GRAPH_LINKED_PAGES_QUERY, /title webUrl/);
    assert.match(TEAMWORK_GRAPH_CONTRIBUTORS_QUERY, /AtlassianUser \{ id name \}/);
  });

  it("graph relationships read from corrected-shape responses", async () => {
    const state = { body: jiraBody("In Progress", "indeterminate") };
    const { ports } = memoryPorts(state);
    ports.requestTeamworkGraph = async (_query, _vars, operation) => {
      if (operation === "vantiq_issueHierarchy") {
        return {
          data: {
            hierarchy: {
              edges: [
                {
                  node: {
                    __typename: "JiraWorkItem",
                    id: "ari:cloud:jira:cloud:issue/10002",
                    key: "CG-1",
                    summary: "Add password reset flow",
                    webUrl: "https://example.atlassian.net/browse/CG-1",
                    status: { name: "To Do" },
                  },
                },
              ],
            },
          },
        };
      }
      return { data: {} };
    };
    const result = await analyzeLivePullRequest(identity, ports, {
      now: "2026-12-13T12:00:00.000Z",
      cloudId: "cloud",
    });
    assert.equal(result.connectedContext.source, "teamwork-graph");
    assert.ok(
      result.connectedContext.relationships.some((r) =>
        r.toLabel.includes("CG-1: Add password reset flow"),
      ),
    );
  });
});

describe("MCP tool contracts, independent of the Rovo agent", () => {
  it("both tools return the structured report and brief", async () => {
    const state = { body: jiraBody("In Progress", "indeterminate") };
    const { ports } = memoryPorts(state);
    // analyze-pull-request tool contract
    const pr = await analyzeLivePullRequest(identity, ports, {
      now: "2026-12-13T12:00:00.000Z",
    });
    assert.ok(pr.report);
    assert.ok(pr.reviewerBrief.blockers.length > 0);
    assert.ok(pr.changes);
    // analyze-supplied-context tool contract
    const supplied = await analyzeSuppliedContext(
      {
        title: "CG-3 Migrate session storage to Redis",
        sourceBranch: "feature/CG-3-session",
        changedFiles: ["src/session/redis-store.ts"],
      },
      ports,
      { now: "2026-12-13T12:00:00.000Z" },
    );
    assert.ok(supplied.findings.length > 0);
    assert.match(summariseResult(supplied), /Investigation report|investigation report/);
    for (const finding of supplied.findings) {
      assert.ok(finding.confidenceTier);
      assert.ok(finding.confidenceBasis.length > 0);
    }
  });
});
