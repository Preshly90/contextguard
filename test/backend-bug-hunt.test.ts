import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { extractIssueKeys } from "../src/correlation";
import { analyze } from "../src/rules";
import { diffSnapshots, parseSnapshot, type AnalysisSnapshot } from "../src/snapshot";
import { buildIntelligence } from "../src/intelligence";
import {
  analyzeLivePullRequest,
  analyzeSuppliedContext,
  buildConfluenceCql,
  buildFollowUpRequest,
  buildReviewerBrief,
  collectPagedValues,
  extractDescriptionText,
  fetchProjectIntelligence,
  isBlockedIssue,
  linkFollowUpToIssues,
  normaliseAuditLog,
  normaliseConfluenceSearch,
  normaliseJiraIssue,
  normaliseRepositories,
  parseRequireWorkItem,
  type AnalysisPorts,
} from "../src/backend/service";
import type { LinkedIssue, PullRequestContext } from "../src/contracts";

const context: PullRequestContext = {
  id: 1,
  title: "ABC-1 change",
  description: "",
  sourceBranch: "feature/ABC-1",
  author: "Ada",
  state: "OPEN",
  url: "https://example.test/pr/1",
  commits: [],
  changedFiles: ["src/auth/a.ts"],
};
const issue: LinkedIssue = {
  key: "ABC-1",
  summary: "Work",
  status: "In Progress",
  statusCategory: "in-progress",
  priority: "High",
  blocked: false,
  url: "https://example.test/browse/ABC-1",
  updatedAt: "2026-12-16T00:00:00.000Z",
};
const config = {
  requireWorkItem: true,
  staleDays: 14,
  criticalPaths: ["src/auth"],
  now: "2026-12-17T00:00:00.000Z",
};

function jiraBody(key: string, extraFields: Record<string, unknown> = {}) {
  return {
    key,
    fields: {
      summary: "Work",
      status: { name: "In Progress", statusCategory: { key: "indeterminate" } },
      updated: "2026-12-16T00:00:00.000Z",
      ...extraFields,
    },
  };
}

function stubPorts(overrides: Partial<AnalysisPorts> = {}): AnalysisPorts {
  return {
    fetchJiraIssue: async (key) => jiraBody(key),
    fetchPullRequest: async () => ({
      id: 1,
      title: "ABC-1 change",
      links: { html: { href: "https://example.test/pr/1" } },
    }),
    fetchPullRequestCommits: async () => ({ values: [] }),
    fetchPullRequestDiffstat: async () => ({ values: [] }),
    createJiraIssue: async () => ({ key: "ABC-9" }),
    ...overrides,
  };
}

describe("backend bug hunt regressions", () => {
  it("digit-suffixed standards are not issue keys", () => {
    const keys = extractIssueKeys({
      ...context,
      title: "UTF8-16 SHA256-1 HTTP2-404 ABC-1",
      description: "",
      sourceBranch: "",
      commits: [],
    });
    assert.deepEqual(keys.map((k) => k.key), ["ABC-1"]);
  });

  it("critical path variants produce one R-06 finding", () => {
    const findings = analyze(context, [issue], {
      ...config,
      criticalPaths: ["src/auth", "src/auth/", "./src/auth", " src/auth "],
    });
    assert.equal(findings.filter((f) => f.id.startsWith("R-06")).length, 1);
  });

  it("R-04 matches camelCase terms against spaced criteria", () => {
    const findings = analyze(
      { ...context, description: "paymentGateway refunds", changedFiles: [] },
      [],
      {
        ...config,
        requireWorkItem: false,
        criticalPaths: [],
        acceptanceCriteria: "payment gateway must work",
      },
    );
    assert.equal(findings.filter((f) => f.id.startsWith("R-04")).length, 0);
  });

  it("Unblocked / Not Blocked / null link / done blocker are not blocked", () => {
    assert.equal(isBlockedIssue({ status: { name: "Unblocked" } }), false);
    assert.equal(isBlockedIssue({ status: { name: "Not Blocked" } }), false);
    assert.equal(isBlockedIssue({ status: { name: "Blocked" } }), true);
    assert.equal(
      isBlockedIssue({
        issuelinks: [{ type: { inward: "is blocked by" }, inwardIssue: null }],
      }),
      false,
    );
    assert.equal(
      isBlockedIssue({
        issuelinks: [
          {
            type: { inward: "is blocked by" },
            inwardIssue: {
              key: "ABC-2",
              fields: { status: { statusCategory: { key: "done" } } },
            },
          },
        ],
      }),
      false,
    );
  });

  it("missing Jira updated does not become a 1970 stale finding", () => {
    const normalised = normaliseJiraIssue({
      key: "ABC-1",
      fields: {
        summary: "Work",
        status: { name: "In Progress", statusCategory: { key: "indeterminate" } },
      },
    });
    assert.equal(normalised.updatedAt, "");
    const findings = analyze(context, [normalised], config);
    assert.equal(findings.filter((f) => f.id.startsWith("R-05")).length, 0);
  });

  it("empty Jira fields fall back instead of blank strings", () => {
    const normalised = normaliseJiraIssue({
      key: "",
      fields: { summary: "", status: { name: "" }, priority: { name: "" } },
    });
    assert.equal(normalised.key, "UNKNOWN-0");
    assert.equal(normalised.summary, "(no summary)");
    assert.equal(normalised.status, "Unknown");
    assert.equal(normalised.priority, "None");
  });

  it("deeply nested ADF truncates instead of crashing", () => {
    const root: Record<string, unknown> = { type: "doc", content: [] };
    let current = root;
    for (let i = 0; i < 20000; i += 1) {
      const next: Record<string, unknown> = { type: "paragraph", content: [] };
      (current.content as unknown[]).push(next);
      current = next;
    }
    (current.content as unknown[]).push({ type: "text", text: "hello" });
    assert.equal(typeof extractDescriptionText(root), "string");
  });

  it("done-but-blocked issue is not a brief blocker or routing target", () => {
    const doneBlocked = {
      ...issue,
      status: "Done",
      statusCategory: "done" as const,
      blocked: true,
    };
    const brief = buildReviewerBrief({
      issues: [doneBlocked],
      findings: [],
      changes: { status: "compared", message: "", changes: [] },
    });
    assert.match(brief.blockers[0] ?? "", /Nothing in this analysis/);
  });

  it("intelligence dedupes nodes and routes by path segment", () => {
    const intel = buildIntelligence({
      context: { ...context, changedFiles: ["src/feedback/a.ts", "src/feedback/a.ts"] },
      issues: [issue, issue],
      findings: [],
      knowledge: [
        { id: "1", title: "P", type: "page", url: "u", matchedTerms: [] },
        { id: "1", title: "P", type: "page", url: "u", matchedTerms: [] },
      ],
      connectedContext: {
        source: "connected-context",
        status: "ok",
        message: "",
        relationships: [],
      },
      report: {
        evidenceTimeline: [
          { at: "not-a-date", label: "bad", source: "jira" },
          { at: "2026-12-01T00:00:00Z", label: "ok", source: "jira" },
        ],
        filesAndSensitivePaths: {
          changedFiles: ["src/feedback/a.ts"],
          sensitivePaths: [
            { criticalPath: "src/feedback", files: ["src/feedback/a.ts"] },
            { criticalPath: "src/author", files: [] },
          ],
          message: "",
        },
      } as never,
    });
    const ids = intel.blastRadius.nodes.map((n) => n.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.equal(intel.blastRadius.affectedFiles, 1);
    assert.equal(intel.timelineReplay.length, 1);
    assert.ok(!intel.reviewerRouting.some((r) => r.role === "Database reviewer"));
    assert.ok(!intel.reviewerRouting.some((r) => r.role === "Security reviewer"));
  });

  it("several linked-issue swaps are not invented replacements", () => {
    const snap = (keys: string[]): AnalysisSnapshot => ({
      version: 1,
      workspace: "w",
      repository: "r",
      pullRequestId: 1,
      linkedIssues: keys.map((key) => ({
        key,
        status: "To Do",
        statusCategory: "todo" as const,
        blocked: false,
      })),
      criticalFiles: [],
      findings: [],
      analysedAt: "2026-12-01T00:00:00.000Z",
    });
    const changes = diffSnapshots(snap(["A-1", "B-2"]), snap(["C-3", "D-4"]));
    assert.equal(changes.filter((c) => c.type === "linked-issue-replaced").length, 0);
    assert.equal(changes.filter((c) => c.type === "linked-issue-added").length, 2);
    assert.equal(changes.filter((c) => c.type === "linked-issue-removed").length, 2);
  });

  it("parseSnapshot rejects fractional PR ids and dedupes entries", () => {
    const base: AnalysisSnapshot = {
      version: 1,
      workspace: "w",
      repository: "r",
      pullRequestId: 1,
      linkedIssues: [
        { key: "A-1", status: "To Do", statusCategory: "todo", blocked: false },
        { key: "A-1", status: "Done", statusCategory: "done", blocked: false },
      ],
      criticalFiles: ["a.ts", "a.ts"],
      findings: [],
      analysedAt: "2026-12-01T00:00:00.000Z",
    };
    assert.equal(parseSnapshot({ ...base, pullRequestId: 1.5 }), undefined);
    const parsed = parseSnapshot(base);
    assert.equal(parsed?.linkedIssues.length, 1);
    assert.deepEqual(parsed?.criticalFiles, ["a.ts"]);
  });

  it("a snapshot stored for another PR is never diffed against", async () => {
    const stored: AnalysisSnapshot = {
      version: 1,
      workspace: "other",
      repository: "other",
      pullRequestId: 99,
      linkedIssues: [
        { key: "ZZZ-9", status: "Done", statusCategory: "done", blocked: false },
      ],
      criticalFiles: ["src/auth/old.ts"],
      findings: [],
      analysedAt: "2026-12-01T00:00:00.000Z",
    };
    const result = await analyzeLivePullRequest(
      { workspace: "w", repository: "r", pullRequestId: 1 },
      stubPorts({ getSnapshot: async () => stored, setSnapshot: async () => {} }),
    );
    assert.equal(result.changes.status, "first-analysis");
    assert.equal(result.changes.changes.length, 0);
  });

  it("blank acceptance criteria still derives criteria from the issue", async () => {
    const ports = stubPorts({
      fetchJiraIssue: async (key) =>
        jiraBody(key, {
          description: "Acceptance criteria: zebra quokka xylophone",
        }),
    });
    const result = await analyzeSuppliedContext(
      { title: "ABC-1 hello" },
      ports,
      { acceptanceCriteria: "   " },
    );
    assert.ok(result.findings.some((f) => f.id.startsWith("R-04")));
  });

  it("issue-key fetching is capped with a warning", async () => {
    let calls = 0;
    const ports = stubPorts({
      fetchJiraIssue: async (key) => {
        calls += 1;
        return jiraBody(key);
      },
    });
    const title = Array.from({ length: 50 }, (_, i) => `ABC-${i + 1}`).join(" ");
    const result = await analyzeSuppliedContext({ title }, ports);
    assert.equal(calls, 20);
    assert.ok(result.warnings.some((w) => w.includes("only the first 20")));
  });

  it("collectPagedValues clamps a zero page cap", async () => {
    const outcome = await collectPagedValues(
      async () => ({ values: [1], next: "https://api.bitbucket.org/next" }),
      0,
    );
    assert.equal(outcome.pages, 1);
    assert.equal(outcome.truncated, true);
  });

  it("empty CQL terms produce valid CQL; numeric page ids survive", () => {
    assert.equal(
      buildConfluenceCql([]),
      "type in (page, blogpost) ORDER BY lastModified DESC",
    );
    const pages = normaliseConfluenceSearch(
      { results: [{ id: 123, title: "Guide", excerpt: "Fish &amp; chips" }] },
      "https://example.atlassian.net",
      [],
    );
    assert.equal(pages[0]?.id, "123");
    assert.equal(pages[0]?.excerpt, "Fish & chips");
    assert.match(pages[0]?.url ?? "", /pageId=123/);
  });

  it("parseRequireWorkItem accepts FALSE with spaces", () => {
    assert.equal(parseRequireWorkItem(" FALSE "), false);
    assert.equal(parseRequireWorkItem("nonsense"), true);
  });

  it("follow-up summary truncation does not split a surrogate pair", () => {
    const request = buildFollowUpRequest({
      projectKey: " ABC ",
      pullRequestTitle: "x",
      findings: [],
      userConfirmed: true,
      summaryOverride: `${"a".repeat(249)}\u{1F600}b`,
    });
    assert.equal(request.projectKey, "ABC");
    assert.equal(request.summary.length, 249);
    assert.ok(!/[\uD800-\uDBFF]$/.test(request.summary));
  });

  it("project intelligence rejects keys that would be silently rewritten", async () => {
    const ports = stubPorts({ searchJiraIssues: async () => ({ issues: [] }) });
    await assert.rejects(
      fetchProjectIntelligence("ABC DEF", ports),
      /valid project key/,
    );
    const summary = await fetchProjectIntelligence("ABC", ports, {
      now: "not-a-date",
    });
    assert.equal(summary.sampledIssues, 0);
  });

  it("link failure reports partial progress", async () => {
    const ports = stubPorts({
      linkJiraIssues: async (_inward, outward) => {
        if (outward === "ABC-2") throw new Error("no such issue");
        return {};
      },
    });
    await assert.rejects(
      linkFollowUpToIssues(
        { followUpKey: "ABC-9", issueKeys: [" ABC-1 ", "ABC-1", "ABC-2"], userConfirmed: true },
        ports,
      ),
      /Linked ABC-9 to ABC-1, then linking ABC-2 failed/,
    );
  });

  it("audit log drops unknown actions and bad timestamps", () => {
    assert.deepEqual(
      normaliseAuditLog([
        { id: "1", at: "not-a-date", action: "create-follow-up", outcome: "x" },
        { id: "2", at: "2026-12-01T00:00:00Z", action: "delete-everything", outcome: "x" },
        { id: "3", at: "2026-12-01T00:00:00Z", action: "create-follow-up", outcome: "x" },
      ]).map((entry) => entry.id),
      ["3"],
    );
  });

  it("repositories are deduped by slug", () => {
    assert.deepEqual(
      normaliseRepositories({
        values: [
          { slug: "a", name: "A" },
          { slug: "a", name: "A again" },
          { slug: "b", name: "" },
        ],
      }),
      [
        { slug: "a", name: "A" },
        { slug: "b", name: "b" },
      ],
    );
  });
});
