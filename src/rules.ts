/**
 * Deterministic delivery-risk rules.
 *
 * Each rule is a pure function from normalised inputs to findings: same
 * inputs, same findings, every time. No network, no clock reads (the
 * current time arrives via config), no randomness.
 *
 * Findings flag delivery risk and missing context for a human reviewer.
 * They never claim a vulnerability or that a change is unsafe.
 */

import type {
  AnalysisConfig,
  EvidenceReference,
  LinkedIssue,
  PullRequestContext,
  RiskFinding,
  Severity,
} from "./contracts";
import { extractIssueKeys, type CorrelatedIssueKey } from "./correlation";

export const RULE_VERSION = "1.0.0";

/** Everything a rule may look at. Built once by `analyze`. */
export interface RuleInput {
  context: PullRequestContext;
  issues: LinkedIssue[];
  config: AnalysisConfig;
  correlation: CorrelatedIssueKey[];
}

function issueEvidence(
  issue: LinkedIssue,
  observedAt: string,
): EvidenceReference {
  return {
    source: "jira",
    recordId: issue.key,
    url: issue.url,
    label: `${issue.key}: ${issue.summary}`,
    observedAt,
  };
}

/** Where an issue key was found, as confidence basis signals. */
function correlationBasis(input: RuleInput, key: string): string[] {
  const entry = input.correlation.find((item) => item.key === key);
  if (!entry) return [`${key} supplied as a linked issue`];
  return [...new Set(entry.matches.map((match) => match.source))].map(
    (source) => `issue key ${key} found in pull request ${source}`,
  );
}

function pullRequestEvidence(
  context: PullRequestContext,
  observedAt: string,
): EvidenceReference {
  return {
    source: "bitbucket",
    recordId: String(context.id),
    url: context.url,
    label: `Pull request #${context.id}: ${context.title}`,
    observedAt,
  };
}

/**
 * R-01: a linked issue is not done yet.
 * Medium severity, raised to High when the issue priority is Highest/High.
 */
export function linkedUnresolvedIssueRule(input: RuleInput): RiskFinding[] {
  const { context, issues, config } = input;
  return issues
    .filter((issue) => issue.statusCategory !== "done")
    .map((issue) => {
      const escalated = /^(highest|high)$/i.test(issue.priority.trim());
      return {
        id: `R-01:${issue.key}`,
        category: "unresolved-work",
        severity: escalated ? "high" : "medium",
        confidence: "high",
        confidenceTier: "confirmed",
        confidenceBasis: [
          ...correlationBasis(input, issue.key),
          `Jira status for ${issue.key} is "${issue.status}" ` +
            `(category ${issue.statusCategory}), read directly from Jira`,
        ],
        summary: `Linked issue ${issue.key} is not done (status: ${issue.status}).`,
        reason:
          `Rule R-01 matched: ${issue.key} is linked to this pull request ` +
          `and its status category is "${issue.statusCategory}" rather than done` +
          (escalated
            ? `, and its priority is ${issue.priority}, which raises the severity to high.`
            : "."),
        evidence: [
          issueEvidence(issue, config.now),
          pullRequestEvidence(context, config.now),
        ],
        recommendation:
          `Confirm ${issue.key} will be completed before merge, ` +
          `or update its status if the work is already done.`,
        ruleVersion: RULE_VERSION,
      } satisfies RiskFinding;
    });
}

/** R-02: a linked issue is blocked. High severity. */
export function blockedLinkedIssueRule(input: RuleInput): RiskFinding[] {
  const { context, issues, config } = input;
  return issues
    .filter((issue) => issue.blocked && issue.statusCategory !== "done")
    .map((issue) => {
      return {
        id: `R-02:${issue.key}`,
        category: "blocked-work",
        severity: "high",
        confidence: "high",
        confidenceTier: "confirmed",
        confidenceBasis: [
          ...correlationBasis(input, issue.key),
          ...(issue.blockedSignals && issue.blockedSignals.length > 0
            ? issue.blockedSignals.map(
                (signal) => `explicit blocked state in Jira: ${signal}`,
              )
            : [`${issue.key} is flagged blocked in Jira`]),
        ],
        summary: `Linked issue ${issue.key} is blocked.`,
        reason:
          `Rule R-02 matched: ${issue.key} is linked to this pull request ` +
          `and is flagged as blocked, so merging now risks shipping work ` +
          `whose blocker has not been resolved.`,
        evidence: [
          issueEvidence(issue, config.now),
          pullRequestEvidence(context, config.now),
        ],
        recommendation:
          `Resolve the blocker on ${issue.key}, or record why it is safe ` +
          `to merge before the blocker clears.`,
        ruleVersion: RULE_VERSION,
      } satisfies RiskFinding;
    });
}

/**
 * R-03: the pull request mentions no Jira key anywhere, and the project
 * requires a linked work item. Info severity, low confidence: a key may
 * exist somewhere VANTIQ cannot see.
 */
export function missingWorkItemRule(input: RuleInput): RiskFinding[] {
  const { context, config, correlation } = input;
  if (!config.requireWorkItem || correlation.length > 0) {
    return [];
  }
  return [
    {
      id: `R-03:pr-${context.id}`,
      category: "traceability",
      severity: "info",
      confidence: "low",
      confidenceTier: "suggestion",
      confidenceBasis: [
        "inferred from absence: no issue key matched in title, " +
          "description, branch or commit messages",
        "a work item may be linked somewhere VANTIQ cannot see",
      ],
      summary: "No Jira issue key was found in this pull request.",
      reason:
        "Rule R-03 matched: no issue key (for example ABC-123) appears in " +
        "the title, description, source branch or commit messages, and " +
        "this project requires a linked work item. Confidence is low " +
        "because the work item may be linked somewhere VANTIQ " +
        "cannot see.",
      evidence: [pullRequestEvidence(context, config.now)],
      recommendation:
        "Add the issue key to the title or branch, or link the work " +
        "item before merge so the change stays traceable.",
      ruleVersion: RULE_VERSION,
    } satisfies RiskFinding,
  ];
}

const STOPWORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "into", "are",
  "was", "were", "will", "would", "should", "must", "can", "could",
  "when", "then", "than", "given", "user", "users", "able", "via",
  "per", "all", "any", "not", "but", "has", "have", "had", "its",
  "done", "see", "new", "use", "using", "used", "also", "only",
  "each", "other", "more", "most", "such", "over", "under", "after",
  "before", "between", "within", "without", "about", "there", "their",
  "they", "them", "what", "which", "while", "where", "been", "being",
]);

/**
 * Significant terms from a block of text: lowercase words of at least four
 * characters, minus stopwords, deduplicated in first-seen order.
 */
export function significantKeywords(text: string): string[] {
  const seen = new Set<string>();
  const keywords: string[] = [];
  const add = (word: string) => {
    if (word.length < 4 || STOPWORDS.has(word) || seen.has(word)) return;
    seen.add(word);
    keywords.push(word);
  };
  for (const token of text.split(/[^A-Za-z0-9]+/)) {
    if (!token) continue;
    // Split camelCase so "paymentGateway" in a title, branch or file
    // path matches "payment gateway" in acceptance criteria (and the
    // reverse). The whole compound is kept as well.
    const parts = token
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
      .toLowerCase()
      .split(" ");
    for (const part of parts) add(part);
    if (parts.length > 1) add(token.toLowerCase());
  }
  return keywords;
}

/**
 * R-04: requirement mismatch, as a review suggestion only.
 *
 * When acceptance criteria are provided and none of their significant
 * terms appear in the pull request title, description or linked issue
 * summaries, raise an info finding suggesting a reviewer confirm the
 * scope. This is a text check, not a judgement that anything is unmet.
 */
export function requirementMismatchSuggestionRule(
  input: RuleInput,
): RiskFinding[] {
  const { context, issues, config } = input;
  const criteria = config.acceptanceCriteria?.trim();
  if (!criteria) {
    return [];
  }
  const keywords = significantKeywords(criteria);
  if (keywords.length === 0) {
    return [];
  }
  const haystackWords = new Set(
    significantKeywords(
      [
        context.title,
        context.description,
        context.sourceBranch,
        ...context.commits.map((commit) => commit.message),
        ...(context.changedFiles ?? []),
        ...issues.map((issue) => issue.summary),
      ].join("\n"),
    ),
  );
  const anyMatched = keywords.some((keyword) => haystackWords.has(keyword));
  if (anyMatched) {
    return [];
  }
  return [
    {
      id: `R-04:pr-${context.id}`,
      category: "review-suggestion",
      severity: "info",
      confidence: "low",
      confidenceTier: "suggestion",
      confidenceBasis: [
        "keyword matching only: significant acceptance-criteria terms " +
          "were compared with pull request and issue text",
        "no term matched, which suggests a scope check, not a proven gap",
      ],
      summary:
        "Review suggestion: acceptance criteria terms were not found in " +
        "the pull request or linked issues.",
      reason:
        `Rule R-04 suggestion: none of the significant terms from the ` +
        `acceptance criteria (${keywords.slice(0, 8).join(", ")}) appear ` +
        `in the pull request title, description or linked issue ` +
        `summaries. This is an automated text check only; it does not ` +
        `mean the requirement is unmet.`,
      evidence: [pullRequestEvidence(context, config.now)],
      recommendation:
        "A reviewer should confirm the change covers the acceptance " +
        "criteria before approving.",
      ruleVersion: RULE_VERSION,
    } satisfies RiskFinding,
  ];
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * R-05: stale context. A linked, unresolved issue has not been updated
 * within the configured number of days, so its description may no longer
 * reflect current plans. Info severity.
 */
export function staleContextRule(input: RuleInput): RiskFinding[] {
  const { context, issues, config } = input;
  const nowMs = Date.parse(config.now);
  if (Number.isNaN(nowMs)) {
    return [];
  }
  if (!Number.isFinite(config.staleDays) || config.staleDays < 0) return [];
  const thresholdMs = config.staleDays * DAY_MS;
  const findings: RiskFinding[] = [];
  for (const issue of issues) {
    if (issue.statusCategory === "done") continue;
    const updatedMs = Date.parse(issue.updatedAt);
    if (Number.isNaN(updatedMs)) continue;
    const ageMs = nowMs - updatedMs;
    if (ageMs <= thresholdMs) continue;
    const ageDays = Math.floor(ageMs / DAY_MS);
    findings.push({
      id: `R-05:${issue.key}`,
      category: "staleness",
      severity: "info",
      confidence: "medium",
      confidenceTier: "strong",
      confidenceBasis: [
        ...correlationBasis(input, issue.key),
        `Jira last-updated timestamp for ${issue.key} is ${issue.updatedAt}`,
        `issue is unresolved and older than the configured ` +
          `${config.staleDays} day stale window`,
      ],
      summary: `Linked issue ${issue.key} has not been updated in ${ageDays} days.`,
      reason:
        `Rule R-05 matched: ${issue.key} was last updated at ` +
        `${issue.updatedAt}, more than the configured ${config.staleDays} ` +
        `days before ${config.now}, so the linked context may be stale.`,
      evidence: [
        issueEvidence(issue, config.now),
        pullRequestEvidence(context, config.now),
      ],
      recommendation:
        `Check ${issue.key} is still the right work item and refresh ` +
        `its status or description.`,
      ruleVersion: RULE_VERSION,
    } satisfies RiskFinding);
  }
  return findings;
}

const globCache = new Map<string, RegExp | null>();

function globToRegExp(glob: string): RegExp | null {
  // matchesCriticalPath runs per file per pattern (and again for the
  // report and snapshot); cache the compiled form, bounded.
  const cached = globCache.get(glob);
  if (cached !== undefined) return cached;
  const compiled = compileGlob(glob);
  if (globCache.size >= 128) globCache.clear();
  globCache.set(glob, compiled);
  return compiled;
}

function compileGlob(glob: string): RegExp | null {
  // Reject pathological patterns instead of risking catastrophic
  // backtracking from repeated ** segments (ReDoS via config input).
  if (glob.length > 200 || (glob.match(/\*\*/g) ?? []).length > 3) return null;
  let source = "^";
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob.charAt(i);
    if (ch === "*") {
      if (glob.charAt(i + 1) === "*") {
        if (glob.charAt(i + 2) === "/") {
          // "**/" matches zero or more leading path segments.
          source += "(?:.*/)?";
          i += 2;
        } else {
          source += ".*";
          i += 1;
        }
      } else {
        source += "[^/]*";
      }
    } else if (ch === "?") {
      source += "[^/]";
    } else {
      source += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`${source}$`);
}

/**
 * Does a changed file fall under a configured critical path?
 *
 * A pattern with no glob characters is a path prefix: "src/auth" matches
 * "src/auth" itself and "src/auth/login.ts", but not
 * "src/authentication/login.ts". Patterns with "*" or "?" are globs,
 * where "*" stays within one path segment and "**" crosses segments.
 */
/** Canonical form of a configured critical path, for matching/deduping. */
export function normaliseCriticalPath(pattern: string): string {
  return pattern
    .trim()
    .replace(/\\/g, "/")
    .replace(/^(?:\.\/)+/, "")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "");
}

export function matchesCriticalPath(file: string, pattern: string): boolean {
  const normalizedFile = file.replace(/\\/g, "/").replace(/^(?:\.\/)+/, "").replace(/^\/+/, "");
  const normalizedPattern = normaliseCriticalPath(pattern);
  if (normalizedPattern.length === 0) {
    return false;
  }
  if (!/[*?]/.test(normalizedPattern)) {
    return (
      normalizedFile === normalizedPattern ||
      normalizedFile.startsWith(`${normalizedPattern}/`)
    );
  }
  const regex = globToRegExp(normalizedPattern);
  return regex !== null && regex.test(normalizedFile);
}

/**
 * R-06: sensitive component. Changed files fall under a configured
 * critical path. Medium severity, one finding per matched critical path.
 * This flags the area for closer review; it is not a claim that the
 * change is unsafe.
 */
export function sensitiveComponentRule(input: RuleInput): RiskFinding[] {
  const { context, config } = input;
  const changedFiles = context.changedFiles ?? [];
  if (changedFiles.length === 0 || config.criticalPaths.length === 0) {
    return [];
  }
  const findings: RiskFinding[] = [];
  // Dedupe after normalising: "src/auth", "src/auth/" and "./src/auth"
  // are one sensitive area, not three findings (and three score hits).
  const criticalPaths = [
    ...new Set(config.criticalPaths.map(normaliseCriticalPath)),
  ].filter(Boolean);
  for (const criticalPath of criticalPaths) {
    const matchedFiles = [...new Set(changedFiles)].filter((file) =>
      matchesCriticalPath(file, criticalPath),
    );
    if (matchedFiles.length === 0) continue;
    findings.push({
      id: `R-06:${criticalPath}`,
      category: "sensitive-component",
      severity: "medium",
      confidence: "high",
      confidenceTier: "strong",
      confidenceBasis: [
        `${matchedFiles.length} changed file(s) read from the pull ` +
          "request diffstat",
        `file paths match the configured critical path "${criticalPath}"`,
        "sensitivity comes from configuration, so this is strong " +
          "evidence for closer review, not a confirmed defect",
      ],
      summary:
        `This pull request changes files in a sensitive area ` +
        `(${criticalPath}).`,
      reason:
        `Rule R-06 matched: ${matchedFiles.length} changed file(s) fall ` +
        `under the configured critical path "${criticalPath}": ` +
        `${matchedFiles.join(", ")}. This flags the area for closer ` +
        `review; it is not a claim that the change is unsafe.`,
      evidence: matchedFiles.map((file) => ({
        source: "bitbucket" as const,
        recordId: file,
        url: context.url,
        label: `Changed file: ${file}`,
        observedAt: config.now,
      })),
      recommendation:
        "Ask an owner of this area to review, and check the tests " +
        "cover the change.",
      ruleVersion: RULE_VERSION,
    } satisfies RiskFinding);
  }
  return findings;
}

const SEVERITY_ORDER: Record<Severity, number> = {
  high: 0,
  medium: 1,
  low: 2,
  info: 3,
};

/**
 * Run correlation and every rule over one pull request.
 *
 * `issues` should be the Jira issues the host fetched for the keys that
 * `extractIssueKeys` finds in the pull request. Findings are sorted by
 * severity (high first), then by id, so output order is deterministic.
 */
export function analyze(
  context: PullRequestContext,
  issues: LinkedIssue[],
  config: AnalysisConfig,
): RiskFinding[] {
  const uniqueIssues = [...new Map(issues.map((issue) => [issue.key, issue])).values()];
  const input: RuleInput = {
    context,
    issues: uniqueIssues,
    config,
    correlation: extractIssueKeys(context),
  };
  const findings: RiskFinding[] = [
    ...linkedUnresolvedIssueRule(input),
    ...blockedLinkedIssueRule(input),
    ...missingWorkItemRule(input),
    ...requirementMismatchSuggestionRule(input),
    ...staleContextRule(input),
    ...sensitiveComponentRule(input),
  ];
  return findings.sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}
