/**
 * ContextGuard Forge service layer.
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
  CreateFollowUpRequest,
  IssueStatusCategory,
  LinkedIssue,
  PullRequestContext,
  RiskFinding,
} from "../contracts";
import { extractIssueKeys, type CorrelatedIssueKey } from "../correlation";
import { analyze } from "../rules";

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
  /** GET the commits on a pull request (first page is enough). */
  fetchPullRequestCommits(
    workspace: string,
    repository: string,
    pullRequestId: number,
  ): Promise<RawJson>;
  /** GET the diffstat for a pull request (changed files). */
  fetchPullRequestDiffstat(
    workspace: string,
    repository: string,
    pullRequestId: number,
  ): Promise<RawJson>;
  /** Create a Jira issue. Only ever called after human confirmation. */
  createJiraIssue(request: CreateFollowUpRequest): Promise<RawJson>;
}

/** Error carrying an HTTP status from an upstream Atlassian API. */
export class UpstreamError extends Error {
  readonly status: number;

  constructor(source: string, status: number, detail: string) {
    super(`${source} returned ${status}: ${detail}`);
    this.name = "UpstreamError";
    this.status = status;
  }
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
export function isBlockedIssue(fields: RawJson): boolean {
  const statusName = asString(asRecord(fields.status).name);
  if (/blocked/i.test(statusName)) return true;

  const labels = asArray(fields.labels).map((label) => asString(label));
  if (labels.some((label) => label.toLowerCase() === "blocked")) return true;

  return asArray(fields.issuelinks).some((link) => {
    const record = asRecord(link);
    const inwardLabel = asString(asRecord(record.type).inward);
    return (
      record.inwardIssue !== undefined && /blocked by/i.test(inwardLabel)
    );
  });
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
  const walk = (node: unknown): void => {
    if (typeof node !== "object" || node === null) return;
    const record = node as RawJson;
    if (typeof record.text === "string") {
      parts.push(record.text);
    }
    for (const child of asArray(record.content)) {
      walk(child);
    }
    // Keep block boundaries so "Acceptance criteria:" stays findable
    // and terms from adjacent blocks do not fuse into one word.
    if (record.type === "paragraph" || record.type === "listItem") {
      parts.push("\n");
    }
  };
  walk(value);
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
  const origin = siteUrl ? siteUrl.replace(/\/$/, "") : "";
  return `${origin}/browse/${key}`;
}

export function normaliseJiraIssue(
  body: RawJson,
  siteUrl?: string,
): LinkedIssue {
  const fields = asRecord(body.fields);
  const key = asString(body.key, "UNKNOWN-0");
  const status = asRecord(fields.status);
  const description = extractDescriptionText(fields.description);
  return {
    key,
    summary: asString(fields.summary, "(no summary)"),
    status: asString(status.name, "Unknown"),
    statusCategory: normaliseStatusCategory(
      asRecord(status.statusCategory).key,
    ),
    priority: asString(asRecord(fields.priority).name, "None"),
    blocked: isBlockedIssue(fields),
    url: browseIssueUrl(key, siteUrl),
    updatedAt: asString(fields.updated, new Date(0).toISOString()),
    ...(description ? { description } : {}),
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
  if (diffstatBody !== undefined) {
    changedFiles = asArray(diffstatBody.values).flatMap((entry) => {
      const record = asRecord(entry);
      // Prefer the new path; fall back to the old path for deletions.
      const path =
        asString(asRecord(record.new).path) ||
        asString(asRecord(record.old).path);
      return path ? [path] : [];
    });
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
  /** Non-fatal problems, e.g. a linked issue the user cannot see. */
  warnings: string[];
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
    now: options.now ?? new Date().toISOString(),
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
      const body = await ports.fetchJiraIssue(key);
      issues.push(normaliseJiraIssue(body, siteUrl));
    } catch (error) {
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

async function runAnalysis(
  context: PullRequestContext,
  ports: AnalysisPorts,
  options: AnalysisOptions,
  extraWarnings: string[] = [],
): Promise<AnalysisResult> {
  const correlation = extractIssueKeys(context);
  const { issues, warnings } = await fetchLinkedIssues(
    correlation.map((entry) => entry.key),
    ports,
    options.siteUrl,
  );
  // R-04 criteria: caller-supplied text wins. Otherwise derive from the
  // linked issues' descriptions, so the rule works in the UI/agent paths
  // that never ask for criteria.
  const derivedCriteria = options.acceptanceCriteria
    ? undefined
    : issues
        .map((issue) => acceptanceCriteriaFromDescription(issue.description))
        .filter((criteria): criteria is string => Boolean(criteria))
        .join("\n");
  const effectiveOptions: AnalysisOptions = derivedCriteria
    ? { ...options, acceptanceCriteria: derivedCriteria }
    : options;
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
    findings: analyze(context, issues, toConfig(effectiveOptions)),
    warnings: [...extraWarnings, ...warnings],
  };
}

/**
 * Analyse one live Bitbucket pull request against live Jira issues.
 *
 * The pull request fetch itself is fatal (nothing to analyse without it);
 * commits and diffstat are best-effort and degrade to warnings.
 */
export async function analyzeLivePullRequest(
  input: { workspace: string; repository: string; pullRequestId: number },
  ports: AnalysisPorts,
  options: AnalysisOptions = {},
): Promise<AnalysisResult> {
  const { workspace, repository, pullRequestId } = input;
  const body = await ports.fetchPullRequest(
    workspace,
    repository,
    pullRequestId,
  );

  const warnings: string[] = [];
  let commitsBody: RawJson | undefined;
  try {
    commitsBody = await ports.fetchPullRequestCommits(
      workspace,
      repository,
      pullRequestId,
    );
  } catch {
    warnings.push(
      "Could not read the pull request commits, so issue keys mentioned " +
        "only in commit messages were not checked.",
    );
  }

  let diffstatBody: RawJson | undefined;
  try {
    diffstatBody = await ports.fetchPullRequestDiffstat(
      workspace,
      repository,
      pullRequestId,
    );
  } catch {
    warnings.push(
      "Could not read the pull request diffstat, so changed files were " +
        "not checked against critical paths (R-06).",
    );
  }

  const context = normalisePullRequest(body, commitsBody, diffstatBody);
  return runAnalysis(context, ports, options, warnings);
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
  return runAnalysis(context, ports, options);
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
}): CreateFollowUpRequest {
  const lines = input.findings.map(
    (finding) =>
      `- [${finding.severity}] ${finding.summary} ${finding.recommendation}`,
  );
  return {
    projectKey: input.projectKey,
    issueType: input.issueType ?? "Task",
    summary: `ContextGuard follow-up: ${input.pullRequestTitle}`.slice(0, 250),
    description: [
      "Delivery-risk findings from ContextGuard that a human confirmed " +
        "for follow-up:",
      ...lines,
      ...(input.pullRequestUrl
        ? [`Pull request: ${input.pullRequestUrl}`]
        : []),
    ].join("\n"),
    sourceFindingIds: input.findings.map((finding) => finding.id),
    userConfirmed: input.userConfirmed,
  };
}

/** Plain-text rendering of a result, for Rovo/MCP action responses. */
export function summariseResult(result: AnalysisResult): string {
  const header =
    result.pullRequest.id > 0
      ? `Pull request #${result.pullRequest.id}: ${result.pullRequest.title}`
      : `Supplied context: ${result.pullRequest.title}`;
  const lines = [header];
  if (result.correlatedIssueKeys.length === 0) {
    lines.push("No Jira issue keys were found in the pull request.");
  } else {
    lines.push(
      `Linked Jira issues: ${result.correlatedIssueKeys
        .map((entry) => entry.key)
        .join(", ")}.`,
    );
  }
  if (result.findings.length === 0) {
    lines.push("No delivery-risk findings.");
  } else {
    lines.push(`${result.findings.length} finding(s):`);
    for (const finding of result.findings) {
      lines.push(
        `- [${finding.severity}] ${finding.summary} ` +
          `Recommendation: ${finding.recommendation}`,
      );
    }
  }
  for (const warning of result.warnings) {
    lines.push(`Warning: ${warning}`);
  }
  return lines.join("\n");
}
