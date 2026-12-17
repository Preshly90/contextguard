import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { extractIssueKeys } from "../src/correlation";
import { analyze, matchesCriticalPath } from "../src/rules";
import { buildSnapshot, diffSnapshots, parseSnapshot } from "../src/snapshot";
import { normalisePullRequest } from "../src/backend/service";
import type { LinkedIssue, PullRequestContext } from "../src/contracts";

const context: PullRequestContext = {
  id: 1, title: "ABC-1 change", description: "", sourceBranch: "feature/ABC-1",
  author: "Ada", state: "OPEN", url: "https://example.test/pr/1", commits: [],
  changedFiles: ["src/auth/a.ts", "src/auth/a.ts"],
};
const issue: LinkedIssue = {
  key: "ABC-1", summary: "Work", status: "Done", statusCategory: "done",
  priority: "High", blocked: true, url: "https://example.test/browse/ABC-1",
  updatedAt: "2026-12-01T00:00:00.000Z",
};
const config = {
  requireWorkItem: true, staleDays: 14, criticalPaths: ["src/auth", "src/auth"],
  now: "2026-12-17T00:00:00.000Z",
};

describe("debug regressions 2026-12-17", () => {
  it("ignores CVE/ERROR and zero issue numbers, normalises leading zeros", () => {
    const keys = extractIssueKeys({ ...context, title: "CVE-2024 ERROR-404 ABC-0 ABC-001", description: "", sourceBranch: "", commits: [] });
    assert.deepEqual(keys.map((k) => k.key), ["ABC-1"]);
  });
  it("done blocked issue does not fire R-02 and duplicates do not duplicate findings", () => {
    const findings = analyze(context, [issue, issue], config);
    assert.equal(findings.filter((f) => f.id.startsWith("R-02")).length, 0);
    assert.equal(findings.filter((f) => f.id === "R-06:src/auth").length, 1);
  });
  it("rejects pathological glob patterns quickly", () => {
    assert.equal(matchesCriticalPath("a/b/c/d/e/f.ts", "**/".repeat(10) + "nomatch"), false);
    assert.equal(matchesCriticalPath("src/auth/a.ts", "/src/auth//"), true);
  });
  it("snapshot dedupes and parse rejects invalid identity", () => {
    const snap = buildSnapshot({ identity: { workspace: "w", repository: "r", pullRequestId: 1 }, issues: [issue, issue], criticalFiles: ["a", "a"], findings: [], analysedAt: config.now });
    assert.equal(snap.linkedIssues.length, 1);
    assert.equal(parseSnapshot({ ...snap, pullRequestId: Number.NaN }), undefined);
    const changed = { ...snap, criticalFiles: ["a", "a", "b", "b"] };
    assert.equal(diffSnapshots(snap, changed).filter((c) => c.type === "critical-file-added").length, 1);
  });
  it("diffstat missing values is unavailable, renames keep old path", () => {
    const body = { id: 1, title: "x" };
    assert.equal(normalisePullRequest(body, undefined, {}).changedFiles, undefined);
    const renamed = normalisePullRequest(body, undefined, { values: [{ new: { path: "src/new.ts" }, old: { path: "src/auth/old.ts" } }] });
    assert.deepEqual(renamed.changedFiles?.sort(), ["src/auth/old.ts", "src/new.ts"]);
  });
});

import { buildIntelligence } from "../src/intelligence";
describe("VANTIQ intelligence features", () => {
  it("scores, maps blast radius, replays timeline and routes reviewers", () => {
    const intel = buildIntelligence({
      context, issues: [issue],
      findings: [{ id: "R-06:src/auth", category: "sensitive-component", severity: "medium", confidence: "high", confidenceTier: "strong", confidenceBasis: [], summary: "Sensitive", reason: "r", evidence: [], recommendation: "review", ruleVersion: "1" }],
      knowledge: [], connectedContext: { source: "connected-context", status: "ok", message: "", relationships: [] },
      report: { evidenceTimeline: [{ at: "2026-12-02T00:00:00Z", label: "Later", source: "jira" }, { at: "2026-12-01T00:00:00Z", label: "Earlier", source: "bitbucket" }], filesAndSensitivePaths: { changedFiles: ["src/auth/a.ts"], sensitivePaths: [{ criticalPath: "src/auth", files: ["src/auth/a.ts"] }], message: "" } } as never,
    });
    assert.equal(intel.mergeReadiness.score, 90);
    assert.ok(intel.blastRadius.nodes.some((n) => n.type === "sensitive-area"));
    assert.equal(intel.timelineReplay[0]?.label, "Earlier");
    assert.ok(intel.reviewerRouting.some((r) => r.role === "Security reviewer" && r.priority === "required"));
  });
});
