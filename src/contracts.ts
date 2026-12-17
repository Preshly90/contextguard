/**
 * VANTIQ contracts.
 *
 * These types are the boundary between the framework-independent core and
 * whatever hosts it (a Forge app later). The core never calls Jira,
 * Bitbucket or Confluence itself: the host fetches data, normalises it into
 * the shapes below, and hands it to `analyze`.
 */

export type EvidenceSource = "jira" | "bitbucket" | "confluence";

export type Severity = "high" | "medium" | "low" | "info";

export type Confidence = "high" | "medium" | "low";

/**
 * Context Confidence Engine tier, separate from severity.
 *
 * Severity says how much a finding matters. The tier says how well the
 * evidence supports it, so a high-severity finding can honestly carry
 * Suggestion confidence.
 *
 * - confirmed: direct Jira relationship or explicit state, read from
 *   the source record itself.
 * - strong: multiple independent signals point the same way.
 * - suggestion: keyword matching or an inferred relationship.
 */
export type ConfidenceTier = "confirmed" | "strong" | "suggestion";

export type FindingCategory =
  | "unresolved-work"
  | "blocked-work"
  | "traceability"
  | "review-suggestion"
  | "staleness"
  | "sensitive-component";

export type IssueStatusCategory = "todo" | "in-progress" | "done";

/** What the host is asked to analyse. Identifies one Bitbucket pull request. */
export interface AnalyzePullRequestRequest {
  cloudId: string;
  projectKey: string;
  repository: string;
  pullRequestId: number;
}

/** A pointer back to a source record, so every finding can be checked. */
export interface EvidenceReference {
  source: EvidenceSource;
  recordId: string;
  url: string;
  label: string;
  /** ISO 8601 timestamp of when the evidence was observed. */
  observedAt: string;
}

/**
 * One evidence-backed delivery-risk finding.
 *
 * Findings describe delivery risk only. They never claim a vulnerability or
 * that code is unsafe; they flag context a reviewer should look at.
 */
export interface RiskFinding {
  /** Stable id: rule id plus subject, e.g. "R-01:ABC-123". */
  id: string;
  category: FindingCategory;
  severity: Severity;
  confidence: Confidence;
  /** Evidence-quality tier from the Context Confidence Engine. */
  confidenceTier: ConfidenceTier;
  /**
   * Signals that produced the tier, in plain language, for example
   * "issue key in pull request title" and "Jira status category is
   * in-progress". Shown beside the finding so the level is checkable.
   */
  confidenceBasis: string[];
  /** Plain-language one-liner. */
  summary: string;
  /** Why the rule matched, naming the rule and the matched condition. */
  reason: string;
  evidence: EvidenceReference[];
  recommendation: string;
  ruleVersion: string;
}

/**
 * A request to create a follow-up Jira issue from findings.
 *
 * `userConfirmed` is the literal `true`: a follow-up may only be created
 * after a human has confirmed it. There is no way to express an
 * unconfirmed request in this type.
 */
export interface CreateFollowUpRequest {
  projectKey: string;
  issueType: string;
  summary: string;
  description: string;
  sourceFindingIds: string[];
  userConfirmed: true;
}

export interface PullRequestCommit {
  message: string;
  url: string;
}

/** Normalised pull request data, as fetched by the host. */
export interface PullRequestContext {
  id: number;
  title: string;
  description: string;
  sourceBranch: string;
  author: string;
  state: string;
  url: string;
  commits: PullRequestCommit[];
  /** Paths changed by the pull request, if the host fetched them. */
  changedFiles?: string[];
  /** ISO 8601 creation time, when the host fetched it. */
  createdAt?: string;
  /** ISO 8601 last-update time, when the host fetched it. */
  updatedAt?: string;
}

/** Normalised Jira issue data for an issue linked to the pull request. */
export interface LinkedIssue {
  /** Numeric Jira issue id, when fetched. Used to build graph ARIs. */
  id?: string;
  key: string;
  summary: string;
  status: string;
  statusCategory: IssueStatusCategory;
  priority: string;
  blocked: boolean;
  /**
   * Which explicit signals marked the issue blocked, for example
   * "status name is Blocked", "blocked label present", or
   * "inward is blocked by link". Empty or absent when not blocked.
   */
  blockedSignals?: string[];
  url: string;
  /**
   * ISO 8601 timestamp of the issue's last update, or "" when the
   * host did not supply a usable one. Consumers must skip "" rather
   * than treat it as a real (epoch) date.
   */
  updatedAt: string;
  /**
   * Plain-text issue description, when the host fetched it. Used to
   * derive acceptance criteria for R-04 when none are supplied.
   */
  description?: string;
  /** Display names only, when Jira returns them. Never stored. */
  assignee?: string;
  reporter?: string;
  /** Explicit Jira issue links, for the connected-context view. */
  linkedIssues?: Array<{ key: string; relation: string; summary?: string }>;
}

/** A Confluence page or blog post related to the change. */
export interface KnowledgePage {
  id: string;
  title: string;
  type: string;
  spaceName?: string;
  spaceKey?: string;
  url: string;
  excerpt?: string;
  lastModified?: string;
  matchedTerms: string[];
}

/** One relationship in the connected-context view. */
export interface ConnectedRelationship {
  id: string;
  fromType: string;
  fromLabel: string;
  fromUrl?: string;
  relation: string;
  toType: string;
  toLabel: string;
  toUrl?: string;
  source: "teamwork-graph" | "jira" | "confluence" | "bitbucket";
}

/**
 * Connected context around a change.
 *
 * `source` is "teamwork-graph" only when at least one relationship came
 * from the Teamwork Graph API. Otherwise the relationships are assembled
 * from Jira, Bitbucket and Confluence records and labelled as such.
 */
export interface ConnectedContext {
  source: "teamwork-graph" | "connected-context";
  status: "ok" | "partial" | "unavailable";
  message: string;
  relationships: ConnectedRelationship[];
}

export interface AnalysisConfig {
  /** When true, a pull request with no Jira key anywhere is flagged (R-03). */
  requireWorkItem: boolean;
  /** Linked issues not updated within this many days are flagged (R-05). */
  staleDays: number;
  /**
   * Sensitive areas of the codebase (R-06). Each entry is either a path
   * prefix such as "src/auth" or a glob such as "db/migrations/**".
   */
  criticalPaths: string[];
  /**
   * ISO 8601 "now", injected by the host so analysis is deterministic
   * and testable. Also used as the evidence observation time.
   */
  now: string;
  /**
   * Optional acceptance criteria text. When provided, R-04 checks whether
   * any of its significant terms appear in the pull request or linked
   * issues, and raises a review suggestion if none do.
   */
  acceptanceCriteria?: string;
}
