import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_CRITICAL_PATHS,
  DEFAULT_STALE_DAYS,
  UpstreamError,
  acceptanceCriteriaFromDescription,
  analyzeLivePullRequest,
  analyzeSuppliedContext,
  buildFollowUpRequest,
  browseIssueUrl,
  extractDescriptionText,
  isBlockedIssue,
  normaliseJiraIssue,
  normalisePullRequest,
  parseCriticalPaths,
  parseStaleDays,
  summariseResult,
  type AnalysisPorts,
  type RawJson,
} from "../src/backend/service";

const NOW = "2026-12-13T12:00:00.000Z";

function jiraIssueBody(overrides: RawJson = {}): RawJson {
  return {
    key: "ABC-123",
    fields: {
      summary: "Password reset",
      status: {
        name: "In Progress",
        statusCategory: { key: "indeterminate" },
      },
      priority: { name: "High" },
      updated: "2026-12-12T12:00:00.000Z",
      labels: [],
      issuelinks: [],
    },
    ...overrides,
  };
}

function pullRequestBody(): RawJson {
  return {
    id: 7,
    title: "ABC-123 password reset",
    description: "Implements the reset flow.",
    state: "OPEN",
    source: { branch: { name: "feature/ABC-123-reset" } },
    author: { display_name: "Preshly90" },
    links: {
      html: {
        href: "https://bitbucket.org/preshly90-dev/contextguard-demo/pull-requests/7",
      },
    },
  };
}

function stubPorts(overrides: Partial<AnalysisPorts> = {}): AnalysisPorts {
  return {
    fetchJiraIssue: async () => jiraIssueBody(),
    fetchPullRequest: async () => pullRequestBody(),
    fetchPullRequestCommits: async () => ({
      values: [{ message: "ABC-123 add reset token", links: { html: { href: "https://example.invalid/c/1" } } }],
    }),
    fetchPullRequestDiffstat: async () => ({
      values: [{ new: { path: "src/auth/reset.ts" } }, { old: { path: "src/old.ts" } }],
    }),
    createJiraIssue: async () => ({ key: "ABC-200" }),
    ...overrides,
  };
}

describe("normaliseJiraIssue", () => {
  it("maps status category, priority and evidence URL", () => {
    const issue = normaliseJiraIssue(jiraIssueBody(), "https://demo.atlassian.net/");
    assert.equal(issue.key, "ABC-123");
    assert.equal(issue.statusCategory, "in-progress");
    assert.equal(issue.priority, "High");
    assert.equal(issue.url, "https://demo.atlassian.net/browse/ABC-123");
    assert.equal(issue.blocked, false);
  });

  it("keeps a relative URL when the site origin is unknown", () => {
    assert.equal(normaliseJiraIssue(jiraIssueBody()).url, "/browse/ABC-123");
  });
});

describe("browseIssueUrl", () => {
  it("builds an absolute browse URL from the site origin", () => {
    assert.equal(
      browseIssueUrl("CG-5", "https://demo.atlassian.net"),
      "https://demo.atlassian.net/browse/CG-5",
    );
    assert.equal(
      browseIssueUrl("CG-5", "https://demo.atlassian.net/"),
      "https://demo.atlassian.net/browse/CG-5",
    );
  });

  it("falls back to a relative path without a site origin", () => {
    assert.equal(browseIssueUrl("CG-5"), "/browse/CG-5");
  });
});

describe("isBlockedIssue", () => {
  it("detects blocked status, label and inward link", () => {
    assert.equal(isBlockedIssue({ status: { name: "Blocked" } }), true);
    assert.equal(isBlockedIssue({ labels: ["blocked"] }), true);
    assert.equal(
      isBlockedIssue({
        issuelinks: [
          { type: { inward: "is blocked by" }, inwardIssue: { key: "ABC-9" } },
        ],
      }),
      true,
    );
    assert.equal(
      isBlockedIssue({
        issuelinks: [
          { type: { inward: "is blocked by" }, outwardIssue: { key: "ABC-9" } },
        ],
      }),
      false,
    );
  });
});

describe("normalisePullRequest", () => {
  it("maps branch, author, commits and changed files", () => {
    const context = normalisePullRequest(
      pullRequestBody(),
      { values: [{ message: "msg", links: { html: { href: "u" } } }] },
      { values: [{ new: { path: "a.ts" } }, { old: { path: "b.ts" } }] },
    );
    assert.equal(context.sourceBranch, "feature/ABC-123-reset");
    assert.equal(context.author, "Preshly90");
    assert.deepEqual(context.changedFiles, ["a.ts", "b.ts"]);
    assert.equal(context.commits[0]?.message, "msg");
  });

  it("leaves changedFiles undefined when diffstat was not fetched", () => {
    const context = normalisePullRequest(pullRequestBody());
    assert.equal(context.changedFiles, undefined);
  });
});

describe("analyzeLivePullRequest", () => {
  it("correlates keys and runs the core rules end to end", async () => {
    const result = await analyzeLivePullRequest(
      { workspace: "preshly90-dev", repository: "contextguard-demo", pullRequestId: 7 },
      stubPorts(),
      { now: NOW, criticalPaths: ["src/auth"] },
    );
    assert.deepEqual(
      result.correlatedIssueKeys.map((entry) => entry.key),
      ["ABC-123"],
    );
    const ids = result.findings.map((finding) => finding.id);
    assert.ok(ids.includes("R-01:ABC-123"), `expected R-01 in ${ids}`);
    assert.ok(ids.includes("R-06:src/auth"), `expected R-06 in ${ids}`);
    assert.equal(result.warnings.length, 0);
    assert.match(summariseResult(result), /Pull request #7/);
  });

  it("fires R-06 from default critical paths when none are supplied", async () => {
    // Regression: the UI/agent paths never supply criticalPaths, and the
    // old empty default meant R-06 could never fire live (PR #3 sample).
    const result = await analyzeLivePullRequest(
      { workspace: "preshly90-dev", repository: "contextguard-demo", pullRequestId: 3 },
      stubPorts({
        fetchPullRequestDiffstat: async () => ({
          values: [
            { new: { path: "src/session/redis-store.ts" } },
            { new: { path: "src/auth/session-middleware.ts" } },
          ],
        }),
      }),
      { now: NOW },
    );
    const ids = result.findings.map((finding) => finding.id);
    assert.ok(ids.includes("R-06:src/session"), `expected R-06 src/session in ${ids}`);
    assert.ok(ids.includes("R-06:src/auth"), `expected R-06 src/auth in ${ids}`);
    assert.ok(DEFAULT_CRITICAL_PATHS.includes("src/auth"));
  });

  it("lets an explicit critical-path list replace the defaults", async () => {
    const result = await analyzeLivePullRequest(
      { workspace: "w", repository: "r", pullRequestId: 7 },
      stubPorts(),
      { now: NOW, criticalPaths: ["src/billing"] },
    );
    assert.ok(!result.findings.some((finding) => finding.id.startsWith("R-06")));
  });

  it("derives R-04 criteria from the linked issue description", async () => {
    const issueBody: RawJson = {
      key: "ABC-123",
      fields: {
        summary: "Fix invoice rounding error",
        status: { name: "To Do", statusCategory: { key: "new" } },
        priority: { name: "Medium" },
        updated: "2026-12-12T12:00:00.000Z",
        labels: [],
        issuelinks: [],
        description: {
          type: "doc",
          version: 1,
          content: [
            {
              type: "paragraph",
              content: [
                {
                  type: "text",
                  text:
                    "Invoice totals are off by a cent. Acceptance criteria: " +
                    "totals match the sum of line items to the cent; " +
                    "a regression test is added.",
                },
              ],
            },
          ],
        },
      },
    };
    const result = await analyzeLivePullRequest(
      { workspace: "w", repository: "r", pullRequestId: 4 },
      stubPorts({
        fetchJiraIssue: async () => issueBody,
        fetchPullRequest: async () => ({
          ...pullRequestBody(),
          id: 4,
          title: "ABC-123 Add CSV export for reports",
          description: "Adds a downloadable export.",
          source: { branch: { name: "feature/ABC-123-csv-export" } },
        }),
        fetchPullRequestCommits: async () => ({
          values: [{ message: "ABC-123 add export", links: { html: { href: "u" } } }],
        }),
        fetchPullRequestDiffstat: async () => ({
          values: [{ new: { path: "src/reports/csv-export.ts" } }],
        }),
      }),
      { now: NOW },
    );
    const ids = result.findings.map((finding) => finding.id);
    assert.ok(ids.includes("R-04:pr-4"), `expected R-04 in ${ids}`);
    assert.ok(!ids.some((id) => id.startsWith("R-06")), `unexpected R-06 in ${ids}`);
  });

  it("turns an unreadable linked issue into a warning, not a crash", async () => {
    const result = await analyzeLivePullRequest(
      { workspace: "w", repository: "r", pullRequestId: 7 },
      stubPorts({
        fetchJiraIssue: async () => {
          throw new UpstreamError("Jira", 404, "not found");
        },
      }),
      { now: NOW },
    );
    assert.equal(result.issues.length, 0);
    assert.match(result.warnings.join("\n"), /ABC-123.*HTTP 404/);
  });

  it("degrades commits/diffstat failures to warnings", async () => {
    const result = await analyzeLivePullRequest(
      { workspace: "w", repository: "r", pullRequestId: 7 },
      stubPorts({
        fetchPullRequestCommits: async () => {
          throw new UpstreamError("Bitbucket", 500, "boom");
        },
        fetchPullRequestDiffstat: async () => {
          throw new UpstreamError("Bitbucket", 500, "boom");
        },
      }),
      { now: NOW, criticalPaths: ["src/auth"] },
    );
    assert.equal(result.warnings.length, 2);
    assert.ok(!result.findings.some((finding) => finding.id.startsWith("R-06")));
  });
});

describe("analyzeSuppliedContext", () => {
  it("checks supplied context against Jira with no Bitbucket port use", async () => {
    let bitbucketCalls = 0;
    const ports = stubPorts({
      fetchPullRequest: async () => {
        bitbucketCalls += 1;
        return pullRequestBody();
      },
    });
    const result = await analyzeSuppliedContext(
      { title: "ABC-123 reset", sourceBranch: "feature/ABC-123-reset" },
      ports,
      { now: NOW },
    );
    assert.equal(bitbucketCalls, 0);
    assert.equal(result.pullRequest.id, 0);
    assert.ok(result.findings.some((finding) => finding.id === "R-01:ABC-123"));
  });
});

describe("buildFollowUpRequest", () => {
  it("requires the literal confirmation and lists finding ids", () => {
    const request = buildFollowUpRequest({
      projectKey: "ABC",
      pullRequestTitle: "ABC-123 reset",
      pullRequestUrl: "https://example.invalid/pr/7",
      findings: [
        {
          id: "R-01:ABC-123",
          category: "unresolved-work",
          severity: "high",
          confidence: "high",
        confidenceTier: "confirmed",
        confidenceBasis: ["direct Jira relationship"],
          summary: "Linked issue ABC-123 is not done.",
          reason: "Rule R-01 matched.",
          evidence: [],
          recommendation: "Confirm completion before merge.",
          ruleVersion: "1.0.0",
        },
      ],
      userConfirmed: true,
    });
    assert.equal(request.userConfirmed, true);
    assert.deepEqual(request.sourceFindingIds, ["R-01:ABC-123"]);
    assert.match(request.description, /human confirmed/);
  });
});

describe("description text and acceptance criteria", () => {
  it("extracts plain text from ADF, strings and nothing else", () => {
    assert.equal(
      extractDescriptionText({
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "First." }] },
          { type: "paragraph", content: [{ type: "text", text: "Second." }] },
        ],
      }),
      "First. \n Second.",
    );
    assert.equal(extractDescriptionText("plain"), "plain");
    assert.equal(extractDescriptionText(undefined), undefined);
    assert.equal(extractDescriptionText({ type: "doc", content: [] }), undefined);
  });

  it("uses only the marked acceptance-criteria section when present", () => {
    assert.equal(
      acceptanceCriteriaFromDescription(
        "Invoice prose. Acceptance criteria: totals match line items.",
      ),
      "totals match line items.",
    );
    assert.equal(
      acceptanceCriteriaFromDescription("Whole description."),
      "Whole description.",
    );
    assert.equal(acceptanceCriteriaFromDescription(undefined), undefined);
  });
});

describe("parseStaleDays", () => {
  it("accepts integers within 0 to 365, including numeric strings", () => {
    assert.equal(parseStaleDays(0), 0);
    assert.equal(parseStaleDays(14), 14);
    assert.equal(parseStaleDays(365), 365);
    assert.equal(parseStaleDays("7"), 7);
    assert.equal(parseStaleDays(" 0 "), 0);
  });

  it("falls back to the default for missing or invalid values", () => {
    for (const invalid of [
      undefined,
      null,
      "",
      "soon",
      -1,
      366,
      1.5,
      Number.NaN,
      true,
      {},
      [],
    ]) {
      assert.equal(
        parseStaleDays(invalid),
        DEFAULT_STALE_DAYS,
        `expected fallback for ${String(invalid)}`,
      );
    }
    assert.equal(DEFAULT_STALE_DAYS, 14);
  });
});

describe("staleDays setting (R-05)", () => {
  // Stub issue was updated 2026-12-12, one day before NOW: fresh at the
  // 14-day default, stale at a small configured threshold.
  it("fires R-05 with a small staleDays against a recent issue", async () => {
    const result = await analyzeSuppliedContext(
      { title: "ABC-123 reset", sourceBranch: "feature/ABC-123-reset" },
      stubPorts(),
      { now: NOW, staleDays: 0 },
    );
    assert.ok(
      result.findings.some((finding) => finding.id === "R-05:ABC-123"),
      `expected R-05 in ${result.findings.map((f) => f.id)}`,
    );
  });

  it("does not fire R-05 at the default threshold", async () => {
    const result = await analyzeSuppliedContext(
      { title: "ABC-123 reset", sourceBranch: "feature/ABC-123-reset" },
      stubPorts(),
      { now: NOW },
    );
    assert.ok(!result.findings.some((finding) => finding.id.startsWith("R-05")));
  });

  it("does not fire R-05 when an invalid staleDays falls back to default", async () => {
    const result = await analyzeSuppliedContext(
      { title: "ABC-123 reset", sourceBranch: "feature/ABC-123-reset" },
      stubPorts(),
      { now: NOW, staleDays: -5 },
    );
    assert.ok(!result.findings.some((finding) => finding.id.startsWith("R-05")));
  });
});

describe("parseCriticalPaths", () => {
  it("parses comma/newline strings and arrays", () => {
    assert.deepEqual(parseCriticalPaths("src/auth, db/migrations/**\n infra"), [
      "src/auth",
      "db/migrations/**",
      "infra",
    ]);
    assert.deepEqual(parseCriticalPaths([" a ", ""]), ["a"]);
    assert.deepEqual(parseCriticalPaths(undefined), []);
  });
});
