/**
 * ContextGuard Forge entry point.
 *
 * Wires the pure core + service layer (service.ts) to Forge:
 *
 *   - `handler` — UI Kit resolver for the Jira global page and issue
 *     panel (invoke names: getStatus, connectBitbucket,
 *     analyzePullRequest, analyzeSuppliedContext, getIssue,
 *     createFollowUp).
 *   - `analyzePullRequestAction` / `analyzeSuppliedContextAction` — the
 *     two read-only actions shared by the rovo:agent module and the
 *     rovo:mcp module (same action keys in both lists in manifest.yml).
 *
 * Human-confirmed follow-up creation exists ONLY as a resolver invoked
 * from an explicit UI confirm step. It is deliberately not an action:
 * an agent must never be able to create issues by claiming confirmation.
 *
 * Live boundary (untestable locally, needs the demo site): everything in
 * this file that touches `@forge/api` — asUser() Jira calls, the
 * Bitbucket external OAuth provider (`withProvider`), and the exact
 * resolver/action context shapes. The service layer behind it is unit
 * tested with stub ports.
 */

import api, { route } from "@forge/api";
import ResolverImport from "@forge/resolver";

// @forge/resolver ships CommonJS with an __esModule default export, which
// NodeNext type resolution and the Forge bundler unwrap differently.
// Normalise once here so both see the Resolver class.
interface ResolverInstance {
  define(
    functionKey: string,
    callback: (request: {
      payload: unknown;
      context: unknown;
    }) => Promise<unknown> | unknown,
  ): ResolverInstance;
  getDefinitions(): unknown;
}
const Resolver = (
  (ResolverImport as unknown as { default?: unknown }).default ??
  ResolverImport
) as new () => ResolverInstance;

import type { CreateFollowUpRequest, RiskFinding } from "../contracts";
import {
  UpstreamError,
  analyzeLivePullRequest,
  analyzeSuppliedContext,
  buildFollowUpRequest,
  browseIssueUrl,
  normaliseJiraIssue,
  parseCriticalPaths,
  parseStaleDays,
  summariseResult,
  type AnalysisPorts,
  type RawJson,
} from "./service";

const BITBUCKET_PROVIDER = "bitbucket";
const BITBUCKET_API_REMOTE = "bitbucket-api";

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord {
  return typeof value === "object" && value !== null
    ? (value as UnknownRecord)
    : {};
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`"${field}" is required and must be a non-empty string.`);
  }
  return value.trim();
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== ""
    ? value.trim()
    : undefined;
}

function requirePullRequestId(value: unknown): number {
  const id = typeof value === "string" ? Number(value) : value;
  if (typeof id !== "number" || !Number.isInteger(id) || id <= 0) {
    throw new Error('"pullRequestId" must be a positive integer.');
  }
  return id;
}

/**
 * Best-effort Jira site origin for evidence URLs. Resolver context
 * carries `siteUrl`; action payloads may carry a Jira issue URL. If
 * neither is present the service falls back to relative /browse/KEY
 * links instead of inventing a host. Verify shapes on the demo site.
 */
function extractSiteUrl(payload: unknown, context: unknown): string | undefined {
  const contextRecord = asRecord(context);
  if (typeof contextRecord.siteUrl === "string") return contextRecord.siteUrl;
  const payloadContext = asRecord(asRecord(payload).context);
  const jiraUrl = asRecord(payloadContext.jira).url;
  if (typeof jiraUrl === "string") {
    try {
      return new URL(jiraUrl).origin;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

async function readJson(
  source: string,
  response: { ok: boolean; status: number; text(): Promise<string> },
): Promise<RawJson> {
  const text = await response.text();
  if (!response.ok) {
    throw new UpstreamError(source, response.status, text.slice(0, 300));
  }
  try {
    return asRecord(JSON.parse(text));
  } catch {
    throw new UpstreamError(source, response.status, "response was not JSON");
  }
}

/** Atlassian Document Format body for a plain-text description. */
function toAdf(text: string): UnknownRecord {
  return {
    type: "doc",
    version: 1,
    content: text.split("\n").map((line) => ({
      type: "paragraph",
      content: line ? [{ type: "text", text: line }] : [],
    })),
  };
}

function bitbucket() {
  return api.asUser().withProvider(BITBUCKET_PROVIDER, BITBUCKET_API_REMOTE);
}

function bitbucketPath(
  workspace: string,
  repository: string,
  pullRequestId: number,
  suffix = "",
): string {
  const base =
    `/2.0/repositories/${encodeURIComponent(workspace)}` +
    `/${encodeURIComponent(repository)}/pullrequests/${pullRequestId}`;
  return suffix ? `${base}/${suffix}` : base;
}

/** Live ports. Every call runs as the invoking user, never as the app. */
const ports: AnalysisPorts = {
  async fetchJiraIssue(issueKey) {
    const response = await api
      .asUser()
      .requestJira(
        route`/rest/api/3/issue/${issueKey}?fields=summary,status,priority,updated,issuelinks,labels,description`,
      );
    return readJson("Jira", response);
  },

  async fetchPullRequest(workspace, repository, pullRequestId) {
    const response = await bitbucket().fetch(
      bitbucketPath(workspace, repository, pullRequestId),
    );
    return readJson("Bitbucket", response);
  },

  async fetchPullRequestCommits(workspace, repository, pullRequestId) {
    const response = await bitbucket().fetch(
      `${bitbucketPath(workspace, repository, pullRequestId, "commits")}?pagelen=50`,
    );
    return readJson("Bitbucket", response);
  },

  async fetchPullRequestDiffstat(workspace, repository, pullRequestId) {
    // This endpoint redirects to the repository diffstat; Forge fetch
    // follows redirects for backend fetch. Verify on the demo site.
    const response = await bitbucket().fetch(
      `${bitbucketPath(workspace, repository, pullRequestId, "diffstat")}?pagelen=100`,
    );
    return readJson("Bitbucket", response);
  },

  async createJiraIssue(request: CreateFollowUpRequest) {
    const response = await api.asUser().requestJira(route`/rest/api/3/issue`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        fields: {
          project: { key: request.projectKey },
          summary: request.summary,
          issuetype: { name: request.issueType },
          description: toAdf(request.description),
        },
      }),
    });
    return readJson("Jira", response);
  },
};

/**
 * Bitbucket authorisation gate.
 *
 * Interactive (UI resolver): requestCredentials() throws a platform
 * NEEDS_AUTHENTICATION error, which Forge turns into the consent prompt.
 * It must not be caught here.
 *
 * Non-interactive (Rovo/MCP action): never throw a consent prompt into
 * chat. Return false so the action can answer honestly and point the
 * user at the global page to connect Bitbucket first. Whether
 * requestCredentials works from an action at all is a live-spike
 * question (docs/bitbucket-oauth-spike.md).
 */
async function ensureBitbucketCredentials(
  interactive: boolean,
): Promise<boolean> {
  const provider = bitbucket();
  if (await provider.hasCredentials()) return true;
  if (!interactive) return false;
  await provider.requestCredentials();
  return true;
}

const NEEDS_BITBUCKET_AUTH = {
  status: "needs-bitbucket-authorisation",
  summary:
    "Bitbucket is not connected for this user yet, so the pull request " +
    "cannot be read. Open ContextGuard from the Jira Apps menu, connect " +
    "Bitbucket there, then ask again. Alternatively, supply the pull " +
    "request title, description and branch and ContextGuard will check " +
    "the linked Jira issues without Bitbucket access.",
};

function analysisOptions(payload: UnknownRecord, siteUrl?: string) {
  return {
    acceptanceCriteria: optionalString(payload.acceptanceCriteria),
    criticalPaths: parseCriticalPaths(payload.criticalPaths),
    staleDays: parseStaleDays(payload.staleDays),
    ...(siteUrl ? { siteUrl } : {}),
  };
}

async function runPullRequestAnalysis(
  payload: UnknownRecord,
  siteUrl: string | undefined,
  interactive: boolean,
) {
  const workspace = requireString(payload.workspace, "workspace");
  const repository = requireString(payload.repository, "repository");
  const pullRequestId = requirePullRequestId(payload.pullRequestId);

  if (!(await ensureBitbucketCredentials(interactive))) {
    return NEEDS_BITBUCKET_AUTH;
  }
  const result = await analyzeLivePullRequest(
    { workspace, repository, pullRequestId },
    ports,
    analysisOptions(payload, siteUrl),
  );
  return { status: "ok", summary: summariseResult(result), ...result };
}

async function runSuppliedContextAnalysis(
  payload: UnknownRecord,
  siteUrl: string | undefined,
) {
  const result = await analyzeSuppliedContext(
    {
      title: requireString(payload.title, "title"),
      description: optionalString(payload.description),
      sourceBranch: optionalString(payload.sourceBranch),
      changedFiles: parseCriticalPaths(payload.changedFiles),
      url: optionalString(payload.url),
    },
    ports,
    analysisOptions(payload, siteUrl),
  );
  return { status: "ok", summary: summariseResult(result), ...result };
}

/* ------------------------------------------------------------------ */
/* Rovo agent + MCP actions (read-only, shared by both modules)        */
/* ------------------------------------------------------------------ */

export async function analyzePullRequestAction(
  payload: unknown,
  context: unknown,
) {
  return runPullRequestAnalysis(
    asRecord(payload),
    extractSiteUrl(payload, context),
    false,
  );
}

export async function analyzeSuppliedContextAction(
  payload: unknown,
  context: unknown,
) {
  return runSuppliedContextAnalysis(
    asRecord(payload),
    extractSiteUrl(payload, context),
  );
}

/* ------------------------------------------------------------------ */
/* UI Kit resolver (global page + issue panel)                         */
/* ------------------------------------------------------------------ */

const resolver = new Resolver();

resolver.define("getStatus", async () => {
  try {
    const connected = await bitbucket().hasCredentials();
    return { bitbucketConnected: connected };
  } catch (error) {
    // Placeholder clientId / unset secret / provider not yet configured
    // all land here. Report it; do not pretend Bitbucket is connected.
    return {
      bitbucketConnected: false,
      bitbucketError:
        error instanceof Error ? error.message : "Bitbucket check failed.",
    };
  }
});

resolver.define("connectBitbucket", async () => {
  // Throws NEEDS_AUTHENTICATION to trigger the consent prompt when the
  // user has not authorised yet; Forge re-runs after consent.
  await ensureBitbucketCredentials(true);
  return { bitbucketConnected: true };
});

resolver.define("analyzePullRequest", async ({ payload, context }) => {
  return runPullRequestAnalysis(
    asRecord(payload),
    extractSiteUrl(payload, context),
    true,
  );
});

resolver.define("analyzeSuppliedContext", async ({ payload, context }) => {
  return runSuppliedContextAnalysis(
    asRecord(payload),
    extractSiteUrl(payload, context),
  );
});

resolver.define("getIssue", async ({ payload, context }) => {
  const issueKey = requireString(asRecord(payload).issueKey, "issueKey");
  const body = await ports.fetchJiraIssue(issueKey);
  return {
    issue: normaliseJiraIssue(body, extractSiteUrl(payload, context)),
  };
});

/**
 * Follow-up creations currently in flight, keyed by project + summary.
 *
 * Best-effort double-submit guard: the UI disables its confirm button
 * while a creation runs, and this catches a duplicate invoke that still
 * reaches the same backend instance. Forge may run invocations in
 * separate instances, so this is a second line of defence, not a lock.
 */
const followUpsInFlight = new Set<string>();

resolver.define("createFollowUp", async ({ payload, context }) => {
  const record = asRecord(payload);
  // Structural human confirmation: only the UI confirm step sends the
  // literal true. Anything else is refused, whatever the caller claims.
  if (record.userConfirmed !== true) {
    throw new Error(
      "Follow-up creation requires explicit human confirmation in the UI.",
    );
  }
  const findings = (Array.isArray(record.findings) ? record.findings : [])
    .map((finding) => asRecord(finding))
    .filter(
      (finding) =>
        typeof finding.id === "string" &&
        typeof finding.summary === "string" &&
        typeof finding.recommendation === "string",
    )
    .slice(0, 20) as unknown as RiskFinding[];
  if (findings.length === 0) {
    throw new Error("No findings were supplied for the follow-up issue.");
  }
  const request = buildFollowUpRequest({
    projectKey: requireString(record.projectKey, "projectKey"),
    issueType: optionalString(record.issueType),
    pullRequestTitle: requireString(
      record.pullRequestTitle,
      "pullRequestTitle",
    ),
    pullRequestUrl: optionalString(record.pullRequestUrl),
    findings,
    userConfirmed: true,
  });
  const inFlightKey = `${request.projectKey}\n${request.summary}`;
  if (followUpsInFlight.has(inFlightKey)) {
    throw new Error(
      "A follow-up issue for these findings is already being created.",
    );
  }
  followUpsInFlight.add(inFlightKey);
  try {
    const created = await ports.createJiraIssue(request);
    const createdIssueKey =
      typeof created.key === "string" ? created.key : undefined;
    return {
      createdIssueKey,
      createdIssueUrl: createdIssueKey
        ? browseIssueUrl(createdIssueKey, extractSiteUrl(payload, context))
        : undefined,
      sourceFindingIds: request.sourceFindingIds,
    };
  } finally {
    followUpsInFlight.delete(inFlightKey);
  }
});

export const handler = resolver.getDefinitions() as (...args: unknown[]) => Promise<unknown>;
