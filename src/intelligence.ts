import type { ConnectedContext, KnowledgePage, LinkedIssue, PullRequestContext, RiskFinding } from "./contracts";
import type { InvestigationReport } from "./backend/service";

export interface MergeReadiness {
  score: number;
  grade: "ready" | "review-carefully" | "not-ready";
  label: string;
  factors: Array<{ label: string; points: number }>;
  blockers: string[];
}
export interface BlastRadius {
  level: "contained" | "moderate" | "wide";
  summary: string;
  nodes: Array<{ id: string; type: string; label: string }>;
  edges: Array<{ from: string; to: string; relation: string }>;
  sensitiveAreas: string[];
  affectedFiles: number;
}
export interface TimelineReplayEvent {
  step: number; at: string; source: string; label: string; kind: "evidence" | "change" | "analysis";
}
export interface ReviewerRoute {
  role: string; reason: string; priority: "required" | "recommended"; evidence: string;
}
export interface VantiqIntelligence {
  mergeReadiness: MergeReadiness;
  blastRadius: BlastRadius;
  timelineReplay: TimelineReplayEvent[];
  reviewerRouting: ReviewerRoute[];
}

const SEVERITY_POINTS: Record<string, number> = { high: 25, medium: 12, low: 5, info: 3 };
const CONFIDENCE_FACTOR: Record<string, number> = { confirmed: 1, strong: 0.8, suggestion: 0.5 };

export function buildIntelligence(input: {
  context: PullRequestContext;
  issues: LinkedIssue[];
  findings: RiskFinding[];
  knowledge: KnowledgePage[];
  connectedContext: ConnectedContext;
  report: InvestigationReport;
}): VantiqIntelligence {
  const factors = input.findings.map((finding) => ({
    label: `${finding.id}: ${finding.summary}`,
    points: -Math.round((SEVERITY_POINTS[finding.severity] ?? 3) * (CONFIDENCE_FACTOR[finding.confidenceTier] ?? 0.5)),
  }));
  if (input.context.changedFiles === undefined) {
    factors.push({ label: "Changed files unavailable, sensitive paths unchecked", points: -10 });
  }
  const score = Math.max(0, Math.min(100, 100 + factors.reduce((sum, f) => sum + f.points, 0)));
  const grade = score >= 85 ? "ready" : score >= 65 ? "review-carefully" : "not-ready";
  const mergeReadiness: MergeReadiness = {
    score, grade,
    label: grade === "ready" ? "Ready to merge" : grade === "review-carefully" ? "Review carefully" : "Not ready to merge",
    factors,
    blockers: input.findings.filter((f) => f.severity === "high").map((f) => f.summary),
  };

  const sensitiveAreas = input.report.filesAndSensitivePaths.sensitivePaths.map((e) => e.criticalPath);
  const nodes: BlastRadius["nodes"] = [{ id: "pr", type: "pull-request", label: input.context.title || "Pull request" }];
  const edges: BlastRadius["edges"] = [];
  for (const issue of input.issues) {
    nodes.push({ id: `issue:${issue.key}`, type: "jira-issue", label: `${issue.key} ${issue.summary}` });
    edges.push({ from: "pr", to: `issue:${issue.key}`, relation: issue.blocked ? "blocked by" : "linked to" });
  }
  for (const area of sensitiveAreas) {
    nodes.push({ id: `area:${area}`, type: "sensitive-area", label: area });
    edges.push({ from: "pr", to: `area:${area}`, relation: "changes" });
  }
  for (const page of input.knowledge) {
    nodes.push({ id: `page:${page.id}`, type: "confluence-page", label: page.title });
    edges.push({ from: "pr", to: `page:${page.id}`, relation: "documented in" });
  }
  for (const rel of input.connectedContext.relationships) {
    const id = `ctx:${rel.id}`;
    if (!nodes.some((n) => n.id === id)) nodes.push({ id, type: rel.toType, label: rel.toLabel });
    edges.push({ from: "pr", to: id, relation: rel.relation });
  }
  const affectedFiles = input.context.changedFiles?.length ?? 0;
  const radiusScore = sensitiveAreas.length * 3 + input.issues.length + Math.min(5, Math.floor(affectedFiles / 10));
  const blastRadius: BlastRadius = {
    level: radiusScore >= 8 ? "wide" : radiusScore >= 4 ? "moderate" : "contained",
    summary: `${affectedFiles} changed file(s), ${sensitiveAreas.length} sensitive area(s), ${input.issues.length} linked issue(s), ${input.knowledge.length} related page(s).`,
    nodes, edges, sensitiveAreas, affectedFiles,
  };

  const timelineReplay = [...input.report.evidenceTimeline]
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .map((event, index) => ({
      step: index + 1, at: event.at, source: event.source, label: event.label,
      kind: (event.label.startsWith("Change since") ? "change" : event.source === "vantiq" ? "analysis" : "evidence") as TimelineReplayEvent["kind"],
    }));

  const routes: ReviewerRoute[] = [];
  const add = (role: string, reason: string, priority: ReviewerRoute["priority"], evidence: string) => {
    if (!routes.some((r) => r.role === role)) routes.push({ role, reason, priority, evidence });
  };
  for (const area of sensitiveAreas) {
    const lower = area.toLowerCase();
    if (/auth|session|payment|billing/.test(lower)) add("Security reviewer", `Sensitive area ${area} changed`, "required", area);
    else if (/migration|db/.test(lower)) add("Database reviewer", `Migration area ${area} changed`, "required", area);
    else add("Area owner", `Sensitive area ${area} changed`, "recommended", area);
  }
  for (const issue of input.issues.filter((i) => i.blocked)) {
    add("Issue owner", `${issue.key} is blocked`, "required", issue.key);
  }
  if (input.findings.some((f) => f.id.startsWith("R-04"))) add("Product reviewer", "Acceptance criteria terms were not found", "recommended", "R-04");
  if (input.findings.some((f) => f.id.startsWith("R-03"))) add("Tech lead", "No linked work item was found", "recommended", "R-03");
  for (const rel of input.connectedContext.relationships.filter((r) => /user|person/i.test(r.toType))) {
    add(rel.toLabel, "Connected context links this person to the change", "recommended", rel.relation);
  }
  if (routes.length === 0) add("Code reviewer", "No specialist routing signal in this analysis", "recommended", "default");

  return { mergeReadiness, blastRadius, timelineReplay, reviewerRouting: routes };
}
