/**
 * Correlation: find Jira issue keys mentioned by a pull request.
 *
 * Keys are extracted from the title, description, source branch and commit
 * messages, then grouped by key so the host knows which issues to fetch and
 * where each key was seen.
 */

import type { PullRequestContext } from "./contracts";

export type IssueKeySource = "title" | "description" | "branch" | "commit";

export interface IssueKeyMatch {
  key: string;
  source: IssueKeySource;
  /** Short snippet of the surrounding text, for display as evidence. */
  excerpt: string;
}

export interface CorrelatedIssueKey {
  key: string;
  matches: IssueKeyMatch[];
}

/**
 * Well-known uppercase prefixes that look like Jira project keys but are
 * not: encodings (UTF-8), standards (ISO-8601, RFC-9110), algorithms
 * (SHA-256, AES-256), protocols (TLS-13) and the like. Matching these
 * would send the host off to fetch issues that do not exist.
 */
const NON_JIRA_PREFIXES = new Set([
  "UTF",
  "ISO",
  "RFC",
  "SHA",
  "AES",
  "DES",
  "RSA",
  "DSA",
  "TLS",
  "SSL",
  "ASCII",
  "IPV",
  "ECMA",
  "COVID",
  "H264",
  "H265",
  "X509",
  "W3C",
  "CVE",
  "ERROR",
  "HTTP",
  "HTTPS",
]);

/**
 * Jira issue key: project key (uppercase letter, then uppercase letters or
 * digits), a hyphen, then the issue number. The lookarounds keep the match
 * word-boundary aware: "ABC-123x" does not match, and neither does the
 * tail of a longer alphanumeric token, while branch names such as
 * "feature/ABC-123-password-reset" do match.
 *
 * Lowercase keys ("abc-123") are deliberately not matched: Jira keys are
 * uppercase, and matching lowercase would flag far too much ordinary text.
 */
const ISSUE_KEY_PATTERN =
  /(?<![A-Za-z0-9])([A-Z][A-Z0-9]+)-(\d+)(?![A-Za-z0-9])/g;

const EXCERPT_RADIUS = 30;

function excerptAround(text: string, index: number, length: number): string {
  const start = Math.max(0, index - EXCERPT_RADIUS);
  const end = Math.min(text.length, index + length + EXCERPT_RADIUS);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < text.length ? "…" : "";
  const snippet = text.slice(start, end).replace(/\s+/g, " ").trim();
  return `${prefix}${snippet}${suffix}`;
}

function extractFromText(text: string, source: IssueKeySource): IssueKeyMatch[] {
  const matches: IssueKeyMatch[] = [];
  // Fresh regex per call so lastIndex state can never leak between calls.
  const pattern = new RegExp(ISSUE_KEY_PATTERN.source, "g");
  for (const match of text.matchAll(pattern)) {
    const prefix = match[1];
    const number = match[2];
    if (prefix === undefined || number === undefined) continue;
    if (NON_JIRA_PREFIXES.has(prefix)) continue;
    // Digit-suffixed variants of the same standards: UTF8-16, SHA256-1,
    // HTTP2-404, ISO8601-2 and the like are not project keys either.
    if (NON_JIRA_PREFIXES.has(prefix.replace(/\d+$/, ""))) continue;
    const issueNumber = Number(number);
    if (!Number.isSafeInteger(issueNumber) || issueNumber <= 0) continue;
    matches.push({
      key: `${prefix}-${issueNumber}`,
      source,
      excerpt: excerptAround(text, match.index, match[0].length),
    });
  }
  return matches;
}

/**
 * Extract every Jira issue key mentioned by the pull request, grouped by
 * key in first-seen order (title, description, branch, then commits).
 * All sources for a key are kept; exact duplicate matches are removed.
 */
export function extractIssueKeys(
  context: PullRequestContext,
): CorrelatedIssueKey[] {
  const allMatches: IssueKeyMatch[] = [
    ...extractFromText(context.title, "title"),
    ...extractFromText(context.description, "description"),
    ...extractFromText(context.sourceBranch, "branch"),
    ...context.commits.flatMap((commit) =>
      extractFromText(commit.message, "commit"),
    ),
  ];

  const byKey = new Map<string, CorrelatedIssueKey>();
  for (const match of allMatches) {
    let entry = byKey.get(match.key);
    if (entry === undefined) {
      entry = { key: match.key, matches: [] };
      byKey.set(match.key, entry);
    }
    const isDuplicate = entry.matches.some(
      (existing) =>
        existing.source === match.source && existing.excerpt === match.excerpt,
    );
    if (!isDuplicate) {
      entry.matches.push(match);
    }
  }
  return [...byKey.values()];
}
