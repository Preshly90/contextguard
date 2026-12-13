import { describe, it } from "node:test";
import assert from "node:assert/strict";

import type {
  AnalysisConfig,
  LinkedIssue,
  PullRequestContext,
  RiskFinding,
} from "../src/contracts";
import { extractIssueKeys } from "../src/correlation";
import {
  analyze,
  blockedLinkedIssueRule,
  linkedUnresolvedIssueRule,
  matchesCriticalPath,
  missingWorkItemRule,
  requirementMismatchSuggestionRule,
  sensitiveComponentRule,
  staleContextRule,
  type RuleInput,
} from "../src/rules";

function makeContext(
  overrides: Partial<PullRequestContext> = {},
): PullRequestContext {
  return {
    id: 42,
    title: "ABC-123 Add password reset",
    description: "Implements the reset flow for ABC-123.",
    sourceBranch: "feature/ABC-123-password-reset",
    author: "Ada Lovelace",
    state: "OPEN",
    url: "https://bitbucket.org/acme/widgets/pull-requests/42",
    commits: [
      {
        message: "ABC-123 add reset endpoint",
        url: "https://bitbucket.org/acme/widgets/commits/bbb222",
      },
    ],
    changedFiles: ["src/auth/reset.ts", "src/pages/settings.tsx"],
    ...overrides,
  };
}

function makeIssue(overrides: Partial<LinkedIssue> = {}): LinkedIssue {
  return {
    key: "ABC-123",
    summary: "Password reset for locked accounts",
    status: "In Progress",
    statusCategory: "in-progress",
    priority: "Medium",
    blocked: false,
    url: "https://acme.atlassian.net/browse/ABC-123",
    updatedAt: "2026-12-11T09:00:00.000Z",
    ...overrides,
  };
}

function makeConfig(
  overrides: Partial<AnalysisConfig> = {},
): AnalysisConfig {
  return {
    requireWorkItem: true,
    staleDays: 14,
    criticalPaths: ["src/auth"],
    now: "2026-12-12T12:00:00.000Z",
    ...overrides,
  };
}

function makeInput(
  context: PullRequestContext,
  issues: LinkedIssue[],
  config: AnalysisConfig,
): RuleInput {
  return { context, issues, config, correlation: extractIssueKeys(context) };
}

function byId(findings: RiskFinding[], id: string): RiskFinding | undefined {
  return findings.find((finding) => finding.id === id);
}

describe("R-01 linked unresolved issue", () => {
  it("fires at medium severity for an in-progress issue", () => {
    const findings = linkedUnresolvedIssueRule(
      makeInput(makeContext(), [makeIssue()], makeConfig()),
    );
    assert.equal(findings.length, 1);
    const finding = findings[0];
    assert.equal(finding?.id, "R-01:ABC-123");
    assert.equal(finding?.severity, "medium");
    assert.equal(finding?.confidence, "high");
    assert.equal(finding?.ruleVersion, "1.0.0");
    assert.ok(
      finding?.evidence.some(
        (ref) => ref.url === "https://acme.atlassian.net/browse/ABC-123",
      ),
    );
  });

  it("escalates to high severity for Highest and High priority", () => {
    for (const priority of ["Highest", "High", "high"]) {
      const findings = linkedUnresolvedIssueRule(
        makeInput(makeContext(), [makeIssue({ priority })], makeConfig()),
      );
      assert.equal(findings[0]?.severity, "high", `priority ${priority}`);
    }
  });

  it("does not escalate for lower priorities", () => {
    for (const priority of ["Medium", "Low", "Lowest"]) {
      const findings = linkedUnresolvedIssueRule(
        makeInput(makeContext(), [makeIssue({ priority })], makeConfig()),
      );
      assert.equal(findings[0]?.severity, "medium", `priority ${priority}`);
    }
  });

  it("does not fire for a done issue", () => {
    const findings = linkedUnresolvedIssueRule(
      makeInput(
        makeContext(),
        [makeIssue({ status: "Done", statusCategory: "done" })],
        makeConfig(),
      ),
    );
    assert.deepEqual(findings, []);
  });
});

describe("R-02 blocked linked issue", () => {
  it("fires at high severity for a blocked issue", () => {
    const findings = blockedLinkedIssueRule(
      makeInput(makeContext(), [makeIssue({ blocked: true })], makeConfig()),
    );
    assert.equal(findings.length, 1);
    assert.equal(findings[0]?.id, "R-02:ABC-123");
    assert.equal(findings[0]?.severity, "high");
  });

  it("does not fire for an unblocked issue", () => {
    const findings = blockedLinkedIssueRule(
      makeInput(makeContext(), [makeIssue()], makeConfig()),
    );
    assert.deepEqual(findings, []);
  });
});

describe("R-03 missing work item", () => {
  const keylessContext = makeContext({
    title: "Tidy up the settings page",
    description: "Small cleanups.",
    sourceBranch: "chore/settings-tidy",
    commits: [
      {
        message: "Tidy settings layout",
        url: "https://bitbucket.org/acme/widgets/commits/aaa111",
      },
    ],
  });

  it("fires at info severity with low confidence when no key is present", () => {
    const findings = missingWorkItemRule(
      makeInput(keylessContext, [], makeConfig()),
    );
    assert.equal(findings.length, 1);
    assert.equal(findings[0]?.id, "R-03:pr-42");
    assert.equal(findings[0]?.severity, "info");
    assert.equal(findings[0]?.confidence, "low");
  });

  it("does not fire when a key is present", () => {
    const findings = missingWorkItemRule(
      makeInput(makeContext(), [makeIssue()], makeConfig()),
    );
    assert.deepEqual(findings, []);
  });

  it("does not fire when the project does not require a work item", () => {
    const findings = missingWorkItemRule(
      makeInput(keylessContext, [], makeConfig({ requireWorkItem: false })),
    );
    assert.deepEqual(findings, []);
  });
});

describe("R-04 requirement mismatch suggestion", () => {
  it("suggests review when no criteria terms appear anywhere", () => {
    const findings = requirementMismatchSuggestionRule(
      makeInput(
        makeContext(),
        [makeIssue()],
        makeConfig({
          acceptanceCriteria:
            "The billing invoice PDF is emailed to the finance team " +
            "with a download link.",
        }),
      ),
    );
    assert.equal(findings.length, 1);
    assert.equal(findings[0]?.id, "R-04:pr-42");
    assert.equal(findings[0]?.severity, "info");
    assert.equal(findings[0]?.confidence, "low");
    assert.ok(findings[0]?.summary.includes("Review suggestion"));
  });

  it("does not fire when a criteria term appears in the pull request", () => {
    const findings = requirementMismatchSuggestionRule(
      makeInput(
        makeContext(),
        [makeIssue()],
        makeConfig({
          acceptanceCriteria:
            "The password reset link expires after one hour.",
        }),
      ),
    );
    assert.deepEqual(findings, []);
  });

  it("does not fire when no acceptance criteria are provided", () => {
    const findings = requirementMismatchSuggestionRule(
      makeInput(makeContext(), [makeIssue()], makeConfig()),
    );
    assert.deepEqual(findings, []);
  });
});

describe("R-05 stale context", () => {
  it("fires when the issue was not updated within staleDays", () => {
    const findings = staleContextRule(
      makeInput(
        makeContext(),
        [makeIssue({ updatedAt: "2026-11-01T09:00:00.000Z" })],
        makeConfig(),
      ),
    );
    assert.equal(findings.length, 1);
    assert.equal(findings[0]?.id, "R-05:ABC-123");
    assert.equal(findings[0]?.severity, "info");
    assert.ok(findings[0]?.summary.includes("41 days"));
  });

  it("does not fire for a recently updated issue", () => {
    const findings = staleContextRule(
      makeInput(makeContext(), [makeIssue()], makeConfig()),
    );
    assert.deepEqual(findings, []);
  });

  it("does not fire exactly at the staleDays boundary", () => {
    // now is 2026-12-12T12:00Z; 14 days earlier is 2026-11-28T12:00Z.
    const findings = staleContextRule(
      makeInput(
        makeContext(),
        [makeIssue({ updatedAt: "2026-11-28T12:00:00.000Z" })],
        makeConfig(),
      ),
    );
    assert.deepEqual(findings, []);
  });

  it("does not fire for a done issue, however old", () => {
    const findings = staleContextRule(
      makeInput(
        makeContext(),
        [
          makeIssue({
            status: "Done",
            statusCategory: "done",
            updatedAt: "2026-01-01T09:00:00.000Z",
          }),
        ],
        makeConfig(),
      ),
    );
    assert.deepEqual(findings, []);
  });
});

describe("R-06 sensitive component", () => {
  it("fires at medium severity for a prefix match", () => {
    const findings = sensitiveComponentRule(
      makeInput(makeContext(), [makeIssue()], makeConfig()),
    );
    assert.equal(findings.length, 1);
    assert.equal(findings[0]?.id, "R-06:src/auth");
    assert.equal(findings[0]?.severity, "medium");
    assert.ok(findings[0]?.reason.includes("src/auth/reset.ts"));
  });

  it("does not fire when no changed file is under a critical path", () => {
    const findings = sensitiveComponentRule(
      makeInput(
        makeContext({ changedFiles: ["src/pages/settings.tsx"] }),
        [makeIssue()],
        makeConfig(),
      ),
    );
    assert.deepEqual(findings, []);
  });

  it("does not fire when changed files were not fetched", () => {
    const context = makeContext();
    delete context.changedFiles;
    const findings = sensitiveComponentRule(
      makeInput(context, [makeIssue()], makeConfig()),
    );
    assert.deepEqual(findings, []);
  });

  it("matches globs, with * inside a segment and ** across segments", () => {
    assert.ok(matchesCriticalPath("db/migrations/001_init.sql", "db/migrations/**"));
    assert.ok(matchesCriticalPath("db/migrations/nested/002.sql", "db/**/002.sql"));
    assert.ok(matchesCriticalPath("src/auth/reset.ts", "src/*/reset.ts"));
    assert.ok(!matchesCriticalPath("src/auth/deep/reset.ts", "src/*/reset.ts"));
  });

  it("respects path segment boundaries for prefixes", () => {
    assert.ok(matchesCriticalPath("src/auth/reset.ts", "src/auth"));
    assert.ok(matchesCriticalPath("src/auth", "src/auth"));
    assert.ok(!matchesCriticalPath("src/authentication/reset.ts", "src/auth"));
  });
});

describe("analyze", () => {
  it("sorts findings by severity, high first", () => {
    const findings = analyze(
      makeContext(),
      [
        makeIssue({
          blocked: true,
          updatedAt: "2026-11-01T09:00:00.000Z",
        }),
      ],
      makeConfig(),
    );
    // R-02 high, then R-01 and R-06 medium, then R-05 info.
    assert.deepEqual(
      findings.map((finding) => finding.id),
      ["R-02:ABC-123", "R-01:ABC-123", "R-06:src/auth", "R-05:ABC-123"],
    );
    assert.deepEqual(
      findings.map((finding) => finding.severity),
      ["high", "medium", "medium", "info"],
    );
  });

  it("returns no findings for a clean, done, linked change", () => {
    const findings = analyze(
      makeContext({ changedFiles: ["src/pages/settings.tsx"] }),
      [makeIssue({ status: "Done", statusCategory: "done" })],
      makeConfig(),
    );
    assert.deepEqual(findings, []);
  });

  it("gives every finding a rule version and evidence with URLs", () => {
    const findings = analyze(
      makeContext(),
      [makeIssue({ blocked: true })],
      makeConfig(),
    );
    assert.ok(findings.length > 0);
    for (const finding of findings) {
      assert.equal(finding.ruleVersion, "1.0.0");
      assert.ok(finding.evidence.length > 0, finding.id);
      for (const ref of finding.evidence) {
        assert.ok(ref.url.startsWith("https://"), finding.id);
      }
    }
    assert.ok(byId(findings, "R-02:ABC-123"));
  });

  it("never claims a vulnerability", () => {
    const findings = analyze(
      makeContext(),
      [
        makeIssue({
          blocked: true,
          priority: "Highest",
          updatedAt: "2026-11-01T09:00:00.000Z",
        }),
      ],
      makeConfig({
        acceptanceCriteria: "The billing invoice PDF is emailed to finance.",
      }),
    );
    assert.ok(findings.length > 0);
    for (const finding of findings) {
      const text =
        `${finding.summary} ${finding.reason} ${finding.recommendation}`.toLowerCase();
      assert.ok(!text.includes("vulnerab"), finding.id);
    }
  });
});
