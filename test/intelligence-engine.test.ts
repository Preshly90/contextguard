import { describe, it } from "node:test";
import assert from "node:assert/strict";

import type { LinkedIssue, RiskFinding } from "../src/contracts";
import {
  addFindingsComment,
  analyzeSuppliedContext,
  buildConfluenceCql,
  buildConnectedRelationships,
  buildFindingsComment,
  chooseInProgressTransition,
  confluencePageAri,
  fetchProjectIntelligence,
  jiraWorkItemAri,
  knowledgeSearchTerms,
  linkFollowUpToIssues,
  normaliseConfluenceSearch,
  normaliseTransitions,
  summariseProjectIssues,
  summariseSessionAnalyses,
  transitionIssueToInProgress,
  type AnalysisPorts,
} from "../src/backend/service";

const issue: LinkedIssue = {
  id: "10001",
  key: "CG-3",
  summary: "Migrate session storage to Redis",
  status: "In Progress",
  statusCategory: "in-progress",
  priority: "High",
  updatedAt: "2026-12-13T10:00:00.000Z",
  blocked: false,
  url: "https://example.atlassian.net/browse/CG-3",
  assignee: "Ada Lovelace",
  reporter: "Grace Hopper",
  linkedIssues: [{ key: "CG-1", relation: "relates to" }],
};

const finding: RiskFinding = {
  id: "R-01:CG-3",
  category: "unresolved-work",
  ruleVersion: "1.0.0",
  severity: "medium",
  confidence: "high",
    confidenceTier: "confirmed",
    confidenceBasis: ["direct Jira relationship"],
  summary: "CG-3 is not done.",
  reason: "Linked issue is still in progress.",
  recommendation: "Confirm the issue is ready to merge.",
  evidence: [],
};

function jiraBody(overrides: Record<string, unknown> = {}) {
  return {
    id: "10001",
    key: "CG-3",
    fields: {
      summary: "Migrate session storage to Redis",
      status: {
        name: "In Progress",
        statusCategory: { key: "indeterminate" },
      },
      priority: { name: "High" },
      updated: "2026-12-13T10:00:00.000+0000",
      labels: [],
      issuelinks: [],
      assignee: { displayName: "Ada Lovelace" },
      reporter: { displayName: "Grace Hopper" },
      ...overrides,
    },
  };
}


function basePorts(overrides: Partial<AnalysisPorts> = {}): AnalysisPorts {
  return {
    fetchPullRequest: async () => ({}),
    fetchPullRequestCommits: async () => ({}),
    fetchPullRequestDiffstat: async () => ({}),
    fetchJiraIssue: async () => jiraBody(),
    createJiraIssue: async () => ({}),
    ...overrides,
  };
}

describe("organisational knowledge retrieval", () => {
  it("puts issue keys first in search terms", () => {
    const terms = knowledgeSearchTerms(
      [issue],
      "CG-3 migrate session storage",
    );
    assert.equal(terms[0], "CG-3");
    assert.ok(terms.some((term) => term.includes("session")));
  });

  it("escapes CQL terms", () => {
    const cql = buildConfluenceCql(['CG-3', 'a "quoted" term']);
    assert.match(cql, /type in \(page, blogpost\)/);
    assert.match(cql, /text ~ "CG-3"/);
    assert.match(cql, /\\"quoted\\"/);
  });

  it("normalises Confluence search results with space and link", () => {
    const pages = normaliseConfluenceSearch(
      {
        results: [
          {
            excerpt: "Session <b>storage</b> decision for CG-3",
            content: {
              id: "123",
              type: "page",
              title: "Session storage decision",
              space: { name: "Engineering", key: "ENG" },
              version: { when: "2026-12-01T09:00:00.000Z" },
              _links: { webui: "/spaces/ENG/pages/123" },
            },
          },
        ],
      },
      "https://example.atlassian.net",
      ["CG-3", "session storage"],
    );
    assert.equal(pages.length, 1);
    assert.equal(pages[0]?.spaceName, "Engineering");
    assert.equal(
      pages[0]?.url,
      "https://example.atlassian.net/wiki/spaces/ENG/pages/123",
    );
    assert.deepEqual(pages[0]?.matchedTerms, ["CG-3", "session storage"]);
    assert.ok(!pages[0]?.excerpt?.includes("<b>"));
  });

  it("reports unavailable knowledge honestly when search fails", async () => {
    const ports = basePorts({
      searchConfluence: async () => {
        throw new Error("boom");
      },
    });
    const result = await analyzeSuppliedContext(
      { title: "CG-3 migrate session storage" },
      ports,
      { now: "2026-12-13T12:00:00.000Z" },
    );
    assert.equal(result.knowledgeStatus, "unavailable");
    assert.equal(result.knowledge.length, 0);
    assert.match(result.knowledgeMessage, /could not be searched/);
  });

  it("reports empty knowledge when nothing matches", async () => {
    const ports = basePorts({
      searchConfluence: async () => ({ results: [] }),
    });
    const result = await analyzeSuppliedContext(
      { title: "CG-3 migrate session storage" },
      ports,
      { now: "2026-12-13T12:00:00.000Z" },
    );
    assert.equal(result.knowledgeStatus, "empty");
  });
});

describe("relationship mapping and Teamwork Graph", () => {
  it("builds ARIs for graph queries", () => {
    assert.equal(
      jiraWorkItemAri("cloud-1", "10001"),
      "ari:cloud:jira:cloud-1:issue/10001",
    );
    assert.equal(
      confluencePageAri("cloud-1", "123"),
      "ari:cloud:confluence:cloud-1:page/123",
    );
  });

  it("assembles connected context from retrieved records", () => {
    const relationships = buildConnectedRelationships(
      {
        id: 3,
        title: "CG-3 migrate session storage",
        description: "",
        sourceBranch: "feature/CG-3",
        author: "Ada",
        state: "OPEN",
        url: "https://bitbucket.org/x/y/pull-requests/3",
        commits: [],
      },
      [issue],
      [],
    );
    const relations = relationships.map((entry) => entry.relation);
    assert.ok(relations.includes("references"));
    assert.ok(relations.includes("assigned to"));
    assert.ok(relations.includes("reported by"));
    assert.ok(relations.includes("relates to"));
    assert.ok(
      relationships.every((entry) => entry.source !== "teamwork-graph"),
    );
  });

  it("labels graph-backed context only when graph data returns", async () => {
    const ports = basePorts({
      searchConfluence: async () => ({ results: [] }),
      requestTeamworkGraph: async (_query, variables, operationName) => {
        assert.match(operationName, /^[a-z]+_[a-zA-Z]+$/);
        assert.match(String(variables.id), /^ari:cloud:jira:/);
        return {
          data: {
            hierarchy: {
              edges: [
                {
                  node: {
                    __typename: "JiraWorkItem",
                    id: "ari:cloud:jira:c:issue/10002",
                    title: "CG-1 Add password reset flow",
                  },
                },
              ],
            },
            pullRequests: { edges: [] },
            goals: { edges: [] },
          },
        };
      },
    });
    const result = await analyzeSuppliedContext(
      { title: "CG-3 migrate session storage" },
      ports,
      { now: "2026-12-13T12:00:00.000Z", cloudId: "cloud-1" },
    );
    assert.equal(result.connectedContext.source, "teamwork-graph");
    assert.equal(result.connectedContext.status, "ok");
    assert.ok(
      result.connectedContext.relationships.some(
        (entry) => entry.source === "teamwork-graph",
      ),
    );
  });

  it("falls back honestly when the graph returns nothing", async () => {
    const ports = basePorts({
      requestTeamworkGraph: async () => ({
        data: {
          hierarchy: { edges: [] },
          pullRequests: { edges: [] },
          goals: { edges: [] },
        },
      }),
    });
    const result = await analyzeSuppliedContext(
      { title: "CG-3 migrate session storage" },
      ports,
      { now: "2026-12-13T12:00:00.000Z", cloudId: "cloud-1" },
    );
    assert.equal(result.connectedContext.source, "connected-context");
    assert.match(result.connectedContext.message, /returned no/);
    assert.ok(result.connectedContext.relationships.length > 0);
  });

  it("falls back honestly on GraphQL errors with HTTP 200 shape", async () => {
    const ports = basePorts({
      requestTeamworkGraph: async () => ({
        errors: [{ message: "scope not granted" }],
      }),
    });
    const result = await analyzeSuppliedContext(
      { title: "CG-3 migrate session storage" },
      ports,
      { now: "2026-12-13T12:00:00.000Z", cloudId: "cloud-1" },
    );
    assert.equal(result.connectedContext.status, "unavailable");
    assert.match(result.connectedContext.message, /scope not granted/);
  });
});

describe("help resolve actions", () => {
  it("builds a findings comment with recommendations", () => {
    const text = buildFindingsComment({
      pullRequestTitle: "CG-3 migrate session storage",
      pullRequestUrl: "https://bitbucket.org/x/y/pull-requests/3",
      findings: [finding],
    });
    assert.match(text, /human confirmation/);
    assert.match(text, /CG-3 is not done/);
    assert.match(text, /pull-requests\/3/);
  });

  it("refuses writes without explicit confirmation", async () => {
    const ports = basePorts({
      addJiraComment: async () => ({}),
    });
    await assert.rejects(
      addFindingsComment(
        {
          issueKey: "CG-3",
          pullRequestTitle: "x",
          findings: [finding],
          userConfirmed: false as never,
        },
        ports,
      ),
      /explicit human confirmation/,
    );
  });

  it("chooses an in-progress transition and never Done", () => {
    const transitions = normaliseTransitions({
      transitions: [
        {
          id: "31",
          name: "Done",
          to: { name: "Done", statusCategory: { key: "done" } },
        },
        {
          id: "21",
          name: "Start Progress",
          to: {
            name: "In Progress",
            statusCategory: { key: "indeterminate" },
          },
        },
      ],
    });
    assert.equal(chooseInProgressTransition(transitions)?.id, "21");
    assert.equal(
      chooseInProgressTransition(transitions.slice(0, 1)),
      undefined,
    );
  });

  it("transitions only after confirmation and reports the move", async () => {
    let transitioned = "";
    const ports = basePorts({
      fetchJiraTransitions: async () => ({
        transitions: [
          {
            id: "21",
            name: "Start Progress",
            to: {
              name: "In Progress",
              statusCategory: { key: "indeterminate" },
            },
          },
        ],
      }),
      transitionJiraIssue: async (_key, id) => {
        transitioned = id;
        return {};
      },
    });
    const result = await transitionIssueToInProgress(
      { issueKey: "CG-3", userConfirmed: true },
      ports,
    );
    assert.equal(transitioned, "21");
    assert.equal(result.transition.toStatus, "In Progress");
  });

  it("links a follow-up to originals and skips itself", async () => {
    const links: string[] = [];
    const ports = basePorts({
      linkJiraIssues: async (inward, outward, type) => {
        links.push(`${inward}-${type}-${outward}`);
        return {};
      },
    });
    const result = await linkFollowUpToIssues(
      {
        followUpKey: "CG-5",
        issueKeys: ["CG-3", "CG-5", "CG-3"],
        userConfirmed: true,
      },
      ports,
    );
    assert.deepEqual(result.linkedIssueKeys, ["CG-3"]);
    assert.deepEqual(links, ["CG-5-Relates-CG-3"]);
  });
});

describe("dashboard intelligence summary", () => {
  it("counts session findings by severity and rule", () => {
    const summary = summariseSessionAnalyses([
      { findings: [finding] },
      { findings: [finding, { ...finding, id: "R-06:x", severity: "high" }] },
    ]);
    assert.equal(summary.analyses, 2);
    assert.equal(summary.findings, 3);
    assert.equal(summary.bySeverity.medium, 2);
    assert.equal(summary.byRule["R-01"], 2);
    assert.equal(summary.byRule["R-06"], 1);
  });

  it("summarises blocked and stale project issues from live search", async () => {
    const ports = basePorts({
      searchJiraIssues: async (jql) => {
        assert.match(jql, /project = "CG"/);
        return {
          issues: [
            jiraBody({ labels: ["blocked"] }),
            {
              id: "10002",
              key: "CG-4",
              fields: {
                summary: "Old task",
                status: {
                  name: "To Do",
                  statusCategory: { key: "new" },
                },
                priority: { name: "Low" },
                updated: "2026-11-01T10:00:00.000+0000",
                labels: [],
                issuelinks: [],
              },
            },
          ],
        };
      },
    });
    const summary = await fetchProjectIntelligence("CG", ports, {
      now: "2026-12-13T12:00:00.000Z",
      staleDays: 14,
      siteUrl: "https://example.atlassian.net",
    });
    assert.equal(summary.sampledIssues, 2);
    assert.equal(summary.blocked, 1);
    assert.equal(summary.stale, 1);
    assert.equal(summary.attention.length, 2);
    assert.match(summary.message, /Nothing is stored/);
  });

  it("summariseProjectIssues handles an empty project", () => {
    const summary = summariseProjectIssues("CG", { issues: [] });
    assert.equal(summary.sampledIssues, 0);
    assert.deepEqual(summary.byStatus, []);
  });
});
