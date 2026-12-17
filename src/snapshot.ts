/**
 * Change detection: minimal analysis snapshots and diffing.
 *
 * Each analysis stores one small snapshot per pull request in Forge
 * storage (wired in src/backend/index.ts through @forge/kvs). The next
 * analysis of the same pull request diffs against it and reports what
 * changed: an issue reopened, a dependency became blocked, a critical
 * file was added, the linked issue was replaced or removed, and the
 * reverse of each.
 *
 * A snapshot holds no personal data, no file contents and no tokens:
 * only the pull request identity, linked issue keys with status and
 * blocked state, the critical file paths that matched, finding rule
 * ids and severities, and the analysis timestamp. The snapshot is
 * overwritten on every analysis, so only the latest one per pull
 * request is kept.
 *
 * This module is pure: no network, no storage calls, no clock reads.
 */

import type {
  IssueStatusCategory,
  LinkedIssue,
  RiskFinding,
  Severity,
} from "./contracts";

export interface SnapshotIssue {
  key: string;
  status: string;
  statusCategory: IssueStatusCategory;
  blocked: boolean;
}

export interface SnapshotFinding {
  /** Stable finding id, e.g. "R-01:CG-3". */
  id: string;
  /** Rule id, e.g. "R-01". */
  rule: string;
  severity: Severity;
}

export interface AnalysisSnapshot {
  version: 1;
  /** Bitbucket workspace, or "supplied-context" for pasted context. */
  workspace: string;
  /** Bitbucket repository slug, or "supplied-context". */
  repository: string;
  /** Pull request number, or 0 for supplied context. */
  pullRequestId: number;
  linkedIssues: SnapshotIssue[];
  /** Changed file paths that matched a critical path. Paths only. */
  criticalFiles: string[];
  findings: SnapshotFinding[];
  /** ISO 8601 timestamp of the analysis that produced this snapshot. */
  analysedAt: string;
}

export type SnapshotChangeType =
  | "issue-reopened"
  | "issue-resolved"
  | "dependency-blocked"
  | "blocker-cleared"
  | "critical-file-added"
  | "critical-file-removed"
  | "linked-issue-added"
  | "linked-issue-removed"
  | "linked-issue-replaced"
  | "new-finding"
  | "finding-cleared"
  | "finding-severity-changed";

export interface SnapshotChange {
  type: SnapshotChangeType;
  /** Issue key, file path or finding id the change is about. */
  subject: string;
  /** Plain-language statement of what changed. */
  message: string;
}

export interface ChangeSummary {
  status: "first-analysis" | "compared" | "unavailable";
  /** When the previous snapshot was taken, when one exists. */
  previousAnalysedAt?: string;
  /** One-line statement for the dashboard, agent and MCP results. */
  message: string;
  changes: SnapshotChange[];
}

/** Identity of the change being analysed, for snapshot keying. */
export interface SnapshotIdentity {
  workspace: string;
  repository: string;
  pullRequestId: number;
  /**
   * Extra discriminator for supplied context, where there is no pull
   * request number. A hash of the supplied title and branch, never the
   * text itself.
   */
  discriminator?: string;
}

function sanitiseKeyPart(part: string): string {
  return part.replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 80) || "unknown";
}

/**
 * Forge storage key for one pull request snapshot.
 *
 * Keys must match /^[a-zA-Z0-9:._\s-#]+$/ and stay under 500
 * characters, so workspace and repository are sanitised first.
 */
export function snapshotStorageKey(identity: SnapshotIdentity): string {
  const parts = [
    identity.workspace,
    identity.repository,
    ...(identity.discriminator ? [identity.discriminator] : []),
  ];
  const base =
    `snapshot:${sanitiseKeyPart(identity.workspace)}:` +
    `${sanitiseKeyPart(identity.repository)}:${identity.pullRequestId}`;
  const key = identity.discriminator
    ? `${base}:${sanitiseKeyPart(identity.discriminator)}`
    : base;
  // Sanitising/truncating can make distinct identities collide
  // ("a/b" vs "a-b", or names differing past 80 chars), which would
  // diff one pull request against another's snapshot. When any part
  // was altered, append a hash of the raw identity to keep keys
  // distinct. Ordinary Bitbucket slugs are unaltered, so their keys
  // (and stored snapshots) are unchanged.
  const altered = parts.some((part) => sanitiseKeyPart(part) !== part);
  return altered
    ? `${key}:${hashDiscriminator(parts.join("\n") + `\n${identity.pullRequestId}`)}`
    : key;
}

/** Small stable hash (FNV-1a) for supplied-context identity. */
export function hashDiscriminator(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/** Build the minimal snapshot stored after one analysis. */
export function buildSnapshot(input: {
  identity: SnapshotIdentity;
  issues: LinkedIssue[];
  criticalFiles: string[];
  findings: RiskFinding[];
  analysedAt: string;
}): AnalysisSnapshot {
  return {
    version: 1,
    workspace: input.identity.workspace,
    repository: input.identity.repository,
    pullRequestId: input.identity.pullRequestId,
    linkedIssues: [...new Map(input.issues.map((issue) => [issue.key, issue])).values()].map((issue) => ({
      key: issue.key,
      status: issue.status,
      statusCategory: issue.statusCategory,
      blocked: issue.blocked,
    })),
    criticalFiles: [...new Set(input.criticalFiles)].sort(),
    findings: [...new Map(input.findings.map((finding) => [finding.id, finding])).values()].map((finding) => ({
      id: finding.id,
      rule: finding.id.split(":")[0] ?? finding.id,
      severity: finding.severity,
    })),
    analysedAt: input.analysedAt,
  };
}

/**
 * Validate a value read back from storage. Anything that does not look
 * like a version 1 snapshot is treated as no snapshot, never guessed.
 */
export function parseSnapshot(value: unknown): AnalysisSnapshot | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const record = value as Record<string, unknown>;
  if (record.version !== 1) return undefined;
  if (
    typeof record.workspace !== "string" ||
    typeof record.repository !== "string" ||
    typeof record.pullRequestId !== "number" ||
    !Number.isInteger(record.pullRequestId) ||
    record.pullRequestId < 0 ||
    record.workspace === "" ||
    record.repository === "" ||
    typeof record.analysedAt !== "string" ||
    Number.isNaN(Date.parse(record.analysedAt)) ||
    !Array.isArray(record.linkedIssues) ||
    !Array.isArray(record.criticalFiles) ||
    !Array.isArray(record.findings) ||
    record.linkedIssues.length > 5000 ||
    record.criticalFiles.length > 5000 ||
    record.findings.length > 5000
  ) {
    return undefined;
  }
  const linkedIssues: SnapshotIssue[] = [];
  for (const entry of record.linkedIssues) {
    if (typeof entry !== "object" || entry === null) return undefined;
    const issue = entry as Record<string, unknown>;
    if (
      typeof issue.key !== "string" ||
      issue.key === "" ||
      typeof issue.status !== "string" ||
      issue.status === "" ||
      (issue.statusCategory !== "todo" &&
        issue.statusCategory !== "in-progress" &&
        issue.statusCategory !== "done") ||
      typeof issue.blocked !== "boolean"
    ) {
      return undefined;
    }
    linkedIssues.push({
      key: issue.key,
      status: issue.status,
      statusCategory: issue.statusCategory,
      blocked: issue.blocked,
    });
  }
  const criticalFiles: string[] = [];
  for (const entry of record.criticalFiles) {
    if (typeof entry !== "string") return undefined;
    criticalFiles.push(entry);
  }
  const findings: SnapshotFinding[] = [];
  for (const entry of record.findings) {
    if (typeof entry !== "object" || entry === null) return undefined;
    const finding = entry as Record<string, unknown>;
    if (
      typeof finding.id !== "string" ||
      finding.id === "" ||
      typeof finding.rule !== "string" ||
      finding.rule === "" ||
      (finding.severity !== "high" &&
        finding.severity !== "medium" &&
        finding.severity !== "low" &&
        finding.severity !== "info")
    ) {
      return undefined;
    }
    findings.push({
      id: finding.id,
      rule: finding.rule,
      severity: finding.severity,
    });
  }
  return {
    version: 1,
    workspace: record.workspace,
    repository: record.repository,
    pullRequestId: record.pullRequestId,
    // Dedupe like buildSnapshot does, so a hand-edited or corrupted
    // stored value cannot produce duplicate change events.
    linkedIssues: [
      ...new Map(linkedIssues.map((issue) => [issue.key, issue])).values(),
    ],
    criticalFiles: [...new Set(criticalFiles)],
    findings: [
      ...new Map(findings.map((finding) => [finding.id, finding])).values(),
    ],
    analysedAt: record.analysedAt,
  };
}

const CHANGE_ORDER: Record<SnapshotChangeType, number> = {
  "issue-reopened": 0,
  "dependency-blocked": 1,
  "linked-issue-replaced": 2,
  "linked-issue-removed": 3,
  "critical-file-added": 4,
  "new-finding": 5,
  "finding-severity-changed": 6,
  "linked-issue-added": 7,
  "issue-resolved": 8,
  "blocker-cleared": 9,
  "critical-file-removed": 10,
  "finding-cleared": 11,
};

/**
 * Diff the previous snapshot against the current one.
 *
 * Every statement is grounded in the two snapshots: reopened means the
 * issue was done and no longer is, blocked means the blocked flag
 * turned on, and so on. Nothing is inferred beyond the stored state.
 */
export function diffSnapshots(
  previous: AnalysisSnapshot,
  current: AnalysisSnapshot,
): SnapshotChange[] {
  const changes: SnapshotChange[] = [];
  const previousIssues = new Map(
    previous.linkedIssues.map((issue) => [issue.key, issue]),
  );
  const currentIssues = new Map(
    current.linkedIssues.map((issue) => [issue.key, issue]),
  );
  const addedKeys = [...currentIssues.keys()].filter(
    (key) => !previousIssues.has(key),
  );
  const removedKeys = [...previousIssues.keys()].filter(
    (key) => !currentIssues.has(key),
  );

  // A linked issue replaced: exactly one key left and one arrived in
  // the same interval. With several each way there is no evidence
  // which replaced which, so those stay loose added/removed events
  // rather than invented pairings.
  if (addedKeys.length === 1 && removedKeys.length === 1) {
    addedKeys.forEach((added, index) => {
      const removed = removedKeys[index] ?? "";
      changes.push({
        type: "linked-issue-replaced",
        subject: `${removed} -> ${added}`,
        message:
          `The linked issue was replaced: ${removed} is no longer ` +
          `linked and ${added} is linked instead.`,
      });
    });
  } else {
    for (const key of removedKeys) {
      changes.push({
        type: "linked-issue-removed",
        subject: key,
        message:
          `Linked issue ${key} was removed from this pull request. ` +
          "It was linked at the last analysis and is not linked now.",
      });
    }
    for (const key of addedKeys) {
      changes.push({
        type: "linked-issue-added",
        subject: key,
        message: `Issue ${key} is now linked to this pull request.`,
      });
    }
  }

  for (const [key, currentIssue] of currentIssues) {
    const previousIssue = previousIssues.get(key);
    if (!previousIssue) continue;
    if (
      previousIssue.statusCategory === "done" &&
      currentIssue.statusCategory !== "done"
    ) {
      changes.push({
        type: "issue-reopened",
        subject: key,
        message:
          `Issue ${key} was reopened. It was done (${previousIssue.status}) ` +
          `at the last analysis and is now ${currentIssue.status}.`,
      });
    } else if (
      previousIssue.statusCategory !== "done" &&
      currentIssue.statusCategory === "done"
    ) {
      changes.push({
        type: "issue-resolved",
        subject: key,
        message:
          `Issue ${key} was resolved. It moved from ` +
          `${previousIssue.status} to ${currentIssue.status}.`,
      });
    }
    if (!previousIssue.blocked && currentIssue.blocked) {
      changes.push({
        type: "dependency-blocked",
        subject: key,
        message:
          `A dependency became blocked: linked issue ${key} is now ` +
          "flagged as blocked and was not blocked at the last analysis.",
      });
    } else if (previousIssue.blocked && !currentIssue.blocked) {
      changes.push({
        type: "blocker-cleared",
        subject: key,
        message:
          `The blocker on linked issue ${key} cleared. It is no ` +
          "longer flagged as blocked.",
      });
    }
  }

  const previousFiles = new Set(previous.criticalFiles);
  const currentFiles = new Set(current.criticalFiles);
  for (const file of currentFiles) {
    if (!previousFiles.has(file)) {
      changes.push({
        type: "critical-file-added",
        subject: file,
        message:
          `A critical file was added to the change: ${file} now ` +
          "matches a critical path and did not at the last analysis.",
      });
    }
  }
  for (const file of previousFiles) {
    if (!currentFiles.has(file)) {
      changes.push({
        type: "critical-file-removed",
        subject: file,
        message:
          `Critical file ${file} is no longer part of the change.`,
      });
    }
  }

  const previousFindings = new Map(
    previous.findings.map((finding) => [finding.id, finding]),
  );
  const currentFindings = new Map(
    current.findings.map((finding) => [finding.id, finding]),
  );
  for (const [id, finding] of currentFindings) {
    const before = previousFindings.get(id);
    if (!before) {
      changes.push({
        type: "new-finding",
        subject: id,
        message: `New finding ${id} (${finding.severity} severity).`,
      });
    } else if (before.severity !== finding.severity) {
      changes.push({
        type: "finding-severity-changed",
        subject: id,
        message:
          `Finding ${id} changed severity from ${before.severity} ` +
          `to ${finding.severity}.`,
      });
    }
  }
  for (const id of previousFindings.keys()) {
    if (!currentFindings.has(id)) {
      changes.push({
        type: "finding-cleared",
        subject: id,
        message: `Finding ${id} cleared. It no longer applies.`,
      });
    }
  }

  return changes.sort(
    (a, b) =>
      CHANGE_ORDER[a.type] - CHANGE_ORDER[b.type] ||
      a.subject.localeCompare(b.subject),
  );
}

/** Change summary when there is no previous snapshot to compare with. */
export function firstAnalysisSummary(): ChangeSummary {
  return {
    status: "first-analysis",
    message:
      "This is the first analysis of this pull request, so there is " +
      "no previous snapshot to compare with. A snapshot has been " +
      "stored and the next analysis will report what changed.",
    changes: [],
  };
}

/** Change summary when snapshot storage could not be used. */
export function unavailableChangeSummary(detail: string): ChangeSummary {
  return {
    status: "unavailable",
    message:
      "Change detection is unavailable for this analysis: " + detail,
    changes: [],
  };
}

/** Change summary comparing a previous snapshot with the current one. */
export function comparedChangeSummary(
  previous: AnalysisSnapshot,
  current: AnalysisSnapshot,
): ChangeSummary {
  const changes = diffSnapshots(previous, current);
  return {
    status: "compared",
    previousAnalysedAt: previous.analysedAt,
    message:
      changes.length === 0
        ? `No changes since the last analysis at ${previous.analysedAt}. ` +
          "Linked issues, critical files and findings are unchanged."
        : `${changes.length} change(s) since the last analysis at ` +
          `${previous.analysedAt}.`,
    changes,
  };
}
