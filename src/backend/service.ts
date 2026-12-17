/**
 * VANTIQ Forge service layer.
 *
 * This module is the boundary between the pure core (src/contracts.ts,
 * src/correlation.ts, src/rules.ts) and the live Atlassian APIs. It owns:
 *
 *   - normalising raw Jira / Bitbucket REST payloads into core types,
 *   - orchestrating one analysis (fetch PR, correlate keys, fetch issues,
 *     run the deterministic rules),
 *   - building the human-confirmed follow-up issue request.
 *
 * It deliberately imports nothing from `@forge/*`. The live fetchers are
 * injected through {@link AnalysisPorts}, which src/backend/index.ts wires
 * to `api.asUser().requestJira` and the Bitbucket external OAuth provider.
 * That keeps every function here unit-testable locally with stub ports
 * (test/forge-service.test.ts) and makes the untested-live boundary
 * explicit: only the port implementations in index.ts need a live site.
 */

import type {
  AnalysisConfig,
  ConnectedContext,
  ConnectedRelationship,
  CreateFollowUpRequest,
  IssueStatusCategory,
  KnowledgePage,
  LinkedIssue,
  PullRequestContext,
  RiskFinding,
} from "../contracts";
import { extractIssueKeys, type CorrelatedIssueKey } from "../correlation";
import { analyze, matchesCriticalPath, normaliseCriticalPath } from "../rules";
import { buildIntelligence, type VantiqIntelligence } from "../intelligence";
export type { VantiqIntelligence };
import {
  buildSnapshot,
  comparedChangeSummary,
  firstAnalysisSummary,
  hashDiscriminator,
  parseSnapshot,
  snapshotStorageKey,
  unavailableChangeSummary,
  type AnalysisSnapshot,
  type ChangeSummary,
  type SnapshotIdentity,
} from "../snapshot";

/** Raw JSON as returned by a REST endpoint. Shape is validated loosely. */
export type RawJson = Record<string, unknown>;

/**
 * Live data access, injected by the Forge entry point.
 *
 * Implementations must throw {@link UpstreamError} (or anything with a
 * numeric `status`) for non-2xx responses so the service can turn a
 * missing issue into a warning instead of crashing the analysis.
 */
export interface AnalysisPorts {
  /** GET one Jira issue by key, e.g. "ABC-123". Returns the REST v3 body. */
  fetchJiraIssue(issueKey: string): Promise<RawJson>;
  /** GET one Bitbucket pull request. Returns the REST 2.0 body. */
  fetchPullRequest(
    workspace: string,
    repository: string,
    pullRequestId: number,
  ): Promise<RawJson>;
  /** GET one page of commits. pageUrl is the previous page's next link. */
  fetchPullRequestCommits(
    workspace: string,
    repository: string,
    pullRequestId: number,
    pageUrl?: string,
  ): Promise<RawJson>;
  /** GET one page of diffstat. pageUrl is the previous page's next link. */
  fetchPullRequestDiffstat(
    workspace: string,
    repository: string,
    pullRequestId: number,
    pageUrl?: string,
  ): Promise<RawJson>;
  /** List Bitbucket workspaces the user can access. Optional. */
  fetchBitbucketWorkspaces?(): Promise<RawJson>;
  /** List repositories in one Bitbucket workspace. Optional. */
  fetchBitbucketRepositories?(workspace: string): Promise<RawJson>;
  /** Create a Jira issue. Only ever called after human confirmation. */
  createJiraIssue(request: CreateFollowUpRequest): Promise<RawJson>;
  /** Search Confluence with CQL. Optional: older hosts may omit it. */
  searchConfluence?(cql: string): Promise<RawJson>;
  /** Call the Teamwork Graph GraphQL API as the user. Optional. */
  requestTeamworkGraph?(
    query: string,
    variables: Record<string, unknown>,
    operationName: string,
  ): Promise<RawJson>;
  /** Search Jira issues with JQL for the project summary. Optional. */
  searchJiraIssues?(jql: string): Promise<RawJson>;
  /** Add a comment to a Jira issue. UI-confirmed writes only. */
  addJiraComment?(issueKey: string, text: string): Promise<RawJson>;
  /** List workflow transitions available on an issue. */
  fetchJiraTransitions?(issueKey: string): Promise<RawJson>;
  /** Execute one workflow transition. UI-confirmed writes only. */
  transitionJiraIssue?(
    issueKey: string,
    transitionId: string,
  ): Promise<RawJson>;
  /** Link two Jira issues. UI-confirmed writes only. */
  linkJiraIssues?(
    inwardIssueKey: string,
    outwardIssueKey: string,
    linkType: string,
  ): Promise<RawJson>;
  /**
   * Read the stored analysis snapshot for one pull request, if any.
   * Backed by Forge storage. Optional: hosts without storage get an
   * honest unavailable change summary instead of a fabricated diff.
   */
  getSnapshot?(key: string): Promise<unknown>;
  /** Store the latest analysis snapshot, overwriting the previous. */
  setSnapshot?(key: string, snapshot: AnalysisSnapshot): Promise<void>;
  /** Read the confirmed-action audit log. Optional. */
  getAuditLog?(): Promise<unknown>;
  /** Store the bounded confirmed-action audit log. Optional. */
  setAuditLog?(entries: AuditEntry[]): Promise<void>;
}

/** Error carrying an HTTP status from an upstream Atlassian API. */
export class UpstreamError extends Error {
  readonly status: number;
  readonly retryAfterSeconds?: number;

  constructor(
    source: string,
    status: number,
    detail: string,
    retryAfterSeconds?: number,
  ) {
    super(`${source} returned ${status}: ${detail}`);
    this.name = "UpstreamError";
    this.status = status;
    if (retryAfterSeconds !== undefined) {
      this.retryAfterSeconds = retryAfterSeconds;
    }
  }
}

/** True when an upstream error is an HTTP 429 rate limit. */
export function isRateLimited(error: unknown): boolean {
  return error instanceof UpstreamError && error.status === 429;
}

/** Plain retry guidance for a rate-limited upstream call. */
export function rateLimitMessage(source: string, error: unknown): string {
  const retryAfter =
    error instanceof UpstreamError ? error.retryAfterSeconds : undefined;
  return (
    `${source} rate limit reached (HTTP 429). ` +
    (retryAfter
      ? `Wait about ${retryAfter} second(s), then run the check again. `
      : "Wait a short while, then run the check again. ") +
    "No findings were invented from the missing data."
  );
}

/**
 * Run one upstream call, retrying once after a 429.
 *
 * The delay is bounded and short: honour Retry-After up to five
 * seconds, otherwise wait 300 ms. A second 429 is surfaced to the
 * caller, which reports the retry guidance instead of guessing.
 */
export async function withRateLimitRetry<T>(
  call: () => Promise<T>,
  delayMs?: number,
): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (!isRateLimited(error)) throw error;
    const retryAfter =
      error instanceof UpstreamError ? error.retryAfterSeconds : undefined;
    const wait =
      delayMs ??
      Math.min(Math.max((retryAfter ?? 0) * 1000, 300), 5000);
    await new Promise((resolve) => setTimeout(resolve, wait));
    return call();
  }
}

/**
 * Parse the require-work-item setting (rule R-03) from UI/agent input.
 * Accepts a boolean or the strings "true"/"false". Anything else keeps
 * the default: a work item is required.
 */
export function parseRequireWorkItem(raw: unknown): boolean {
  if (raw === false) return false;
  if (typeof raw === "string" && raw.trim().toLowerCase() === "false") {
    return false;
  }
  return true;
}

function asRecord(value: unknown): RawJson {
  return typeof value === "object" && value !== null
    ? (value as RawJson)
    : {};
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** Jira statusCategory.key is "new" | "indeterminate" | "done". */
export function normaliseStatusCategory(key: unknown): IssueStatusCategory {
  if (key === "done") return "done";
  if (key === "indeterminate") return "in-progress";
  return "todo";
}

/**
 * Is this Jira issue blocked?
 *
 * Three honest signals, any one is enough: the status name says blocked,
 * a "blocked" label is present, or an inward "is blocked by" link exists
 * (the link type's inward label is the one Jira shows on this issue).
 * This is a heuristic over data the host fetched; it is not a claim about
 * the blocker itself.
 */
/** Explicit blocked signals on a Jira issue, named for the basis. */
export function blockedSignals(fields: RawJson): string[] {
  const signals: string[] = [];
  const statusName = asString(asRecord(fields.status).name);
  // Whole word only, and not negated: "Unblocked" and "Not Blocked"
  // are the opposite of blocked, not a blocked signal.
  if (
    /\bblocked\b/i.test(statusName) &&
    !/\b(?:not|no longer|never)\s+blocked\b/i.test(statusName)
  ) {
    signals.push(`status name is "${statusName}"`);
  }
  const labels = asArray(fields.labels).map((label) => asString(label));
  if (
    labels.some((label) => /^blocked(?:$|[-_])/i.test(label.trim()))
  ) {
    signals.push("blocked label present");
  }
  const blockedBy = asArray(fields.issuelinks).some((link) => {
    const record = asRecord(link);
    const inwardLabel = asString(asRecord(record.type).inward);
    const inward = asRecord(record.inwardIssue);
    if (typeof inward.key !== "string" || inward.key === "") return false;
    if (!/blocked by/i.test(inwardLabel)) return false;
    // A link to a blocker that is already done no longer blocks.
    const blockerCategory = asRecord(
      asRecord(asRecord(inward.fields).status).statusCategory,
    ).key;
    return blockerCategory !== "done";
  });
  if (blockedBy) signals.push("inward is blocked by link present");
  return signals;
}

export function isBlockedIssue(fields: RawJson): boolean {
  return blockedSignals(fields).length > 0;
}

/**
 * Normalise a Jira REST v3 issue body into a {@link LinkedIssue}.
 *
 * `siteUrl` is the Jira site origin (e.g. https://example.atlassian.net)
 * when the host knows it; without it the evidence URL stays a relative
 * /browse/KEY path rather than inventing a host.
 */
/**
 * Extract plain text from a Jira description field.
 *
 * REST v3 returns Atlassian Document Format (nested nodes with `text`
 * leaves); older or plain payloads may carry a string. Anything else
 * yields undefined rather than invented text.
 */
export function extractDescriptionText(value: unknown): string | undefined {
  if (typeof value === "string") {
    return value.trim() === "" ? undefined : value;
  }
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const parts: string[] = [];
  // Iterative walk with a node budget: a deeply nested or huge ADF
  // document must truncate, never overflow the stack and crash the
  // whole analysis.
  const stack: Array<{ node: unknown; exiting: boolean }> = [
    { node: value, exiting: false },
  ];
  let visited = 0;
  while (stack.length > 0 && visited < 100000) {
    const frame = stack.pop()!;
    if (typeof frame.node !== "object" || frame.node === null) continue;
    const record = frame.node as RawJson;
    if (frame.exiting) {
      // Keep block boundaries so "Acceptance criteria:" stays findable
      // and terms from adjacent blocks do not fuse into one word.
      if (record.type === "paragraph" || record.type === "listItem") {
        parts.push("\n");
      }
      continue;
    }
    visited += 1;
    if (typeof record.text === "string") {
      parts.push(record.text);
    } else if (
      record.type === "mention" &&
      typeof asRecord(record.attrs).text === "string"
    ) {
      parts.push(asRecord(record.attrs).text as string);
    } else if (record.type === "hardBreak") {
      parts.push("\n");
    }
    stack.push({ node: record, exiting: true });
    const children = asArray(record.content);
    for (let i = children.length - 1; i >= 0; i -= 1) {
      stack.push({ node: children[i], exiting: false });
    }
  }
  const text = parts.join(" ").replace(/[ \t]+/g, " ").trim();
  return text === "" ? undefined : text;
}

/**
 * Acceptance criteria text from an issue description.
 *
 * When the description has an "Acceptance criteria:" section, only that
 * section is used: the surrounding prose usually repeats summary terms,
 * which would make R-04 match trivially. Without a marker, the whole
 * description is the criteria source.
 */
export function acceptanceCriteriaFromDescription(
  description: string | undefined,
): string | undefined {
  if (!description) return undefined;
  const marker = /acceptance criteria\s*:/i.exec(description);
  const criteria = marker
    ? description.slice(marker.index + marker[0].length).trim()
    : description.trim();
  return criteria === "" ? undefined : criteria;
}

/**
 * Browse URL for a Jira issue key on the current site.
 *
 * `siteUrl` is the site origin from the Forge context; without it the
 * URL stays a relative /browse/KEY path rather than inventing a host.
 */
export function browseIssueUrl(key: string, siteUrl?: string): string {
  const origin = siteUrl ? siteUrl.replace(/\/+$/, "") : "";
  return `${origin}/browse/${encodeURIComponent(key)}`;
}

export function normaliseJiraIssue(
  body: RawJson,
  siteUrl?: string,
): LinkedIssue {
  const fields = asRecord(body.fields);
  const key = asString(body.key).trim() || "UNKNOWN-0";
  const status = asRecord(fields.status);
  const description = extractDescriptionText(fields.description);
  const assignee = asString(asRecord(fields.assignee).displayName);
  const reporter = asString(asRecord(fields.reporter).displayName);
  const linkedIssues = asArray(fields.issuelinks).flatMap((link) => {
    const record = asRecord(link);
    const type = asRecord(record.type);
    const inward = asRecord(record.inwardIssue);
    const outward = asRecord(record.outwardIssue);
    if (typeof inward.key === "string") {
      return [
        {
          key: inward.key,
          relation: asString(type.inward, "linked to"),
          summary: asString(asRecord(inward.fields).summary) || undefined,
        },
      ];
    }
    if (typeof outward.key === "string") {
      return [
        {
          key: outward.key,
          relation: asString(type.outward, "linked to"),
          summary: asString(asRecord(outward.fields).summary) || undefined,
        },
      ];
    }
    return [];
  });
  return {
    ...(typeof body.id === "string" || typeof body.id === "number"
      ? { id: String(body.id) }
      : {}),
    key,
    summary: asString(fields.summary).trim() || "(no summary)",
    status: asString(status.name).trim() || "Unknown",
    statusCategory: normaliseStatusCategory(
      asRecord(status.statusCategory).key,
    ),
    priority: asString(asRecord(fields.priority).name).trim() || "None",
    blocked: isBlockedIssue(fields),
    ...(blockedSignals(fields).length > 0
      ? { blockedSignals: blockedSignals(fields) }
      : {}),
    url: browseIssueUrl(key, siteUrl),
    // Empty when Jira did not supply a usable timestamp. Defaulting
    // to the epoch made R-05 report "not updated in 20804 days" and
    // put a 1970 event on the evidence timeline; consumers already
    // skip unparseable timestamps.
    updatedAt:
      asString(fields.updated) &&
      !Number.isNaN(Date.parse(asString(fields.updated)))
        ? asString(fields.updated)
        : "",
    ...(description ? { description } : {}),
    ...(assignee ? { assignee } : {}),
    ...(reporter ? { reporter } : {}),
    ...(linkedIssues.length > 0 ? { linkedIssues } : {}),
  };
}

/**
 * Normalise a Bitbucket REST 2.0 pull request body, plus its commits and
 * diffstat pages, into a {@link PullRequestContext}.
 *
 * Commits/diffstat are optional: if either fetch failed upstream the host
 * passes undefined and the corresponding evidence is simply absent
 * (changedFiles stays undefined so R-06 does not fire on missing data).
 */
export function normalisePullRequest(
  body: RawJson,
  commitsBody?: RawJson,
  diffstatBody?: RawJson,
): PullRequestContext {
  const source = asRecord(body.source);
  const author = asRecord(body.author);
  const links = asRecord(body.links);

  const commits = asArray(asRecord(commitsBody).values).map((commit) => {
    const record = asRecord(commit);
    return {
      message: asString(record.message),
      url: asString(asRecord(asRecord(record.links).html).href),
    };
  });

  let changedFiles: string[] | undefined;
  if (diffstatBody !== undefined && Array.isArray(diffstatBody.values)) {
    changedFiles = [...new Set(asArray(diffstatBody.values).flatMap((entry) => {
      const record = asRecord(entry);
      // Both paths: moving a file out of a sensitive area still touches it.
      return [asString(asRecord(record.new).path), asString(asRecord(record.old).path)].filter(Boolean);
    }))];
  }

  return {
    id: typeof body.id === "number" ? body.id : 0,
    title: asString(body.title),
    description: asString(body.description),
    sourceBranch: asString(asRecord(source.branch).name),
    author: asString(author.display_name, asString(author.nickname)),
    state: asString(body.state, "OPEN"),
    url: asString(asRecord(links.html).href),
    commits,
    ...(changedFiles !== undefined ? { changedFiles } : {}),
    ...(asString(body.created_on) ? { createdAt: asString(body.created_on) } : {}),
    ...(asString(body.updated_on) ? { updatedAt: asString(body.updated_on) } : {}),
  };
}

export interface AnalysisOptions {
  requireWorkItem?: boolean;
  staleDays?: number;
  criticalPaths?: string[];
  acceptanceCriteria?: string;
  /** Injected clock for determinism; defaults to the real current time. */
  now?: string;
  /** Jira site origin for evidence URLs, when the host knows it. */
  siteUrl?: string;
  /** Atlassian cloud id, needed to build Teamwork Graph ARIs. */
  cloudId?: string;
}

export interface AnalysisResult {
  pullRequest: {
    id: number;
    title: string;
    url: string;
    state: string;
    sourceBranch: string;
  };
  correlatedIssueKeys: CorrelatedIssueKey[];
  issues: LinkedIssue[];
  findings: RiskFinding[];
  /** Related Confluence knowledge, empty when none is found. */
  knowledge: KnowledgePage[];
  knowledgeStatus: "ok" | "empty" | "unavailable";
  knowledgeMessage: string;
  /** Relationships around the change, graph-backed where available. */
  connectedContext: ConnectedContext;
  /** What changed since the last analysis of this pull request. */
  changes: ChangeSummary;
  /**
   * Structured answers for the Rovo agent and MCP tools, derived only
   * from this analysis: blockers, unresolved issues, evidence per
   * finding, the change summary and recommended next investigations.
   */
  reviewerBrief: ReviewerBrief;
  /** Engineering investigation and decision-support report. */
  report: InvestigationReport;
  intelligence: VantiqIntelligence;
  /** Non-fatal problems, e.g. a linked issue the user cannot see. */
  warnings: string[];
}

/**
 * Structured reviewer answers, built from one analysis result only.
 *
 * Each field maps to a question a reviewer asks in Rovo chat, so the
 * agent answers from returned data instead of inventing conclusions.
 */
export interface ReviewerBrief {
  /** What is blocking this pull request, in plain statements. */
  blockers: string[];
  /** Linked issues that remain unresolved. */
  unresolvedIssues: Array<{
    key: string;
    summary: string;
    status: string;
    blocked: boolean;
    url: string;
  }>;
  /** Evidence behind each finding, for "what supports this finding". */
  evidence: Array<{
    findingId: string;
    summary: string;
    severity: string;
    confidence: string;
    reason: string;
    evidence: Array<{ label: string; url: string }>;
    recommendation: string;
  }>;
  /** What changed since the last analysis. */
  changes: ChangeSummary;
  /** What the reviewer should investigate next, from the findings. */
  nextInvestigations: string[];
}

/**
 * Engineering investigation and decision-support report.
 *
 * Every analysis is organised into the same sections on the dashboard
 * and in agent and MCP output. Sections with no data say so plainly.
 * Timeline entries come only from real timestamps on the records.
 */
export interface InvestigationReport {
  pullRequestSummary: {
    id: number;
    title: string;
    state: string;
    sourceBranch: string;
    url: string;
    analysedAt: string;
    linkedIssueKeys: string[];
  };
  linkedIssues: Array<{
    key: string;
    summary: string;
    status: string;
    statusCategory: string;
    blocked: boolean;
    priority: string;
    updatedAt: string;
    url: string;
  }>;
  linkedIssuesMessage: string;
  evidenceTimeline: Array<{ at: string; label: string; source: string }>;
  evidenceTimelineMessage: string;
  filesAndSensitivePaths: {
    changedFiles: string[];
    sensitivePaths: Array<{ criticalPath: string; files: string[] }>;
    message: string;
  };
  riskFindings: RiskFinding[];
  riskFindingsMessage: string;
  recommendedNextActions: string[];
  reviewerDecisions: {
    /** Decisions confirmed in the dashboard during this session. */
    decisions: string[];
    /** Findings and issues still unresolved after this analysis. */
    unresolved: string[];
    message: string;
  };
  changes: ChangeSummary;
}

/**
 * Sensitive paths checked by R-06 when the caller supplies none.
 *
 * Without defaults the rule could never fire in the UI or agent paths,
 * which do not ask for critical paths. Callers can still override with
 * their own list; an explicitly supplied non-empty list replaces these.
 */
export const DEFAULT_CRITICAL_PATHS: string[] = [
  "src/auth",
  "src/session",
  "src/payment",
  "src/payments",
  "src/billing",
  "db/migrations",
  "**/migrations/**",
];

/** Days without an update before a linked issue counts as stale (R-05). */
export const DEFAULT_STALE_DAYS = 14;

/**
 * Parse a stale-days setting from UI/agent input.
 *
 * Accepts an integer (or integer string) from 0 to 365. Anything else —
 * missing, fractional, negative, over a year, non-numeric — falls back
 * to the default rather than silently disabling or over-triggering R-05.
 * Zero is valid: any issue not updated today counts as stale, which is
 * how the rule is demonstrated against fresh sample data.
 */
export function parseStaleDays(raw: unknown): number {
  const value =
    typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw;
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > 365
  ) {
    return DEFAULT_STALE_DAYS;
  }
  return value;
}

function toConfig(options: AnalysisOptions): AnalysisConfig {
  return {
    requireWorkItem: options.requireWorkItem ?? true,
    staleDays: parseStaleDays(options.staleDays),
    criticalPaths:
      options.criticalPaths && options.criticalPaths.length > 0
        ? options.criticalPaths
        : DEFAULT_CRITICAL_PATHS,
    // An unparseable injected clock would poison evidence timestamps,
    // the timeline and the stored snapshot (rejected on next read, so
    // every analysis looks like the first). Fall back to real now.
    now:
      options.now && !Number.isNaN(Date.parse(options.now))
        ? options.now
        : new Date().toISOString(),
    ...(options.acceptanceCriteria
      ? { acceptanceCriteria: options.acceptanceCriteria }
      : {}),
  };
}

/**
 * Fetch every correlated Jira issue. A 404/403 (missing key, or no
 * permission as the invoking user) becomes a warning, never a crash and
 * never a fabricated issue.
 */
async function fetchLinkedIssues(
  keys: string[],
  ports: AnalysisPorts,
  siteUrl?: string,
): Promise<{ issues: LinkedIssue[]; warnings: string[] }> {
  const issues: LinkedIssue[] = [];
  const warnings: string[] = [];
  for (const key of keys) {
    try {
      const body = await withRateLimitRetry(() =>
        ports.fetchJiraIssue(key),
      );
      issues.push(normaliseJiraIssue(body, siteUrl));
    } catch (error) {
      if (isRateLimited(error)) {
        warnings.push(
          `Could not read Jira issue ${key}. ` +
            rateLimitMessage("Jira", error) +
            ` Findings below do not cover ${key}.`,
        );
        continue;
      }
      const status =
        error instanceof UpstreamError ? ` (HTTP ${error.status})` : "";
      warnings.push(
        `Could not read Jira issue ${key}${status}. It may not exist, or ` +
          `the invoking user may not have permission to see it. Findings ` +
          `below do not cover ${key}.`,
      );
    }
  }
  return { issues, warnings };
}

/* ------------------------------------------------------------------ */
/* VANTIQ intelligence engine                                    */
/*                                                                     */
/* Atlassian ecosystem (Jira, Bitbucket, Confluence) feeds three       */
/* engine stages: context retrieval, relationship mapping and risk     */
/* analysis. The capability blocks built on it are the risk engine,    */
/* the Rovo agent, the MCP tools and Teamwork Graph connected context, */
/* presented on the VANTIQ dashboard (the Jira global page).     */
/* ------------------------------------------------------------------ */

const KNOWLEDGE_STOP_WORDS = new Set([
  "the", "and", "for", "with", "from", "into", "that", "this", "add",
  "fix", "update", "change", "changes", "work", "issue", "pull",
  "request",
]);

/** Search terms for organisational knowledge: issue keys first. */
export function knowledgeSearchTerms(
  issues: LinkedIssue[],
  pullRequestTitle: string,
): string[] {
  const terms: string[] = [];
  const add = (term: string) => {
    const clean = term.trim();
    if (clean && !terms.includes(clean)) terms.push(clean);
  };
  for (const issue of issues) add(issue.key);
  const phrases = [
    ...issues.map((issue) => issue.summary),
    pullRequestTitle.replace(/\b[A-Z][A-Z0-9]+-\d+\b/g, " "),
  ];
  for (const phrase of phrases) {
    const words = phrase
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, " ")
      .split(/\s+/)
      .filter((word) => word.length > 3 && !KNOWLEDGE_STOP_WORDS.has(word));
    if (words.length >= 2) add(words.slice(0, 4).join(" "));
    else if (words.length === 1 && words[0]) add(words[0]);
    if (terms.length >= 6) break;
  }
  return terms.slice(0, 6);
}

function escapeCqlTerm(term: string): string {
  return term
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/[\u0000-\u001f\u007f]/g, " ");
}

/** CQL for related Confluence knowledge. Pages and blog posts only. */
export function buildConfluenceCql(terms: string[]): string {
  const clauses = terms
    .map((term) => term.trim())
    .filter(Boolean)
    .flatMap((term) => [
      `text ~ "${escapeCqlTerm(term)}"`,
      `title ~ "${escapeCqlTerm(term)}"`,
    ]);
  if (clauses.length === 0) {
    return "type in (page, blogpost) ORDER BY lastModified DESC";
  }
  return `type in (page, blogpost) AND (${clauses.join(" OR ")}) ORDER BY lastModified DESC`;
}

function stripHtml(value: string): string {
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/** Normalise a Confluence CQL search response into knowledge pages. */
export function normaliseConfluenceSearch(
  body: RawJson,
  siteUrl: string | undefined,
  terms: string[],
): KnowledgePage[] {
  const origin = siteUrl ? siteUrl.replace(/\/$/, "") : "";
  const seen = new Set<string>();
  const pages: KnowledgePage[] = [];
  for (const result of asArray(body.results)) {
    const record = asRecord(result);
    // /search wraps content; /content/search returns content directly.
    const content = asRecord(record.content ?? record);
    const id =
      typeof content.id === "number" && Number.isFinite(content.id)
        ? String(content.id)
        : asString(content.id);
    const title = asString(content.title);
    if (!id || !title || seen.has(id)) continue;
    seen.add(id);
    const space = asRecord(content.space);
    const webui = asString(asRecord(content._links).webui);
    const excerpt = stripHtml(asString(record.excerpt));
    const haystack = `${title} ${excerpt}`.toLowerCase();
    pages.push({
      id,
      title,
      type: asString(content.type, "page"),
      ...(asString(space.name) ? { spaceName: asString(space.name) } : {}),
      ...(asString(space.key) ? { spaceKey: asString(space.key) } : {}),
      url:
        webui && /^https?:\/\//i.test(webui)
          ? webui
          : webui && webui.startsWith("/") && !webui.startsWith("//")
            ? `${origin}/wiki${webui}`
            : webui && !webui.includes(":")
              ? `${origin}/wiki/${webui}`
              : `${origin}/wiki/pages/viewpage.action?pageId=${encodeURIComponent(id)}`,
      ...(excerpt ? { excerpt: excerpt.slice(0, 240) } : {}),
      ...(asString(asRecord(content.version).when)
        ? { lastModified: asString(asRecord(content.version).when) }
        : {}),
      matchedTerms: terms.filter((term) =>
        haystack.includes(term.toLowerCase()),
      ),
    });
    if (pages.length >= 5) break;
  }
  return pages;
}

interface KnowledgeOutcome {
  knowledge: KnowledgePage[];
  knowledgeStatus: AnalysisResult["knowledgeStatus"];
  knowledgeMessage: string;
}

/** Context retrieval: organisational knowledge from Confluence. */
async function retrieveKnowledge(
  context: PullRequestContext,
  issues: LinkedIssue[],
  ports: AnalysisPorts,
  options: AnalysisOptions,
): Promise<KnowledgeOutcome> {
  if (!ports.searchConfluence) {
    return {
      knowledge: [],
      knowledgeStatus: "unavailable",
      knowledgeMessage:
        "Confluence knowledge search is not available in this context.",
    };
  }
  const terms = knowledgeSearchTerms(issues, context.title);
  if (terms.length === 0) {
    return {
      knowledge: [],
      knowledgeStatus: "empty",
      knowledgeMessage: "No search terms could be derived for Confluence.",
    };
  }
  try {
    const body = await withRateLimitRetry(() =>
      ports.searchConfluence!(buildConfluenceCql(terms)),
    );
    const knowledge = normaliseConfluenceSearch(body, options.siteUrl, terms);
    return knowledge.length > 0
      ? {
          knowledge,
          knowledgeStatus: "ok",
          knowledgeMessage: `Found ${knowledge.length} related Confluence page(s).`,
        }
      : {
          knowledge,
          knowledgeStatus: "empty",
          knowledgeMessage:
            "No related Confluence pages were found for this change.",
        };
  } catch (error) {
    if (isRateLimited(error)) {
      return {
        knowledge: [],
        knowledgeStatus: "unavailable",
        knowledgeMessage: rateLimitMessage("Confluence", error),
      };
    }
    const status =
      error instanceof UpstreamError ? ` (HTTP ${error.status})` : "";
    return {
      knowledge: [],
      knowledgeStatus: "unavailable",
      knowledgeMessage:
        `Confluence knowledge could not be searched${status}. ` +
        "It may not be installed on this site, or the app may not have " +
        "been granted Confluence search access yet.",
    };
  }
}

/** ARI builders for Teamwork Graph curated queries. */
export function jiraWorkItemAri(cloudId: string, issueId: string): string {
  return `ari:cloud:jira:${cloudId}:issue/${issueId}`;
}
export function confluencePageAri(cloudId: string, pageId: string): string {
  return `ari:cloud:confluence:${cloudId}:page/${pageId}`;
}

/**
 * Teamwork Graph curated queries, one traversal per request.
 *
 * Field audit against the live schema, 13 December 2026: the first
 * live read failed validation because JiraWorkItem has no `title`
 * field (the curated-queries examples still show one). The object
 * type reference is authoritative: JiraWorkItem exposes key, summary,
 * webUrl and status. AtlassianGoal exposes name, not title.
 * ExternalPullRequest and ConfluencePage do expose title. Each
 * traversal is a separate request so one schema surprise cannot take
 * down the others; failures fall back to labelled connected context.
 * Operation names must match the [company]_[operation] shape.
 */
export const TEAMWORK_GRAPH_HIERARCHY_QUERY = `
query vantiq_issueHierarchy($id: ID!) {
  hierarchy: jiraWorkItemHierarchy(id: $id, first: 10) {
    edges { node { __typename ... on JiraWorkItem { id key summary webUrl status { name } } } }
  }
}`;

export const TEAMWORK_GRAPH_PULL_REQUESTS_QUERY = `
query vantiq_issuePullRequests($id: ID!) {
  pullRequests: jiraWorkItemLinkedExternalPullRequests(id: $id, first: 10) {
    edges { node { __typename ... on ExternalPullRequest { id title displayId url } } }
  }
}`;

export const TEAMWORK_GRAPH_GOALS_QUERY = `
query vantiq_issueGoals($id: ID!) {
  goals: jiraWorkItemGoals(id: $id, first: 10) {
    edges { node { __typename ... on AtlassianGoal { id name key url } } }
  }
}`;

export const TEAMWORK_GRAPH_CONTRIBUTORS_QUERY = `
query vantiq_pageContributors($id: ID!) {
  contributors: confluencePageContributors(id: $id, first: 10) {
    edges { node { __typename ... on AtlassianUser { id name } } }
  }
}`;

export const TEAMWORK_GRAPH_LINKED_PAGES_QUERY = `
query vantiq_pageLinkedPages($id: ID!) {
  linkedPages: confluencePageLinkedConfluencePages(id: $id, first: 10) {
    edges { node { __typename ... on ConfluencePage { id title webUrl } } }
  }
}`;

function graphNodes(body: RawJson, field: string): RawJson[] {
  const data = asRecord(body.data);
  const connection = asRecord(data[field]);
  return asArray(connection.edges)
    .map((edge) => asRecord(asRecord(edge).node))
    .filter((node) => Object.keys(node).length > 0);
}

function graphErrors(body: RawJson): string[] {
  return asArray(body.errors).map(
    (error) => asString(asRecord(error).message).trim() || "Teamwork Graph error",
  );
}

/**
 * Relationship mapping without the graph: relationships assembled from
 * the Jira, Bitbucket and Confluence records already retrieved. Used
 * as the base layer, and labelled honestly when graph data is absent.
 */
export function buildConnectedRelationships(
  context: PullRequestContext,
  issues: LinkedIssue[],
  knowledge: KnowledgePage[],
): ConnectedRelationship[] {
  const relationships: ConnectedRelationship[] = [];
  const prLabel =
    context.id > 0
      ? `Pull request #${context.id}: ${context.title}`
      : context.title;
  for (const issue of issues) {
    relationships.push({
      id: `pr-issue-${issue.key}`,
      fromType: "Pull request",
      fromLabel: prLabel,
      ...(context.url ? { fromUrl: context.url } : {}),
      relation: "references",
      toType: "Jira issue",
      toLabel: `${issue.key}: ${issue.summary}`,
      toUrl: issue.url,
      source: "bitbucket",
    });
    if (issue.assignee) {
      relationships.push({
        id: `issue-assignee-${issue.key}`,
        fromType: "Jira issue",
        fromLabel: issue.key,
        fromUrl: issue.url,
        relation: "assigned to",
        toType: "Person",
        toLabel: issue.assignee,
        source: "jira",
      });
    }
    if (issue.reporter && issue.reporter !== issue.assignee) {
      relationships.push({
        id: `issue-reporter-${issue.key}`,
        fromType: "Jira issue",
        fromLabel: issue.key,
        fromUrl: issue.url,
        relation: "reported by",
        toType: "Person",
        toLabel: issue.reporter,
        source: "jira",
      });
    }
    for (const link of issue.linkedIssues ?? []) {
      relationships.push({
        id: `issue-link-${issue.key}-${link.key}`,
        fromType: "Jira issue",
        fromLabel: issue.key,
        fromUrl: issue.url,
        relation: link.relation,
        toType: "Jira issue",
        toLabel: link.summary ? `${link.key}: ${link.summary}` : link.key,
        source: "jira",
      });
    }
  }
  for (const page of knowledge) {
    relationships.push({
      id: `knowledge-${page.id}`,
      fromType: "Change",
      fromLabel: prLabel,
      relation: "related knowledge",
      toType: "Confluence page",
      toLabel: page.spaceName
        ? `${page.title} (${page.spaceName})`
        : page.title,
      toUrl: page.url,
      source: "confluence",
    });
  }
  return relationships;
}

/**
 * Relationship mapping with Teamwork Graph where genuinely available.
 *
 * Reads curated graph traversals as the user. Missing scopes or an
 * unavailable graph return empty or error results, never fabricated
 * relationships: the base connected-context relationships remain and
 * the status says what happened.
 */
async function mapRelationships(
  context: PullRequestContext,
  issues: LinkedIssue[],
  knowledge: KnowledgePage[],
  ports: AnalysisPorts,
  options: AnalysisOptions,
): Promise<ConnectedContext> {
  const base = buildConnectedRelationships(context, issues, knowledge);
  const cloudId = options.cloudId;
  if (!ports.requestTeamworkGraph || !cloudId) {
    return {
      source: "connected-context",
      status: "partial",
      message:
        "Connected context assembled from Jira, Bitbucket and Confluence " +
        "records. Teamwork Graph was not queried in this context.",
      relationships: base,
    };
  }
  const graphCloudId: string = cloudId;
  const graph: ConnectedRelationship[] = [];
  const failures: string[] = [];
  let traversalsAttempted = 0;
  const requestGraph = ports.requestTeamworkGraph;
  const runTraversal = async (
    query: string,
    variables: Record<string, unknown>,
    operationName: string,
    field: string,
    toRelationship: (node: RawJson) => ConnectedRelationship,
  ): Promise<void> => {
    traversalsAttempted += 1;
    try {
      const body = await requestGraph(query, variables, operationName);
      const errors = graphErrors(body);
      if (errors[0]) failures.push(errors[0]);
      for (const node of graphNodes(body, field)) {
        graph.push(toRelationship(node));
      }
    } catch (error) {
      failures.push(
        error instanceof Error ? error.message : "Teamwork Graph failed",
      );
    }
  };
  for (const issue of issues.slice(0, 3)) {
    const issueId: string = issue.id ?? "";
    if (!issueId) continue;
    const ari = jiraWorkItemAri(graphCloudId, issueId);
    await runTraversal(
      TEAMWORK_GRAPH_HIERARCHY_QUERY,
      { id: ari },
      "vantiq_issueHierarchy",
      "hierarchy",
      (node) => ({
        id: `twg-hierarchy-${issue.key}-${asString(node.id)}`,
        fromType: "Jira issue",
        fromLabel: issue.key,
        fromUrl: issue.url,
        relation: "related work item (Teamwork Graph)",
        toType: "Jira issue",
        toLabel:
          [asString(node.key), asString(node.summary)]
            .filter(Boolean)
            .join(": ") || asString(node.id),
        ...(asString(node.webUrl) ? { toUrl: asString(node.webUrl) } : {}),
        source: "teamwork-graph",
      }),
    );
    await runTraversal(
      TEAMWORK_GRAPH_PULL_REQUESTS_QUERY,
      { id: ari },
      "vantiq_issuePullRequests",
      "pullRequests",
      (node) => ({
        id: `twg-pr-${issue.key}-${asString(node.id)}`,
        fromType: "Jira issue",
        fromLabel: issue.key,
        fromUrl: issue.url,
        relation: "linked pull request (Teamwork Graph)",
        toType: "Pull request",
        toLabel: asString(node.title, asString(node.id)),
        ...(asString(node.url) ? { toUrl: asString(node.url) } : {}),
        source: "teamwork-graph",
      }),
    );
    await runTraversal(
      TEAMWORK_GRAPH_GOALS_QUERY,
      { id: ari },
      "vantiq_issueGoals",
      "goals",
      (node) => ({
        id: `twg-goal-${issue.key}-${asString(node.id)}`,
        fromType: "Jira issue",
        fromLabel: issue.key,
        fromUrl: issue.url,
        relation: "contributes to goal (Teamwork Graph)",
        toType: "Goal",
        toLabel:
          [asString(node.key), asString(node.name)]
            .filter(Boolean)
            .join(": ") || asString(node.id),
        ...(asString(node.url) ? { toUrl: asString(node.url) } : {}),
        source: "teamwork-graph",
      }),
    );
  }
  for (const page of knowledge.slice(0, 3)) {
    const ari = confluencePageAri(graphCloudId, page.id ?? "");
    await runTraversal(
      TEAMWORK_GRAPH_CONTRIBUTORS_QUERY,
      { id: ari },
      "vantiq_pageContributors",
      "contributors",
      (node) => ({
        id: `twg-contributor-${page.id}-${asString(node.id)}`,
        fromType: "Confluence page",
        fromLabel: page.title,
        fromUrl: page.url,
        relation: "contributed to by (Teamwork Graph)",
        toType: "Person",
        toLabel:
          asString(node.name) ||
          asString(node.displayName) ||
          asString(node.id),
        source: "teamwork-graph",
      }),
    );
    await runTraversal(
      TEAMWORK_GRAPH_LINKED_PAGES_QUERY,
      { id: ari },
      "vantiq_pageLinkedPages",
      "linkedPages",
      (node) => ({
        id: `twg-linked-page-${page.id}-${asString(node.id)}`,
        fromType: "Confluence page",
        fromLabel: page.title,
        fromUrl: page.url,
        relation: "links to (Teamwork Graph)",
        toType: "Confluence page",
        toLabel: asString(node.title, asString(node.id)),
        ...(asString(node.webUrl) ? { toUrl: asString(node.webUrl) } : {}),
        source: "teamwork-graph",
      }),
    );
  }
  if (graph.length > 0) {
    return {
      source: "teamwork-graph",
      status: failures.length > 0 ? "partial" : "ok",
      message:
        "Connected organisational context from Teamwork Graph, plus " +
        "relationships from the retrieved Jira, Bitbucket and " +
        "Confluence records.",
      relationships: [...graph, ...base],
    };
  }
  return {
    source: "connected-context",
    status: failures.length > 0 ? "unavailable" : "partial",
    message:
      failures.length > 0
        ? "Teamwork Graph could not be read, so connected context is " +
          "assembled from Jira, Bitbucket and Confluence records. " +
          `Graph detail: ${failures[0]}`
        : traversalsAttempted === 0
          ? "Teamwork Graph was not queried because no linked issue " +
            "or knowledge page was available to traverse from, so " +
            "connected context is assembled from Jira, Bitbucket " +
            "and Confluence records."
          : "Teamwork Graph returned no relationships for this change " +
            "(scopes may not be granted yet), so connected context is " +
            "assembled from Jira, Bitbucket and Confluence records.",
    relationships: base,
  };
}

/** Critical files in this change, by the effective critical paths. */
export function criticalFilesFor(
  context: PullRequestContext,
  criticalPaths: string[],
): string[] {
  return [...new Set(context.changedFiles ?? [])].filter((file) =>
    criticalPaths.some((path) => matchesCriticalPath(file, path)),
  );
}

/**
 * Change detection against the stored snapshot.
 *
 * Reads the previous snapshot, diffs, then stores the current one,
 * overwriting it. Storage problems degrade to an unavailable summary;
 * they never fail the analysis and never invent a diff.
 */
async function detectChanges(
  identity: SnapshotIdentity,
  current: AnalysisSnapshot,
  ports: AnalysisPorts,
): Promise<ChangeSummary> {
  if (!ports.getSnapshot || !ports.setSnapshot) {
    return unavailableChangeSummary(
      "snapshot storage is not available in this context.",
    );
  }
  const key = snapshotStorageKey(identity);
  let previous: AnalysisSnapshot | undefined;
  try {
    previous = parseSnapshot(await ports.getSnapshot(key));
  } catch {
    return unavailableChangeSummary(
      "the previous snapshot could not be read from storage.",
    );
  }
  // A stored snapshot for a different pull request (key collision,
  // corrupted or hand-edited storage) must never be diffed against:
  // that invents replaced-issue and cleared-finding changes.
  if (
    previous &&
    (previous.workspace !== current.workspace ||
      previous.repository !== current.repository ||
      previous.pullRequestId !== current.pullRequestId)
  ) {
    previous = undefined;
  }
  const summary = previous
    ? comparedChangeSummary(previous, current)
    : firstAnalysisSummary();
  try {
    await ports.setSnapshot(key, current);
  } catch {
    return {
      ...summary,
      message:
        summary.message +
        " The new snapshot could not be stored, so the next analysis " +
        "may compare against an older snapshot.",
    };
  }
  return summary;
}

/** Structured reviewer answers derived from this analysis only. */
export function buildReviewerBrief(input: {
  issues: LinkedIssue[];
  findings: RiskFinding[];
  changes: ChangeSummary;
}): ReviewerBrief {
  const blockers: string[] = [];
  for (const issue of input.issues) {
    // A done issue with a stale blocked label/link blocks nothing;
    // R-02 already excludes it, the brief must agree.
    if (issue.blocked && issue.statusCategory !== "done") {
      blockers.push(
        `${issue.key} is blocked (status: ${issue.status}). ` +
          "Resolve the blocker or record why merging is still safe.",
      );
    }
  }
  for (const finding of input.findings) {
    if (finding.severity === "high" && !finding.id.startsWith("R-02")) {
      blockers.push(`${finding.summary} ${finding.recommendation}`);
    }
  }
  if (blockers.length === 0) {
    blockers.push(
      "Nothing in this analysis is blocking the pull request. No " +
        "linked issue is flagged blocked and there are no " +
        "high-severity findings.",
    );
  }
  const unresolvedIssues = input.issues
    .filter((issue) => issue.statusCategory !== "done")
    .map((issue) => ({
      key: issue.key,
      summary: issue.summary,
      status: issue.status,
      blocked: issue.blocked,
      url: issue.url,
    }));
  const nextInvestigations = [
    ...new Set(input.findings.map((finding) => finding.recommendation)),
  ];
  return {
    blockers,
    unresolvedIssues,
    evidence: input.findings.map((finding) => ({
      findingId: finding.id,
      summary: finding.summary,
      severity: finding.severity,
      confidence: `${finding.confidenceTier} (confidence ${finding.confidence})`,
      reason: finding.reason,
      evidence: finding.evidence.map((entry) => ({
        label: entry.label,
        url: entry.url,
      })),
      recommendation: finding.recommendation,
    })),
    changes: input.changes,
    nextInvestigations:
      nextInvestigations.length > 0
        ? nextInvestigations
        : [
            "No investigation is suggested by this analysis. There are " +
              "no findings to follow up.",
          ],
  };
}

/** Assemble the investigation report from one analysis. */
export function buildInvestigationReport(input: {
  context: PullRequestContext;
  issues: LinkedIssue[];
  findings: RiskFinding[];
  changes: ChangeSummary;
  brief: ReviewerBrief;
  criticalPaths: string[];
  analysedAt: string;
}): InvestigationReport {
  const { context, issues, findings, changes, brief } = input;
  const timeline: InvestigationReport["evidenceTimeline"] = [];
  const addEvent = (at: string | undefined, label: string, source: string) => {
    if (at && !Number.isNaN(Date.parse(at))) {
      timeline.push({ at, label, source });
    }
  };
  addEvent(context.createdAt, `Pull request created: ${context.title}`, "bitbucket");
  addEvent(context.updatedAt, "Pull request last updated", "bitbucket");
  for (const issue of issues) {
    addEvent(
      issue.updatedAt,
      `${issue.key} last updated (status: ${issue.status})`,
      "jira",
    );
  }
  if (changes.previousAnalysedAt) {
    addEvent(changes.previousAnalysedAt, "Previous VANTIQ analysis", "vantiq");
    for (const change of changes.changes) {
      addEvent(input.analysedAt, `Change since then: ${change.message}`, "vantiq");
    }
  }
  addEvent(input.analysedAt, "This VANTIQ analysis", "vantiq");
  timeline.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));

  const changedFiles = [...new Set(context.changedFiles ?? [])];
  const sensitivePaths = [
    ...new Set(input.criticalPaths.map(normaliseCriticalPath)),
  ]
    .filter(Boolean)
    .map((criticalPath) => ({
      criticalPath,
      files: changedFiles.filter((file) =>
        matchesCriticalPath(file, criticalPath),
      ),
    }))
    .filter((entry) => entry.files.length > 0);

  const unresolved = [
    ...brief.unresolvedIssues.map(
      (issue) =>
        `${issue.key} remains unresolved (status: ${issue.status}` +
        `${issue.blocked ? ", blocked" : ""}).`,
    ),
    ...findings.map(
      (finding) => `Finding ${finding.id} is open: ${finding.summary}`,
    ),
  ];

  return {
    pullRequestSummary: {
      id: context.id,
      title: context.title,
      state: context.state,
      sourceBranch: context.sourceBranch,
      url: context.url,
      analysedAt: input.analysedAt,
      linkedIssueKeys: issues.map((issue) => issue.key),
    },
    linkedIssues: issues.map((issue) => ({
      key: issue.key,
      summary: issue.summary,
      status: issue.status,
      statusCategory: issue.statusCategory,
      blocked: issue.blocked,
      priority: issue.priority,
      updatedAt: issue.updatedAt,
      url: issue.url,
    })),
    linkedIssuesMessage:
      issues.length > 0
        ? `${issues.length} linked Jira issue(s) read live.`
        : "No linked Jira issues were read for this change.",
    evidenceTimeline: timeline,
    evidenceTimelineMessage:
      timeline.length > 0
        ? "Events in time order, from record timestamps only."
        : "No timestamped evidence is available for this change.",
    filesAndSensitivePaths: {
      changedFiles,
      sensitivePaths,
      message:
        context.changedFiles === undefined
          ? "Changed files were not available, so sensitive paths " +
            "could not be checked."
          : changedFiles.length === 0
            ? "The pull request reports no changed files."
            : sensitivePaths.length > 0
              ? `${sensitivePaths.length} sensitive path area(s) affected.`
              : "No changed file matches a critical path.",
    },
    riskFindings: findings,
    riskFindingsMessage:
      findings.length > 0
        ? `${findings.length} risk finding(s), each with evidence, ` +
          "confidence tier and basis."
        : "No delivery-risk findings for this change.",
    recommendedNextActions: brief.nextInvestigations,
    reviewerDecisions: {
      decisions: [],
      unresolved,
      message:
        "No reviewer decisions are recorded by the analysis itself. " +
        "Decisions confirmed in the dashboard, such as a follow-up " +
        "created, a comment posted or a status moved, are shown there " +
        "as they happen. Everything listed as unresolved remains open.",
    },
    changes,
  };
}

/** Cap on Jira issues fetched per analysis, however many keys match. */
export const MAX_LINKED_ISSUES = 20;

async function runAnalysis(
  context: PullRequestContext,
  ports: AnalysisPorts,
  options: AnalysisOptions,
  identity: SnapshotIdentity,
  extraWarnings: string[] = [],
): Promise<AnalysisResult> {
  const correlation = extractIssueKeys(context);
  // A description mentioning hundreds of keys must not turn into
  // hundreds of sequential Jira calls and a timed-out analysis.
  const keysToFetch = correlation
    .slice(0, MAX_LINKED_ISSUES)
    .map((entry) => entry.key);
  const capWarnings =
    correlation.length > MAX_LINKED_ISSUES
      ? [
          `This pull request mentions ${correlation.length} issue keys; ` +
            `only the first ${MAX_LINKED_ISSUES} were checked against Jira.`,
        ]
      : [];
  const fetched = await fetchLinkedIssues(keysToFetch, ports, options.siteUrl);
  // Two mentioned keys can resolve to the same canonical issue (a
  // moved issue keeps its old key as a redirect); keep one copy so
  // briefs, nodes and counts do not double it.
  const issues = [
    ...new Map(fetched.issues.map((issue) => [issue.key, issue])).values(),
  ];
  const warnings = [...capWarnings, ...fetched.warnings];
  const derivedCriteria = options.acceptanceCriteria?.trim()
    ? undefined
    : issues
        .map((issue) => acceptanceCriteriaFromDescription(issue.description))
        .filter((criteria): criteria is string => Boolean(criteria))
        .join("\n");
  const effectiveOptions: AnalysisOptions = derivedCriteria
    ? { ...options, acceptanceCriteria: derivedCriteria }
    : options;
  const config = toConfig(effectiveOptions);
  const findings = analyze(context, issues, config);
  const knowledgeOutcome = await retrieveKnowledge(
    context,
    issues,
    ports,
    options,
  );
  const connectedContext = await mapRelationships(
    context,
    issues,
    knowledgeOutcome.knowledge,
    ports,
    options,
  );
  const snapshot = buildSnapshot({
    identity,
    issues,
    criticalFiles: criticalFilesFor(context, config.criticalPaths),
    findings,
    analysedAt: config.now,
  });
  const changes = await detectChanges(identity, snapshot, ports);
  const reviewerBrief = buildReviewerBrief({ issues, findings, changes });
  const report = buildInvestigationReport({
    context,
    issues,
    findings,
    changes,
    brief: reviewerBrief,
    criticalPaths: config.criticalPaths,
    analysedAt: config.now,
  });
  return {
    pullRequest: {
      id: context.id,
      title: context.title,
      url: context.url,
      state: context.state,
      sourceBranch: context.sourceBranch,
    },
    correlatedIssueKeys: correlation,
    issues,
    findings,
    ...knowledgeOutcome,
    connectedContext,
    changes,
    reviewerBrief,
    report,
    intelligence: buildIntelligence({ context, issues, findings, knowledge: knowledgeOutcome.knowledge, connectedContext, report }),
    warnings: [...extraWarnings, ...warnings],
  };
}

/**
 * Analyse one live Bitbucket pull request against live Jira issues.
 *
 * The pull request fetch itself is fatal (nothing to analyse without it);
 * commits and diffstat are best-effort and degrade to warnings.
 */
/** Pages followed per collection before truncation is reported. */
export const MAX_PAGES = 10;

export interface PagedOutcome {
  body: RawJson;
  pages: number;
  truncated: boolean;
}

/**
 * Follow Bitbucket pagination (`next` links) and merge `values`.
 *
 * Bounded at MAX_PAGES pages. When more pages remain, truncated is
 * true so the caller can warn honestly instead of silently analysing
 * a partial commit or file list. Each page call gets one 429 retry.
 */
export async function collectPagedValues(
  fetchPage: (pageUrl?: string) => Promise<RawJson>,
  maxPages: number = MAX_PAGES,
): Promise<PagedOutcome> {
  // A zero/negative/NaN cap must not silently return an empty,
  // untruncated collection that callers read as "no commits/files".
  const pageCap = Number.isFinite(maxPages)
    ? Math.max(1, Math.trunc(maxPages))
    : MAX_PAGES;
  const values: unknown[] = [];
  let pageUrl: string | undefined;
  let pages = 0;
  let truncated = false;
  let lastBody: RawJson = {};
  while (pages < pageCap) {
    const body = await withRateLimitRetry(() => fetchPage(pageUrl));
    lastBody = body;
    pages += 1;
    values.push(...asArray(body.values));
    const next = asString(body.next);
    if (!next) break;
    if (pages >= pageCap) {
      truncated = true;
      break;
    }
    pageUrl = next;
  }
  const size = typeof lastBody.size === "number" ? lastBody.size : undefined;
  if (size !== undefined && size > values.length) truncated = true;
  return {
    body: { ...lastBody, values, ...(size !== undefined ? { size } : {}) },
    pages,
    truncated,
  };
}

export async function analyzeLivePullRequest(
  input: { workspace: string; repository: string; pullRequestId: number },
  ports: AnalysisPorts,
  options: AnalysisOptions = {},
): Promise<AnalysisResult> {
  const { workspace, repository, pullRequestId } = input;
  let body: RawJson;
  try {
    body = await withRateLimitRetry(() =>
      ports.fetchPullRequest(workspace, repository, pullRequestId),
    );
  } catch (error) {
    if (isRateLimited(error)) {
      throw new Error(rateLimitMessage("Bitbucket", error));
    }
    throw error;
  }

  const warnings: string[] = [];
  let commitsBody: RawJson | undefined;
  try {
    const commits = await collectPagedValues((pageUrl) =>
      ports.fetchPullRequestCommits(
        workspace,
        repository,
        pullRequestId,
        pageUrl,
      ),
    );
    commitsBody = commits.body;
    if (commits.truncated) {
      warnings.push(
        `The pull request has more commits than the ${MAX_PAGES} pages ` +
          "VANTIQ reads, so issue keys mentioned only in later " +
          "commit messages were not checked.",
      );
    }
  } catch (error) {
    warnings.push(
      isRateLimited(error)
        ? rateLimitMessage("Bitbucket", error) +
            " Commit messages were not checked."
        : "Could not read the pull request commits, so issue keys " +
            "mentioned only in commit messages were not checked.",
    );
  }

  let diffstatBody: RawJson | undefined;
  try {
    const diffstat = await collectPagedValues((pageUrl) =>
      ports.fetchPullRequestDiffstat(
        workspace,
        repository,
        pullRequestId,
        pageUrl,
      ),
    );
    diffstatBody = diffstat.body;
    if (diffstat.truncated) {
      warnings.push(
        `The pull request changes more files than the ${MAX_PAGES} pages ` +
          "VANTIQ reads, so later changed files were not checked " +
          "against critical paths (R-06).",
      );
    }
  } catch (error) {
    warnings.push(
      isRateLimited(error)
        ? rateLimitMessage("Bitbucket", error) +
            " Changed files were not checked against critical paths (R-06)."
        : "Could not read the pull request diffstat, so changed files " +
            "were not checked against critical paths (R-06).",
    );
  }

  const context = normalisePullRequest(body, commitsBody, diffstatBody);
  return runAnalysis(
    context,
    ports,
    options,
    { workspace, repository, pullRequestId },
    warnings,
  );
}

/**
 * Analyse pull-request context the user supplied by hand (title,
 * description, branch, changed files) against live Jira issues.
 *
 * This is the Jira-only fallback path: it needs no Bitbucket
 * authorisation, so the app still does real work before the external
 * OAuth spike is proven, and for pull requests outside Bitbucket.
 * The synthetic id 0 and empty URL mark it as user-supplied, not fetched.
 */
export async function analyzeSuppliedContext(
  input: {
    title: string;
    description?: string;
    sourceBranch?: string;
    changedFiles?: string[];
    url?: string;
  },
  ports: AnalysisPorts,
  options: AnalysisOptions = {},
): Promise<AnalysisResult> {
  const context: PullRequestContext = {
    id: 0,
    title: input.title,
    description: input.description ?? "",
    sourceBranch: input.sourceBranch ?? "",
    author: "",
    state: "SUPPLIED",
    url: input.url ?? "",
    commits: [],
    ...(input.changedFiles ? { changedFiles: input.changedFiles } : {}),
  };
  return runAnalysis(context, ports, options, {
    workspace: "supplied-context",
    repository: "supplied-context",
    pullRequestId: 0,
    discriminator: hashDiscriminator(
      `${input.title}\n${input.sourceBranch ?? ""}`,
    ),
  });
}

/** Parse a comma/newline separated critical-paths input from UI/agent. */
export function parseCriticalPaths(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((entry) => asString(entry).trim()).filter(Boolean);
  }
  if (typeof raw !== "string") return [];
  return raw
    .split(/[\n,]/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/**
 * Findings reach the write paths from UI payloads, so severity and
 * confidence are re-validated before they are written into Jira text
 * instead of trusting the cast.
 */
function safeSeverity(value: unknown): string {
  return value === "high" || value === "medium" || value === "low" || value === "info"
    ? value
    : "info";
}

function safeConfidence(value: unknown): string {
  return value === "high" || value === "medium" || value === "low"
    ? value
    : "low";
}

/** Truncate to Jira's summary limit without splitting a surrogate pair. */
function truncateSummary(text: string): string {
  const sliced = text.slice(0, 250);
  const lastCode = sliced.charCodeAt(sliced.length - 1);
  return lastCode >= 0xd800 && lastCode <= 0xdbff
    ? sliced.slice(0, -1)
    : sliced;
}

/**
 * Build the follow-up request from findings.
 *
 * Human confirmation is structural, not a prompt instruction: the caller
 * must pass the literal `true`, which only the UI confirm step does.
 * There is no agent/MCP action that creates issues.
 */
export function buildFollowUpRequest(input: {
  projectKey: string;
  issueType?: string;
  pullRequestTitle: string;
  pullRequestUrl?: string;
  findings: RiskFinding[];
  userConfirmed: true;
  /** Human-edited summary from the preview. Blank keeps the default. */
  summaryOverride?: string;
  /** Human-edited description from the preview. Blank keeps default. */
  descriptionOverride?: string;
}): CreateFollowUpRequest {
  const lines = input.findings.map(
    (finding) =>
      `- [${safeSeverity(finding.severity)}] ${finding.summary} ${finding.recommendation}`,
  );
  const defaultDescription = [
    "Delivery-risk findings from VANTIQ that a human confirmed " +
      "for follow-up:",
    ...lines,
    ...(input.pullRequestUrl
      ? [`Pull request: ${input.pullRequestUrl}`]
      : []),
  ].join("\n");
  return {
    projectKey: input.projectKey.trim(),
    issueType: input.issueType?.trim() || "Task",
    summary: truncateSummary(
      input.summaryOverride?.trim() ||
        `VANTIQ follow-up: ${input.pullRequestTitle}`,
    ),
    description:
      input.descriptionOverride?.trim() || defaultDescription,
    sourceFindingIds: input.findings.map((finding) => finding.id),
    userConfirmed: input.userConfirmed,
  };
}

/* ------------------------------------------------------------------ */
/* Dashboard intelligence summary (live data only, nothing stored)     */
/* ------------------------------------------------------------------ */

export interface ProjectIntelligence {
  projectKey: string;
  sampledIssues: number;
  open: number;
  done: number;
  blocked: number;
  stale: number;
  byStatus: Array<{ status: string; count: number }>;
  attention: Array<{
    key: string;
    summary: string;
    status: string;
    url: string;
    reasons: string[];
  }>;
  message: string;
}

/** Summarise a Jira search response into project risk counts. */
export function summariseProjectIssues(
  projectKey: string,
  body: RawJson,
  options: AnalysisOptions = {},
): ProjectIntelligence {
  const staleDays = parseStaleDays(options.staleDays);
  const parsedNow = Date.parse(options.now ?? "");
  const now = Number.isNaN(parsedNow) ? Date.now() : parsedNow;
  const issues = asArray(body.issues).map((issue) =>
    normaliseJiraIssue(asRecord(issue), options.siteUrl),
  );
  const byStatusMap = new Map<string, number>();
  let open = 0;
  let done = 0;
  let blocked = 0;
  let stale = 0;
  const attention: ProjectIntelligence["attention"] = [];
  for (const issue of issues) {
    byStatusMap.set(issue.status, (byStatusMap.get(issue.status) ?? 0) + 1);
    if (issue.statusCategory === "done") done += 1;
    else open += 1;
    const reasons: string[] = [];
    if (issue.blocked && issue.statusCategory !== "done") {
      blocked += 1;
      reasons.push("blocked");
    }
    const ageDays = (now - Date.parse(issue.updatedAt)) / 86_400_000;
    if (issue.statusCategory !== "done" && ageDays > staleDays) {
      stale += 1;
      reasons.push(`stale over ${staleDays} days`);
    }
    if (reasons.length > 0 && attention.length < 10) {
      attention.push({
        key: issue.key,
        summary: issue.summary,
        status: issue.status,
        url: issue.url,
        reasons,
      });
    }
  }
  return {
    projectKey,
    sampledIssues: issues.length,
    open,
    done,
    blocked,
    stale,
    byStatus: [...byStatusMap.entries()]
      .map(([status, count]) => ({ status, count }))
      .sort((a, b) => b.count - a.count),
    attention,
    message:
      `Live summary of the ${issues.length} most recently updated ` +
      `issue(s) in ${projectKey}. Nothing is stored.`,
  };
}

/** Fetch and summarise one project's live risk picture. */
export async function fetchProjectIntelligence(
  projectKey: string,
  ports: AnalysisPorts,
  options: AnalysisOptions = {},
): Promise<ProjectIntelligence> {
  if (!ports.searchJiraIssues) {
    throw new Error("Project summary is not available in this context.");
  }
  // Validate rather than strip: silently turning "ABC DEF" into
  // "ABCDEF" summarises the wrong project. The strict shape also
  // keeps the JQL below injection-proof.
  const safeKey = projectKey.trim();
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(safeKey)) {
    throw new Error("A valid project key is required.");
  }
  let body: RawJson;
  try {
    body = await withRateLimitRetry(() =>
      ports.searchJiraIssues!(`project = "${safeKey}" ORDER BY updated DESC`),
    );
  } catch (error) {
    if (isRateLimited(error)) {
      throw new Error(rateLimitMessage("Jira", error));
    }
    throw error;
  }
  return summariseProjectIssues(safeKey, body, options);
}

export interface SessionSummary {
  analyses: number;
  findings: number;
  bySeverity: Record<string, number>;
  byRule: Record<string, number>;
}

/** Session-only dashboard counts. Analyses are never stored. */
export function summariseSessionAnalyses(
  results: Array<{ findings: RiskFinding[] }>,
): SessionSummary {
  const bySeverity: Record<string, number> = {};
  const byRule: Record<string, number> = {};
  let findings = 0;
  for (const result of results) {
    for (const finding of result.findings) {
      findings += 1;
      bySeverity[finding.severity] =
        (bySeverity[finding.severity] ?? 0) + 1;
      const rule = finding.id.split(":")[0] ?? finding.id;
      byRule[rule] = (byRule[rule] ?? 0) + 1;
    }
  }
  return { analyses: results.length, findings, bySeverity, byRule };
}

/* ------------------------------------------------------------------ */
/* Help resolve: human-confirmed Jira actions                          */
/*                                                                     */
/* Every write below requires the literal userConfirmed: true from an  */
/* explicit UI confirm step and runs as the user. None of these are    */
/* Rovo or MCP actions, so an agent cannot perform them.               */
/* ------------------------------------------------------------------ */

/** Comment text listing findings on a linked issue. */
export function buildFindingsComment(input: {
  pullRequestTitle: string;
  pullRequestUrl?: string;
  findings: RiskFinding[];
}): string {
  const lines = input.findings.map(
    (finding) =>
      `- [${safeSeverity(finding.severity)}, confidence ${safeConfidence(finding.confidence)}] ` +
      `${finding.summary} ${finding.recommendation}`,
  );
  return [
    "VANTIQ delivery-risk findings, added after human confirmation:",
    `Change: ${input.pullRequestTitle}`,
    ...lines,
    ...(input.pullRequestUrl
      ? [`Pull request: ${input.pullRequestUrl}`]
      : []),
    "Findings flag missing context for a reviewer. They do not claim " +
      "the change is unsafe.",
  ].join("\n");
}

export interface JiraTransition {
  id: string;
  name: string;
  toStatus: string;
  toCategory: IssueStatusCategory;
}

/** Normalise a Jira transitions response. */
export function normaliseTransitions(body: RawJson): JiraTransition[] {
  return asArray(body.transitions).flatMap((transition) => {
    const record = asRecord(transition);
    const to = asRecord(record.to);
    if (typeof record.id !== "string" && typeof record.id !== "number") {
      return [];
    }
    return [
      {
        id: String(record.id),
        name: asString(record.name),
        toStatus: asString(to.name),
        toCategory: normaliseStatusCategory(
          asRecord(to.statusCategory).key,
        ),
      },
    ];
  });
}

/**
 * Choose a sensible forward transition: into an in-progress status.
 * VANTIQ never moves an issue to Done on a reviewer's behalf;
 * unresolved risk is a reason to start work, not to close it.
 */
export function chooseInProgressTransition(
  transitions: JiraTransition[],
): JiraTransition | undefined {
  return (
    transitions.find(
      (transition) =>
        transition.toCategory === "in-progress" &&
        /progress|start|doing/i.test(
          `${transition.name} ${transition.toStatus}`,
        ),
    ) ??
    transitions.find(
      (transition) => transition.toCategory === "in-progress",
    )
  );
}

function requireConfirmation(userConfirmed: unknown): void {
  if (userConfirmed !== true) {
    throw new Error(
      "This action requires explicit human confirmation in the UI.",
    );
  }
}

export async function addFindingsComment(
  input: {
    issueKey: string;
    pullRequestTitle: string;
    pullRequestUrl?: string;
    findings: RiskFinding[];
    userConfirmed: true;
  },
  ports: AnalysisPorts,
): Promise<{ issueKey: string }> {
  requireConfirmation(input.userConfirmed);
  if (!ports.addJiraComment) {
    throw new Error("Adding comments is not available in this context.");
  }
  if (input.findings.length === 0) {
    throw new Error("No findings were supplied for the comment.");
  }
  await ports.addJiraComment(
    input.issueKey,
    buildFindingsComment(input),
  );
  return { issueKey: input.issueKey };
}

export async function transitionIssueToInProgress(
  input: { issueKey: string; userConfirmed: true },
  ports: AnalysisPorts,
): Promise<{ issueKey: string; transition: JiraTransition }> {
  requireConfirmation(input.userConfirmed);
  if (!ports.fetchJiraTransitions || !ports.transitionJiraIssue) {
    throw new Error("Transitions are not available in this context.");
  }
  const transitions = normaliseTransitions(
    await ports.fetchJiraTransitions(input.issueKey),
  );
  const chosen = chooseInProgressTransition(transitions);
  if (!chosen) {
    throw new Error(
      `No in-progress transition is available for ${input.issueKey} ` +
        "from its current status.",
    );
  }
  await ports.transitionJiraIssue(input.issueKey, chosen.id);
  return { issueKey: input.issueKey, transition: chosen };
}

export async function linkFollowUpToIssues(
  input: {
    followUpKey: string;
    issueKeys: string[];
    userConfirmed: true;
  },
  ports: AnalysisPorts,
): Promise<{ followUpKey: string; linkedIssueKeys: string[] }> {
  requireConfirmation(input.userConfirmed);
  if (!ports.linkJiraIssues) {
    throw new Error("Issue linking is not available in this context.");
  }
  const followUpKey = input.followUpKey.trim();
  const targets = [
    ...new Set(input.issueKeys.map((key) => key.trim())),
  ]
    .filter((key) => key && key !== followUpKey)
    .slice(0, 10);
  if (targets.length === 0) {
    throw new Error("No original issue keys were supplied to link.");
  }
  const linked: string[] = [];
  for (const target of targets) {
    try {
      // "Relates" is the standard Jira link type name. If a site renamed
      // or removed it, Jira returns an error and nothing is hidden.
      await ports.linkJiraIssues(followUpKey, target, "Relates");
      linked.push(target);
    } catch (error) {
      // Report partial progress: retrying the whole batch would try
      // to re-create links that already exist.
      const detail = error instanceof Error ? error.message : "link failed";
      throw new Error(
        linked.length > 0
          ? `Linked ${followUpKey} to ${linked.join(", ")}, then ` +
              `linking ${target} failed: ${detail}. Retry only the ` +
              "remaining issue keys."
          : `Linking ${followUpKey} to ${target} failed: ${detail}`,
      );
    }
  }
  return { followUpKey, linkedIssueKeys: linked };
}

/* ------------------------------------------------------------------ */
/* Audit log of confirmed actions (FR-08)                              */
/*                                                                     */
/* Every human-confirmed write appends one bounded entry to Forge     */
/* storage: action, timestamp, confirming account id, issue keys and  */
/* finding ids. No summaries, descriptions or file contents. Only     */
/* the latest AUDIT_LOG_LIMIT entries are kept. See PRIVACY.md.       */
/* ------------------------------------------------------------------ */

export const AUDIT_LOG_LIMIT = 50;

export interface AuditEntry {
  id: string;
  at: string;
  action:
    | "create-follow-up"
    | "comment-findings"
    | "transition-issue"
    | "link-follow-up";
  /** Atlassian account id of the human who confirmed, when known. */
  actorAccountId?: string;
  issueKeys: string[];
  findingIds: string[];
  outcome: string;
}

const AUDIT_ACTIONS = new Set([
  "create-follow-up",
  "comment-findings",
  "transition-issue",
  "link-follow-up",
]);

/** Validate stored audit entries, dropping anything malformed. */
export function normaliseAuditLog(raw: unknown): AuditEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry) => asRecord(entry))
    .filter(
      (entry) =>
        typeof entry.id === "string" &&
        entry.id !== "" &&
        typeof entry.at === "string" &&
        !Number.isNaN(Date.parse(entry.at)) &&
        typeof entry.action === "string" &&
        AUDIT_ACTIONS.has(entry.action) &&
        typeof entry.outcome === "string" &&
        entry.outcome !== "",
    )
    .map((entry) => ({
      id: entry.id as string,
      at: entry.at as string,
      action: entry.action as AuditEntry["action"],
      ...(typeof entry.actorAccountId === "string"
        ? { actorAccountId: entry.actorAccountId }
        : {}),
      issueKeys: asArray(entry.issueKeys).filter(
        (key): key is string => typeof key === "string",
      ),
      findingIds: asArray(entry.findingIds).filter(
        (id): id is string => typeof id === "string",
      ),
      outcome: entry.outcome as string,
    }))
    .slice(0, AUDIT_LOG_LIMIT);
}

/** Append one entry, newest first, bounded. Never throws. */
export async function recordAuditEntry(
  ports: AnalysisPorts,
  entry: Omit<AuditEntry, "id" | "at"> & { at?: string },
): Promise<boolean> {
  if (!ports.getAuditLog || !ports.setAuditLog) return false;
  try {
    const existing = normaliseAuditLog(await ports.getAuditLog());
    const at = entry.at ?? new Date().toISOString();
    const full: AuditEntry = {
      ...entry,
      at,
      id: `${at}-${entry.action}-${hashDiscriminator(
        [
          entry.actorAccountId ?? "",
          entry.issueKeys.join(","),
          entry.findingIds.join(","),
          entry.outcome,
          String(existing.length),
        ].join("\n"),
      )}`,
    };
    await ports.setAuditLog(
      [full, ...existing].slice(0, AUDIT_LOG_LIMIT),
    );
    return true;
  } catch {
    // Auditing must never undo or block the confirmed Jira action.
    return false;
  }
}

/** Read the audit log, newest first. Empty when unavailable. */
export async function listAuditLog(
  ports: AnalysisPorts,
): Promise<AuditEntry[]> {
  if (!ports.getAuditLog) return [];
  try {
    return normaliseAuditLog(await ports.getAuditLog());
  } catch {
    return [];
  }
}

/* ------------------------------------------------------------------ */
/* Bitbucket workspace and repository selectors                        */
/* ------------------------------------------------------------------ */

export interface BitbucketChoice {
  slug: string;
  name: string;
}

/**
 * Normalise a Bitbucket workspaces list response.
 *
 * The live endpoint is GET /2.0/user/workspaces, which returns
 * workspace-access entries shaped { workspace: { slug, name },
 * administrator }. The older /2.0/workspaces path is not a list
 * endpoint. When the OAuth consumer lacks workspace-membership read,
 * the backend falls back to GET /2.0/repositories?role=member, whose
 * repository entries also nest { workspace: { slug, name } }, so
 * workspaces are derived and de-duplicated from those. Flat
 * { slug, name } entries are still accepted.
 */
export function normaliseWorkspaces(body: RawJson): BitbucketChoice[] {
  const seen = new Set<string>();
  const choices: BitbucketChoice[] = [];
  for (const raw of asArray(body.values)) {
    const entry = asRecord(raw);
    const nested = asRecord(entry.workspace);
    const slug = asString(nested.slug) || asString(entry.slug);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    choices.push({
      slug,
      name: asString(nested.name) || asString(entry.name, slug),
    });
  }
  return choices;
}

/** Normalise a Bitbucket repositories list response. */
export function normaliseRepositories(body: RawJson): BitbucketChoice[] {
  const seen = new Set<string>();
  const choices: BitbucketChoice[] = [];
  for (const raw of asArray(body.values)) {
    const entry = asRecord(raw);
    const slug = asString(entry.slug);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    choices.push({ slug, name: asString(entry.name).trim() || slug });
  }
  return choices;
}

export async function listBitbucketWorkspaces(
  ports: AnalysisPorts,
): Promise<BitbucketChoice[]> {
  if (!ports.fetchBitbucketWorkspaces) {
    throw new Error("Workspace listing is not available in this context.");
  }
  try {
    return normaliseWorkspaces(
      await withRateLimitRetry(() => ports.fetchBitbucketWorkspaces!()),
    );
  } catch (error) {
    if (isRateLimited(error)) {
      throw new Error(rateLimitMessage("Bitbucket", error));
    }
    throw error;
  }
}

export async function listBitbucketRepositories(
  workspace: string,
  ports: AnalysisPorts,
): Promise<BitbucketChoice[]> {
  if (!ports.fetchBitbucketRepositories) {
    throw new Error("Repository listing is not available in this context.");
  }
  try {
    return normaliseRepositories(
      await withRateLimitRetry(() =>
        ports.fetchBitbucketRepositories!(workspace),
      ),
    );
  } catch (error) {
    if (isRateLimited(error)) {
      throw new Error(rateLimitMessage("Bitbucket", error));
    }
    throw error;
  }
}

/**
 * Plain-text investigation report, for Rovo and MCP action responses.
 *
 * Structured in the same sections as the dashboard report, with the
 * reviewer questions answered from the analysis data only. The agent
 * prompt directs it to answer from these sections, not invent.
 */
export function summariseResult(result: AnalysisResult): string {
  const report = result.report;
  const brief = result.reviewerBrief;
  const lines: string[] = [];
  lines.push("VANTIQ Incident Room investigation report");
  lines.push("");
  lines.push("Pull request summary");
  lines.push(
    report.pullRequestSummary.id > 0
      ? `Pull request #${report.pullRequestSummary.id}: ${report.pullRequestSummary.title}`
      : `Supplied context: ${report.pullRequestSummary.title}`,
  );
  lines.push(
    `State: ${report.pullRequestSummary.state}. Branch: ` +
      `${report.pullRequestSummary.sourceBranch || "not supplied"}. ` +
      `Analysed at ${report.pullRequestSummary.analysedAt}.`,
  );
  lines.push("");
  lines.push("Linked Jira issues and current states");
  if (report.linkedIssues.length === 0) {
    lines.push(report.linkedIssuesMessage);
  } else {
    for (const issue of report.linkedIssues) {
      lines.push(
        `- ${issue.key}: ${issue.summary} Status: ${issue.status}` +
          `${issue.blocked ? " (blocked)" : ""}. Priority: ` +
          `${issue.priority}. Last updated ${issue.updatedAt || "unknown"}. ${issue.url}`,
      );
    }
  }
  lines.push("");
  lines.push("What is blocking this pull request");
  for (const blocker of brief.blockers) lines.push(`- ${blocker}`);
  lines.push("");
  lines.push("Linked issues that remain unresolved");
  if (brief.unresolvedIssues.length === 0) {
    lines.push("None. Every linked issue is done, or none are linked.");
  } else {
    for (const issue of brief.unresolvedIssues) {
      lines.push(
        `- ${issue.key}: ${issue.summary} (${issue.status}` +
          `${issue.blocked ? ", blocked" : ""})`,
      );
    }
  }
  lines.push("");
  lines.push("Evidence timeline");
  if (report.evidenceTimeline.length === 0) {
    lines.push(report.evidenceTimelineMessage);
  } else {
    for (const event of report.evidenceTimeline) {
      lines.push(`- ${event.at} [${event.source}] ${event.label}`);
    }
  }
  lines.push("");
  lines.push("Files and sensitive paths affected");
  lines.push(report.filesAndSensitivePaths.message);
  for (const entry of report.filesAndSensitivePaths.sensitivePaths) {
    lines.push(`- ${entry.criticalPath}: ${entry.files.join(", ")}`);
  }
  if (report.filesAndSensitivePaths.changedFiles.length > 0) {
    lines.push(
      `Changed files: ${report.filesAndSensitivePaths.changedFiles.join(", ")}`,
    );
  }
  lines.push("");
  lines.push("Risk findings with explanations");
  if (result.findings.length === 0) {
    lines.push(report.riskFindingsMessage);
  } else {
    for (const finding of result.findings) {
      lines.push(
        `- ${finding.id} [severity ${finding.severity}, confidence ` +
          `${finding.confidenceTier}] ${finding.summary}`,
      );
      lines.push(`  Why: ${finding.reason}`);
      lines.push(
        `  Confidence basis (${finding.confidenceTier}): ` +
          finding.confidenceBasis.join("; ") +
          ".",
      );
      lines.push(
        "  Evidence: " +
          finding.evidence
            .map((entry) => `${entry.label} (${entry.url})`)
            .join("; "),
      );
      lines.push(`  Recommendation: ${finding.recommendation}`);
    }
  }
  lines.push("");
  lines.push("What changed since the last analysis");
  lines.push(result.changes.message);
  for (const change of result.changes.changes) {
    lines.push(`- ${change.message}`);
  }
  lines.push("");
  lines.push("Recommended next actions");
  for (const action of report.recommendedNextActions) {
    lines.push(`- ${action}`);
  }
  lines.push("");
  lines.push("Reviewer decisions and resolution status");
  lines.push(report.reviewerDecisions.message);
  if (report.reviewerDecisions.unresolved.length === 0) {
    lines.push("Nothing remains unresolved in this analysis.");
  } else {
    for (const item of report.reviewerDecisions.unresolved) {
      lines.push(`- Unresolved: ${item}`);
    }
  }
  lines.push("");
  lines.push("Related Confluence knowledge");
  if (result.knowledge.length > 0) {
    for (const page of result.knowledge) {
      lines.push(
        `- ${page.title}` +
          (page.spaceName ? ` (${page.spaceName})` : "") +
          `: ${page.url}`,
      );
    }
  } else {
    lines.push(result.knowledgeMessage);
  }
  lines.push(
    `Connected context (${result.connectedContext.source}): ` +
      `${result.connectedContext.relationships.length} relationship(s). ` +
      result.connectedContext.message,
  );
  lines.push("");
  lines.push(`Merge Readiness Score: ${result.intelligence.mergeReadiness.score}/100 (${result.intelligence.mergeReadiness.label})`);
  for (const factor of result.intelligence.mergeReadiness.factors) lines.push(`- ${factor.points} ${factor.label}`);
  lines.push(`Blast Radius Map (${result.intelligence.blastRadius.level}): ${result.intelligence.blastRadius.summary}`);
  for (const edge of result.intelligence.blastRadius.edges) lines.push(`- ${edge.from} ${edge.relation} ${edge.to}`);
  lines.push("Risk Timeline Replay");
  for (const event of result.intelligence.timelineReplay) lines.push(`- Step ${event.step} ${event.at} [${event.kind}] ${event.label}`);
  lines.push("Smart Reviewer Routing");
  for (const route of result.intelligence.reviewerRouting) lines.push(`- ${route.priority}: ${route.role}. ${route.reason} (${route.evidence})`);
  for (const warning of result.warnings) {
    lines.push(`Warning: ${warning}`);
  }
  return lines.join("\n");
}
