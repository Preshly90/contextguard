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

/* ------------------------------------------------------------------ */
/* ContextGuard intelligence engine                                    */
/*                                                                     */
/* Atlassian ecosystem (Jira, Bitbucket, Confluence) feeds three       */
/* engine stages: context retrieval, relationship mapping and risk     */
/* analysis. The capability blocks built on it are the risk engine,    */
/* the Rovo agent, the MCP tools and Teamwork Graph connected context, */
/* presented on the ContextGuard dashboard (the Jira global page).     */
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
  return term.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/** CQL for related Confluence knowledge. Pages and blog posts only. */
export function buildConfluenceCql(terms: string[]): string {
  const clauses = terms.flatMap((term) => [
    `text ~ "${escapeCqlTerm(term)}"`,
    `title ~ "${escapeCqlTerm(term)}"`,
  ]);
  return `type in (page, blogpost) AND (${clauses.join(" OR ")}) ORDER BY lastModified DESC`;
}

function stripHtml(value: string): string {
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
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
    const id = asString(content.id);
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
      url: webui
        ? webui.startsWith("http")
          ? webui
          : `${origin}/wiki${webui.startsWith("/") ? "" : "/"}${webui}`
        : `${origin}/wiki/pages/viewpage.action?pageId=${id}`,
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
    const body = await ports.searchConfluence(buildConfluenceCql(terms));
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
 * Teamwork Graph curated query for one Jira work item: hierarchy
 * (parent, child, blocking, blocked-by, linked), linked external pull
 * requests, and linked goals. Curated fields need no registration.
 * Operation names must match the [company]_[operation] shape.
 */
export const TEAMWORK_GRAPH_ISSUE_QUERY = `
query contextguard_issueGraph($id: ID!) {
  hierarchy: jiraWorkItemHierarchy(id: $id, first: 10) {
    edges { node { __typename ... on JiraWorkItem { id title } } }
  }
  pullRequests: jiraWorkItemLinkedExternalPullRequests(id: $id, first: 10) {
    edges { node { __typename ... on ExternalPullRequest { id title } } }
  }
  goals: jiraWorkItemGoals(id: $id, first: 10) {
    edges { node { __typename ... on AtlassianGoal { id title } } }
  }
}`;

/** Teamwork Graph curated query for one Confluence page's people. */
export const TEAMWORK_GRAPH_PAGE_QUERY = `
query contextguard_pagePeople($id: ID!) {
  contributors: confluencePageContributors(id: $id, first: 10) {
    edges { node { __typename ... on AtlassianUser { id displayName } } }
  }
  linkedPages: confluencePageLinkedConfluencePages(id: $id, first: 10) {
    edges { node { __typename ... on ConfluencePage { id title } } }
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
  return asArray(body.errors).map((error) =>
    asString(asRecord(error).message, "Teamwork Graph error"),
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
  for (const issue of issues.slice(0, 3)) {
    const issueId: string = issue.id ?? "";
    if (!issueId) continue;
    try {
      const body = await ports.requestTeamworkGraph(
        TEAMWORK_GRAPH_ISSUE_QUERY,
        { id: jiraWorkItemAri(graphCloudId, issueId) },
        "contextguard_issueGraph",
      );
      const errors = graphErrors(body);
      const firstError = errors[0];
      if (firstError) failures.push(firstError);
      for (const node of graphNodes(body, "hierarchy")) {
        graph.push({
          id: `twg-hierarchy-${issue.key}-${asString(node.id)}`,
          fromType: "Jira issue",
          fromLabel: issue.key,
          fromUrl: issue.url,
          relation: "related work item (Teamwork Graph)",
          toType: "Jira issue",
          toLabel: asString(node.title, asString(node.id)),
          source: "teamwork-graph",
        });
      }
      for (const node of graphNodes(body, "pullRequests")) {
        graph.push({
          id: `twg-pr-${issue.key}-${asString(node.id)}`,
          fromType: "Jira issue",
          fromLabel: issue.key,
          fromUrl: issue.url,
          relation: "linked pull request (Teamwork Graph)",
          toType: "Pull request",
          toLabel: asString(node.title, asString(node.id)),
          source: "teamwork-graph",
        });
      }
      for (const node of graphNodes(body, "goals")) {
        graph.push({
          id: `twg-goal-${issue.key}-${asString(node.id)}`,
          fromType: "Jira issue",
          fromLabel: issue.key,
          fromUrl: issue.url,
          relation: "contributes to goal (Teamwork Graph)",
          toType: "Goal",
          toLabel: asString(node.title, asString(node.id)),
          source: "teamwork-graph",
        });
      }
    } catch (error) {
      failures.push(
        error instanceof Error ? error.message : "Teamwork Graph failed",
      );
    }
  }
  for (const page of knowledge.slice(0, 3)) {
    try {
      const body = await ports.requestTeamworkGraph(
        TEAMWORK_GRAPH_PAGE_QUERY,
        { id: confluencePageAri(graphCloudId, page.id ?? "") },
        "contextguard_pagePeople",
      );
      const errors = graphErrors(body);
      const firstError = errors[0];
      if (firstError) failures.push(firstError);
      for (const node of graphNodes(body, "contributors")) {
        graph.push({
          id: `twg-contributor-${page.id}-${asString(node.id)}`,
          fromType: "Confluence page",
          fromLabel: page.title,
          fromUrl: page.url,
          relation: "contributed to by (Teamwork Graph)",
          toType: "Person",
          toLabel: asString(node.displayName, asString(node.id)),
          source: "teamwork-graph",
        });
      }
      for (const node of graphNodes(body, "linkedPages")) {
        graph.push({
          id: `twg-linked-page-${page.id}-${asString(node.id)}`,
          fromType: "Confluence page",
          fromLabel: page.title,
          fromUrl: page.url,
          relation: "links to (Teamwork Graph)",
          toType: "Confluence page",
          toLabel: asString(node.title, asString(node.id)),
          source: "teamwork-graph",
        });
      }
    } catch (error) {
      failures.push(
        error instanceof Error ? error.message : "Teamwork Graph failed",
      );
    }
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
        : "Teamwork Graph returned no relationships for this change " +
          "(scopes may not be granted yet), so connected context is " +
          "assembled from Jira, Bitbucket and Confluence records.",
    relationships: base,
  };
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
  // Intelligence engine: context retrieval (Confluence knowledge),
  // relationship mapping (Teamwork Graph plus retrieved records), then
  // risk analysis (deterministic rules). Knowledge and graph failures
  // degrade to honest status messages, never fabricated context.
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
    ...knowledgeOutcome,
    connectedContext,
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
  const now = Date.parse(options.now ?? new Date().toISOString());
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
  const safeKey = projectKey.replace(/[^A-Za-z0-9_-]/g, "");
  if (!safeKey) throw new Error("A project key is required.");
  const body = await ports.searchJiraIssues(
    `project = "${safeKey}" ORDER BY updated DESC`,
  );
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
      `- [${finding.severity}, confidence ${finding.confidence}] ` +
      `${finding.summary} ${finding.recommendation}`,
  );
  return [
    "ContextGuard delivery-risk findings, added after human confirmation:",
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
 * ContextGuard never moves an issue to Done on a reviewer's behalf;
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
  const targets = [...new Set(input.issueKeys)]
    .filter((key) => key && key !== input.followUpKey)
    .slice(0, 10);
  if (targets.length === 0) {
    throw new Error("No original issue keys were supplied to link.");
  }
  for (const target of targets) {
    // "Relates" is the standard Jira link type name. If a site renamed
    // or removed it, Jira returns an error and nothing is hidden.
    await ports.linkJiraIssues(input.followUpKey, target, "Relates");
  }
  return { followUpKey: input.followUpKey, linkedIssueKeys: targets };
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
  if (result.knowledge.length > 0) {
    lines.push("Related Confluence knowledge:");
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
  return lines.join("\n");
}
