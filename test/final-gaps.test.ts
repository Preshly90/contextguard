import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  AUDIT_LOG_LIMIT,
  UpstreamError,
  analyzeLivePullRequest,
  analyzeSuppliedContext,
  buildFollowUpRequest,
  collectPagedValues,
  isRateLimited,
  listAuditLog,
  listBitbucketRepositories,
  listBitbucketWorkspaces,
  normaliseAuditLog,
  parseRequireWorkItem,
  rateLimitMessage,
  recordAuditEntry,
  withRateLimitRetry,
  type AnalysisPorts,
  type AuditEntry,
  type RawJson,
} from "../src/backend/service";
import type { RiskFinding } from "../src/contracts";

const NOW = "2026-12-13T12:00:00.000Z";

function finding(): RiskFinding {
  return {
    id: "R-01:ABC-123",
    category: "unresolved-work",
    severity: "medium",
    confidence: "high",
    confidenceTier: "confirmed",
    confidenceBasis: ["direct Jira relationship"],
    summary: "Linked issue ABC-123 is not done.",
    reason: "Status is In Progress.",
    evidence: [],
    recommendation: "Confirm completion before merge.",
    ruleVersion: "1.0.0",
  } as RiskFinding;
}

function stubPorts(overrides: Partial<AnalysisPorts> = {}): AnalysisPorts {
  return {
    fetchJiraIssue: async () => ({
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
    }),
    fetchPullRequest: async () => ({
      id: 7,
      title: "ABC-123 password reset",
      description: "Implements the reset flow.",
      state: "OPEN",
      source: { branch: { name: "feature/ABC-123-reset" } },
      author: { display_name: "Preshly90" },
      links: { html: { href: "https://example.invalid/pr/7" } },
    }),
    fetchPullRequestCommits: async () => ({ values: [] }),
    fetchPullRequestDiffstat: async () => ({ values: [] }),
    createJiraIssue: async () => ({ key: "ABC-200" }),
    ...overrides,
  };
}

describe("pagination", () => {
  it("follows next links and merges values", async () => {
    const pages: RawJson[] = [
      {
        values: [{ message: "one" }],
        next: "https://api.bitbucket.org/2.0/x?page=2",
        size: 2,
      },
      { values: [{ message: "two" }], size: 2 },
    ];
    let call = 0;
    const outcome = await collectPagedValues(async () => pages[call++]!);
    assert.equal(outcome.pages, 2);
    assert.equal(outcome.truncated, false);
    assert.equal(
      (outcome.body.values as unknown[]).length,
      2,
    );
  });

  it("reports truncation at the page cap", async () => {
    const outcome = await collectPagedValues(
      async () => ({
        values: [{ message: "x" }],
        next: "https://api.bitbucket.org/2.0/x?page=next",
        size: 999,
      }),
      3,
    );
    assert.equal(outcome.pages, 3);
    assert.equal(outcome.truncated, true);
  });

  it("warns honestly when a live analysis truncates", async () => {
    const ports = stubPorts({
      fetchPullRequestDiffstat: async () => ({
        values: [{ new: { path: "src/auth/a.ts" } }],
        next: "https://api.bitbucket.org/2.0/x?page=next",
        size: 5000,
      }),
    });
    const result = await analyzeLivePullRequest(
      { workspace: "ws", repository: "repo", pullRequestId: 7 },
      ports,
      { now: NOW },
    );
    assert.ok(
      result.warnings.some((warning) =>
        warning.includes("more files than"),
      ),
    );
  });
});

describe("429 handling", () => {
  it("retries once after a 429 and succeeds", async () => {
    let calls = 0;
    const value = await withRateLimitRetry(
      async () => {
        calls += 1;
        if (calls === 1) {
          throw new UpstreamError("Bitbucket", 429, "slow down", 1);
        }
        return "ok";
      },
      0,
    );
    assert.equal(value, "ok");
    assert.equal(calls, 2);
  });

  it("does not retry other errors", async () => {
    let calls = 0;
    await assert.rejects(
      withRateLimitRetry(
        async () => {
          calls += 1;
          throw new UpstreamError("Jira", 500, "boom");
        },
        0,
      ),
    );
    assert.equal(calls, 1);
  });

  it("message names the wait and refuses invention", () => {
    const message = rateLimitMessage(
      "Bitbucket",
      new UpstreamError("Bitbucket", 429, "slow down", 30),
    );
    assert.ok(message.includes("429"));
    assert.ok(message.includes("30 second"));
    assert.ok(isRateLimited(new UpstreamError("X", 429, "")));
    assert.ok(!isRateLimited(new Error("nope")));
  });

  it("live analysis surfaces a friendly rate-limit error", async () => {
    const ports = stubPorts({
      fetchPullRequest: async () => {
        throw new UpstreamError("Bitbucket", 429, "slow down", 5);
      },
    });
    await assert.rejects(
      analyzeLivePullRequest(
        { workspace: "ws", repository: "repo", pullRequestId: 7 },
        ports,
        { now: NOW },
      ),
      /rate limit reached/,
    );
  });
});

describe("requireWorkItem setting", () => {
  it("parses booleans and strings, defaulting to required", () => {
    assert.equal(parseRequireWorkItem(undefined), true);
    assert.equal(parseRequireWorkItem(true), true);
    assert.equal(parseRequireWorkItem(false), false);
    assert.equal(parseRequireWorkItem("false"), false);
    assert.equal(parseRequireWorkItem("nonsense"), true);
  });

  it("turns R-03 off when not required", async () => {
    const ports = stubPorts();
    const required = await analyzeSuppliedContext(
      { title: "Update dependencies", sourceBranch: "chore/deps" },
      ports,
      { now: NOW },
    );
    assert.ok(required.findings.some((f) => f.id.startsWith("R-03")));
    const optional = await analyzeSuppliedContext(
      { title: "Update dependencies", sourceBranch: "chore/deps" },
      ports,
      { now: NOW, requireWorkItem: false },
    );
    assert.ok(!optional.findings.some((f) => f.id.startsWith("R-03")));
  });
});

describe("editable follow-up preview", () => {
  it("uses human-edited summary, description and type", () => {
    const request = buildFollowUpRequest({
      projectKey: "CG",
      issueType: "Bug",
      pullRequestTitle: "ABC-123 reset",
      findings: [finding()],
      userConfirmed: true,
      summaryOverride: "Edited summary",
      descriptionOverride: "Edited description",
    });
    assert.equal(request.summary, "Edited summary");
    assert.equal(request.description, "Edited description");
    assert.equal(request.issueType, "Bug");
  });

  it("blank overrides keep the generated defaults", () => {
    const request = buildFollowUpRequest({
      projectKey: "CG",
      pullRequestTitle: "ABC-123 reset",
      findings: [finding()],
      userConfirmed: true,
      summaryOverride: "  ",
      descriptionOverride: "",
    });
    assert.ok(request.summary.startsWith("ContextGuard follow-up:"));
    assert.ok(request.description.includes("human confirmed"));
    assert.equal(request.issueType, "Task");
  });
});

describe("audit log", () => {
  it("records newest first and bounds the log", async () => {
    let stored: AuditEntry[] = [];
    const ports = stubPorts({
      getAuditLog: async () => stored,
      setAuditLog: async (entries) => {
        stored = entries;
      },
    });
    for (let index = 0; index < AUDIT_LOG_LIMIT + 5; index += 1) {
      const ok = await recordAuditEntry(ports, {
        action: "comment-findings",
        actorAccountId: "account-1",
        issueKeys: ["ABC-123"],
        findingIds: ["R-01:ABC-123"],
        outcome: `Comment ${index} added.`,
        at: `2026-12-13T12:00:${String(index % 60).padStart(2, "0")}.000Z`,
      });
      assert.equal(ok, true);
    }
    const entries = await listAuditLog(ports);
    assert.equal(entries.length, AUDIT_LOG_LIMIT);
    assert.ok(entries[0]!.outcome.includes(String(AUDIT_LOG_LIMIT + 4)));
  });

  it("drops malformed stored entries and never throws", async () => {
    assert.deepEqual(normaliseAuditLog("nope"), []);
    assert.deepEqual(normaliseAuditLog([{ id: 1 }, null]), []);
    const ports = stubPorts({
      getAuditLog: async () => {
        throw new Error("storage down");
      },
      setAuditLog: async () => {
        throw new Error("storage down");
      },
    });
    assert.deepEqual(await listAuditLog(ports), []);
    assert.equal(
      await recordAuditEntry(ports, {
        action: "create-follow-up",
        issueKeys: [],
        findingIds: [],
        outcome: "Created.",
      }),
      false,
    );
  });
});

describe("workspace and repository selectors", () => {
  it("normalises workspace and repository lists", async () => {
    const ports = stubPorts({
      fetchBitbucketWorkspaces: async () => ({
        values: [
          { slug: "preshly90-dev", name: "Preshly90 Dev" },
          { name: "No slug" },
        ],
      }),
      fetchBitbucketRepositories: async () => ({
        values: [{ slug: "contextguard-demo", name: "ContextGuard Demo" }],
      }),
    });
    assert.deepEqual(await listBitbucketWorkspaces(ports), [
      { slug: "preshly90-dev", name: "Preshly90 Dev" },
    ]);
    assert.deepEqual(
      await listBitbucketRepositories("preshly90-dev", ports),
      [{ slug: "contextguard-demo", name: "ContextGuard Demo" }],
    );
  });

  it("normalises the live /user/workspaces nested shape", async () => {
    const ports = stubPorts({
      fetchBitbucketWorkspaces: async () => ({
        values: [
          {
            workspace: { slug: "preshly90-dev", name: "Preshly90 Dev" },
            administrator: true,
          },
          { workspace: { name: "No slug" }, administrator: false },
        ],
      }),
    });
    assert.deepEqual(await listBitbucketWorkspaces(ports), [
      { slug: "preshly90-dev", name: "Preshly90 Dev" },
    ]);
  });

  it("derives de-duplicated workspaces from accessible repositories", async () => {
    const ports = stubPorts({
      fetchBitbucketWorkspaces: async () => ({
        values: [
          {
            slug: "contextguard-demo",
            name: "contextguard-demo",
            workspace: { slug: "preshly90-dev", name: "Preshly90 Dev" },
          },
          {
            slug: "other-repo",
            name: "other-repo",
            workspace: { slug: "preshly90-dev", name: "Preshly90 Dev" },
          },
        ],
      }),
    });
    assert.deepEqual(await listBitbucketWorkspaces(ports), [
      { slug: "preshly90-dev", name: "Preshly90 Dev" },
    ]);
  });

  it("wires selectors to live lists with visible honest states", () => {
    const frontend = readFileSync(
      new URL(
        "../src/frontend/main-ui-kit/shared.jsx",
        import.meta.url,
      ),
      "utf8",
    );
    const backend = readFileSync(
      new URL("../src/backend/index.ts", import.meta.url),
      "utf8",
    );
    assert.match(frontend, /invoke\('listBitbucketWorkspaces', \{\}\)/);
    assert.match(
      frontend,
      /invoke\('listBitbucketRepositories', \{ workspace: slug \}\)/,
    );
    assert.match(frontend, /Loading workspaces from Bitbucket/);
    assert.match(frontend, /Workspace list could not be loaded/);
    assert.match(frontend, /Retry workspace list/);
    assert.match(frontend, /Repository list could not be loaded/);
    assert.match(backend, /\/2\.0\/user\/workspaces\?pagelen=50/);
    assert.match(backend, /\/2\.0\/repositories\?role=member&pagelen=50/);
    assert.doesNotMatch(backend, /"\/2\.0\/workspaces\?pagelen=50"/);
  });
});
