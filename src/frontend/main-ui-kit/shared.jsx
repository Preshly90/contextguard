import React, { useEffect, useRef, useState } from 'react';
import {
  Badge,
  Box,
  Button,
  Checkbox,
  Code,
  EmptyState,
  Heading,
  Inline,
  Label,
  LinkButton,
  List,
  ListItem,
  LoadingButton,
  Lozenge,
  ProgressBar,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Tag,
  Text,
  TextArea,
  Textfield,
  useProductContext,
} from '@forge/react';
import { invoke } from '@forge/bridge';

/**
 * VANTIQ UI Kit frontend, shared by the Jira global page and the
 * issue panel entries.
 *
 * Two honest paths:
 *   1. Live pull request analysis (needs the Bitbucket connection).
 *   2. Supplied-context analysis (title/description/branch typed by the
 *      user, checked against live Jira issues; no Bitbucket needed).
 *
 * This is the VANTIQ dashboard: risk reports, evidence,
 * recommendations and Jira actions. The global page is the dashboard
 * surface; the issue panel shares the same components.
 *
 * Every Jira write is a two-step confirm in this UI and this file is
 * the only place `userConfirmed: true` is ever sent.
 */


/* VANTIQ design system. Brand: navy #0B1030, teal #00B8B8,
   cyan #19E3E3, amber #F5A623. UI Kit native styling only:
   Box xcss with light/dark hex pairs, Atlassian tokens elsewhere,
   so both Jira themes stay legible. */
const BRAND = {
  navy: { light: '#0B1030', dark: '#070B24' },
  navySoft: { light: '#EEF1FF', dark: '#141A3D' },
  tealSoft: { light: '#E6F7F7', dark: '#07332F' },
  cyanSoft: { light: '#E8FBFB', dark: '#07303A' },
  amberSoft: { light: '#FFF4DE', dark: '#3A2A08' },
  surface: { light: '#FFFFFF', dark: '#171C33' },
  teal: { light: '#00B8B8', dark: '#19E3E3' },
  cyan: { light: '#19E3E3', dark: '#19E3E3' },
  amber: { light: '#F5A623', dark: '#F5A623' },
  navyBorder: { light: '#C9D2F2', dark: '#2B3566' },
};

function Card({ children, tone = 'surface', accent }) {
  return (
    <Box
      xcss={{
        backgroundColor: BRAND[tone] || BRAND.surface,
        borderColor: accent ? BRAND[accent] : BRAND.navyBorder,
        borderWidth: accent ? '2px' : '1px',
        borderStyle: 'solid',
        borderRadius: '12px',
        padding: 'space.200',
      }}
    >
      {children}
    </Box>
  );
}

function SectionTitle({ eyebrow, title, children }) {
  return (
    <Stack space="space.050">
      {eyebrow ? (
        <Text size="small" weight="bold" color="color.text.accent.teal.bolder">
          {eyebrow}
        </Text>
      ) : null}
      <Heading size="small">{title}</Heading>
      {children ? <Text>{children}</Text> : null}
    </Stack>
  );
}

function MetricTile({ label, value, tone = 'navySoft' }) {
  return (
    <Box
      xcss={{
        backgroundColor: BRAND[tone],
        borderColor: BRAND.navyBorder,
        borderWidth: '1px',
        borderStyle: 'solid',
        borderRadius: '10px',
        padding: 'space.150',
        minWidth: '120px',
      }}
    >
      <Stack space="space.025">
        <Heading size="medium">{value}</Heading>
        <Text size="small">{label}</Text>
      </Stack>
    </Box>
  );
}

function LoadingState({ label }) {
  return (
    <Inline space="space.100" alignBlock="center">
      <Spinner label={label} />
      <Text>{label}</Text>
    </Inline>
  );
}

function ConfidenceMeter({ tier }) {
  const value = tier === 'confirmed' ? 1 : tier === 'strong' ? 0.72 : 0.42;
  return (
    <Stack space="space.025">
      <Text size="small">Evidence confidence: {tier}</Text>
      <ProgressBar value={value} ariaLabel={`Evidence confidence ${tier}`} />
    </Stack>
  );
}

const SEVERITY_APPEARANCE = {
  high: 'removed',
  medium: 'inprogress',
  low: 'default',
  info: 'new',
};

function Findings({ result }) {
  if (!result) return null;
  if (result.status !== 'ok' && result.status !== 'needs-bitbucket-authorisation') return null;
  if (result.status === 'needs-bitbucket-authorisation') {
    // The backend summary is worded for chat contexts; the dashboard
    // gets dashboard wording and a reconnect button (rendered by
    // VantiqApp) instead.
    return (
      <SectionMessage appearance="warning" title="Bitbucket not connected">
        <Text>
          Bitbucket authorisation is needed before this pull request can
          be read. Connect Bitbucket using the button above these
          findings, then analyse again. Or use the supplied-context
          check, which checks linked Jira issues without Bitbucket.
        </Text>
      </SectionMessage>
    );
  }
  const highCount = result.findings.filter(
    (finding) => finding.severity === 'high',
  ).length;
  return (
    <Card tone="navySoft" accent="teal">
    <Stack space="space.200">
      <SectionTitle eyebrow="RISK FINDINGS" title={
        result.pullRequest.id > 0
          ? `Pull request #${result.pullRequest.id}: ${result.pullRequest.title}`
          : result.pullRequest.title
      } />
      <Inline space="space.100" shouldWrap>
        <MetricTile label="Findings" value={String(result.findings.length)} tone="surface" />
        <MetricTile label="High severity" value={String(highCount)} tone="amberSoft" />
        <MetricTile label="Linked issues" value={String(result.correlatedIssueKeys.length)} tone="tealSoft" />
      </Inline>
      {result.correlatedIssueKeys.length > 0 ? (
        <Inline space="space.075" shouldWrap alignBlock="center">
          <Text weight="bold">Linked Jira issues</Text>
          {result.correlatedIssueKeys.map((entry) => (
            <Tag key={entry.key} text={entry.key} color="teal" />
          ))}
        </Inline>
      ) : (
        <Text>No Jira issue keys were found.</Text>
      )}
      {result.findings.length === 0 ? (
        <EmptyState
          header="No findings"
          description="No delivery-risk findings for this change. The linked context checks out."
        />
      ) : (
        result.findings.map((finding) => (
          <Card key={finding.id} tone="surface" accent={finding.severity === 'high' ? 'amber' : 'teal'}>
          <Stack space="space.100">
            <Inline space="space.100">
              <Lozenge appearance={SEVERITY_APPEARANCE[finding.severity]}>
                {finding.severity}
              </Lozenge>
              {finding.confidenceTier ? (
                <Lozenge
                  appearance={
                    finding.confidenceTier === 'confirmed'
                      ? 'success'
                      : finding.confidenceTier === 'strong'
                        ? 'inprogress'
                        : 'default'
                  }
                >
                  {finding.confidenceTier} confidence
                </Lozenge>
              ) : null}
              <Badge appearance={finding.severity === 'high' ? 'danger' : 'information'}>
                {finding.id.split(':')[0]}
              </Badge>
            </Inline>
            <Heading size="xsmall">{finding.summary}</Heading>
            <Text>{finding.reason}</Text>
            {finding.confidenceTier ? (
              <ConfidenceMeter tier={finding.confidenceTier} />
            ) : null}
            {finding.confidenceBasis ? (
              <Text>
                Confidence basis ({finding.confidenceTier}):{' '}
                {finding.confidenceBasis.join('; ')}. Severity is how
                much this matters; confidence is how well the evidence
                supports it.
              </Text>
            ) : null}
            <Card tone="tealSoft">
              <Text>Recommendation: {finding.recommendation}</Text>
            </Card>
            {finding.evidence.map((evidence, index) =>
              evidence.url ? (
                <LinkButton
                  key={`${finding.id}-${evidence.recordId}-${index}`}
                  href={evidence.url}
                >
                  {evidence.label}
                </LinkButton>
              ) : (
                // Supplied-context evidence has no URL; show the label
                // rather than dropping the evidence silently. The
                // synthetic pull request id 0 is not shown to users.
                <Text key={`${finding.id}-${evidence.recordId}-${index}`}>
                  {evidence.label.replace(
                    /^Pull request #0: /,
                    'Supplied context: ',
                  )}
                </Text>
              ),
            )}
          </Stack>
          </Card>
        ))
      )}
      {result.warnings.map((warning, index) => (
        <SectionMessage key={`${warning}-${index}`} appearance="warning" title="Heads up">
          <Text>{warning}</Text>
        </SectionMessage>
      ))}
    </Stack>
    </Card>
  );
}




function IntelligencePanel({ result }) {
  const [step, setStep] = useState(0);
  if (!result || result.status !== 'ok' || !result.intelligence) return null;
  const intel = result.intelligence;
  const readiness = intel.mergeReadiness;
  const replay = intel.timelineReplay || [];
  const current = replay[Math.min(step, Math.max(0, replay.length - 1))];
  return (
    <Stack space="space.200">
      <Card tone="navySoft" accent={readiness.grade === 'ready' ? 'teal' : 'amber'}>
        <Stack space="space.150">
          <SectionTitle eyebrow="MERGE READINESS SCORE" title={`${readiness.score}/100 — ${readiness.label}`} />
          <ProgressBar value={readiness.score / 100} ariaLabel={`Merge readiness ${readiness.score} of 100`} />
          <Inline space="space.100" shouldWrap>
            <MetricTile label="Score" value={String(readiness.score)} tone="surface" />
            <MetricTile label="Blockers" value={String(readiness.blockers.length)} tone="amberSoft" />
            <MetricTile label="Blast radius" value={intel.blastRadius.level} tone="cyanSoft" />
          </Inline>
          {readiness.factors.length === 0 ? <Text>No deductions. No findings reduced the score.</Text> :
            readiness.factors.map((factor, i) => (
              <Inline key={`${factor.label}-${i}`} space="space.075" alignBlock="center">
                <Badge appearance="warning">{factor.points}</Badge><Text size="small">{factor.label}</Text>
              </Inline>
            ))}
        </Stack>
      </Card>
      <Card tone="surface" accent="cyan">
        <Stack space="space.150">
          <SectionTitle eyebrow="BLAST RADIUS MAP" title={`${intel.blastRadius.level} radius`}>{intel.blastRadius.summary}</SectionTitle>
          <Inline space="space.075" shouldWrap>
            {intel.blastRadius.nodes.map((node) => <Tag key={node.id} text={`${node.type}: ${node.label}`} color={node.type === 'sensitive-area' ? 'yellow' : 'teal'} />)}
          </Inline>
          <List type="unordered">
            {intel.blastRadius.edges.map((edge, i) => (
              <ListItem key={`${edge.from}-${edge.to}-${i}`}><Text size="small"><Code>{edge.from}</Code> {edge.relation} <Code>{edge.to}</Code></Text></ListItem>
            ))}
          </List>
        </Stack>
      </Card>
      <Card tone="cyanSoft">
        <Stack space="space.150">
          <SectionTitle eyebrow="RISK TIMELINE REPLAY" title="Replay the evidence" />
          {current ? (
            <Card tone="surface">
              <Stack space="space.050">
                <Inline space="space.075" alignBlock="center">
                  <Badge appearance="information">{current.step}</Badge>
                  <Lozenge appearance="accent-teal">{current.kind}</Lozenge>
                  <Code>{current.at}</Code>
                </Inline>
                <Text>{current.label}</Text>
                <Text size="small">Step {current.step} of {replay.length}</Text>
              </Stack>
            </Card>
          ) : <EmptyState header="No timeline events" description="No timestamped evidence to replay." />}
          <Inline space="space.100">
            <Button isDisabled={step <= 0} onClick={() => setStep((prev) => Math.max(0, prev - 1))}>Previous</Button>
            <Button isDisabled={step >= replay.length - 1} onClick={() => setStep((prev) => Math.min(replay.length - 1, prev + 1))}>Next</Button>
          </Inline>
        </Stack>
      </Card>
      <Card tone="tealSoft" accent="teal">
        <Stack space="space.150">
          <SectionTitle eyebrow="SMART REVIEWER ROUTING" title="Who should review" />
          {intel.reviewerRouting.map((route) => (
            <Card key={route.role} tone="surface">
              <Inline space="space.075" shouldWrap alignBlock="center">
                <Lozenge appearance={route.priority === 'required' ? 'warning' : 'information'}>{route.priority}</Lozenge>
                <Text weight="bold">{route.role}</Text>
              </Inline>
              <Text size="small">{route.reason} Evidence: {route.evidence}.</Text>
            </Card>
          ))}
        </Stack>
      </Card>
    </Stack>
  );
}

/**
 * Engineering investigation and decision-support report. Same
 * sections as the agent and MCP output. Empty sections say so.
 * Decisions confirmed in this dashboard session are listed from
 * local state; the analysis itself records none.
 */
function InvestigationReport({ result, decisions }) {
  if (!result || result.status !== 'ok' || !result.report) return null;
  const report = result.report;
  return (
    <Card tone="surface" accent="cyan">
    <Stack space="space.200">
      <SectionTitle eyebrow="VANTIQ INCIDENT ROOM" title="Investigation report">
        Evidence, changes and next actions for this change, in one place.
      </SectionTitle>
      <Stack space="space.050">
        <Text>
          Pull request summary: {report.pullRequestSummary.title} (
          {report.pullRequestSummary.state}
          {report.pullRequestSummary.sourceBranch
            ? `, branch ${report.pullRequestSummary.sourceBranch}`
            : ''}
          ), analysed at {report.pullRequestSummary.analysedAt}.
        </Text>
      </Stack>
      <Stack space="space.050">
        <SectionTitle eyebrow="JIRA" title="Linked issues and current states" />
        {report.linkedIssues.length === 0 ? (
          <Text>{report.linkedIssuesMessage}</Text>
        ) : (
          report.linkedIssues.map((issue) => (
            <Card key={issue.key} tone={issue.blocked ? 'amberSoft' : 'navySoft'} accent={issue.blocked ? 'amber' : undefined}>
              <Stack space="space.050">
                <Inline space="space.075" shouldWrap alignBlock="center">
                  <Tag text={issue.key} color="blue" />
                  <Lozenge appearance={issue.blocked ? 'removed' : 'inprogress'}>{issue.status}</Lozenge>
                  {issue.blocked ? <Lozenge appearance="warning">blocked</Lozenge> : null}
                  <Text weight="bold">{issue.summary}</Text>
                </Inline>
                <Text size="small">Priority {issue.priority}. Last updated {issue.updatedAt}.</Text>
              </Stack>
            </Card>
          ))
        )}
      </Stack>
      <Stack space="space.050">
        <SectionTitle eyebrow="EVIDENCE" title="Evidence timeline" />
        {report.evidenceTimeline.length === 0 ? (
          <Text>{report.evidenceTimelineMessage}</Text>
        ) : (
          <List type="unordered">
            {report.evidenceTimeline.map((event, index) => (
              <ListItem key={`${event.at}-${index}`}>
                <Text><Code>{event.at}</Code> [{event.source}] {event.label}</Text>
              </ListItem>
            ))}
          </List>
        )}
      </Stack>
      <Stack space="space.050">
        <SectionTitle eyebrow="CHANGE DETECTION" title="What changed since the last analysis" />
        <Text>{report.changes.message}</Text>
        {report.changes.changes.map((change) => (
          <Text key={`${change.type}-${change.subject}`}>
            {change.message}
          </Text>
        ))}
      </Stack>
      <Stack space="space.050">
        <SectionTitle eyebrow="SENSITIVE PATHS" title="Files and sensitive paths affected" />
        <Text>{report.filesAndSensitivePaths.message}</Text>
        {report.filesAndSensitivePaths.sensitivePaths.map((entry) => (
          <Card key={entry.criticalPath} tone="amberSoft" accent="amber">
            <Stack space="space.050">
              <Inline space="space.075" alignBlock="center"><Lozenge appearance="warning">sensitive</Lozenge><Code>{entry.criticalPath}</Code></Inline>
              <Text size="small">{entry.files.join(', ')}</Text>
            </Stack>
          </Card>
        ))}
        {report.filesAndSensitivePaths.changedFiles.length > 0 ? (
          <Text>
            Changed files:{' '}
            {report.filesAndSensitivePaths.changedFiles.join(', ')}
          </Text>
        ) : null}
      </Stack>
      <Stack space="space.050">
        <SectionTitle eyebrow="NEXT STEPS" title="Recommended next actions" />
        <List type="unordered">
          {report.recommendedNextActions.map((action) => (
            <ListItem key={action}><Text>{action}</Text></ListItem>
          ))}
        </List>
      </Stack>
      <Stack space="space.050">
<SectionTitle eyebrow="DECISIONS" title="Reviewer decisions and resolution status" />
        {decisions && decisions.length > 0 ? (
          decisions.map((decision, index) => (
            <Text key={`${decision}-${index}`}>Confirmed: {decision}</Text>
          ))
        ) : (
          <Text>
            No reviewer decisions confirmed in this session yet.
          </Text>
        )}
        {report.reviewerDecisions.unresolved.length === 0 ? (
          <Text>Nothing remains unresolved in this analysis.</Text>
        ) : (
          report.reviewerDecisions.unresolved.map((item) => (
            <Text key={item}>Unresolved: {item}</Text>
          ))
        )}
      </Stack>
    </Stack>
    </Card>
  );
}

/**
 * Organisational knowledge: related Confluence pages found during
 * context retrieval. Empty and unavailable states are shown as the
 * backend reported them, never dressed up as results.
 */
function Knowledge({ result }) {
  if (!result || result.status !== 'ok') return null;
  return (
    <Card tone="cyanSoft">
    <Stack space="space.150">
      <SectionTitle eyebrow="CONFLUENCE" title="Related knowledge" />
      {result.knowledge && result.knowledge.length > 0 ? (
        result.knowledge.map((page) => (
          <Card key={page.id} tone="surface">
          <Stack space="space.050">
            <LinkButton href={page.url}>{page.title}</LinkButton>
            <Text>
              {page.spaceName ? `Space: ${page.spaceName}. ` : ''}
              {page.matchedTerms && page.matchedTerms.length > 0
                ? `Matched: ${page.matchedTerms.join(', ')}.`
                : ''}
            </Text>
            {page.excerpt ? <Text>{page.excerpt}</Text> : null}
          </Stack>
          </Card>
        ))
      ) : (
        <EmptyState header="No related pages" description={result.knowledgeMessage} />
      )}
    </Stack>
    </Card>
  );
}

/**
 * Connected organisational context from relationship mapping. The
 * heading says Teamwork Graph only when the backend actually read
 * graph relationships; otherwise it says connected context and the
 * message explains why.
 */
function ConnectedContext({ result }) {
  if (!result || result.status !== 'ok' || !result.connectedContext) {
    return null;
  }
  const context = result.connectedContext;
  return (
    <Card tone="navySoft">
    <Stack space="space.150">
      <SectionTitle
        eyebrow={context.source === 'teamwork-graph' ? 'TEAMWORK GRAPH' : 'CONNECTED CONTEXT'}
        title={context.source === 'teamwork-graph' ? 'Connected context (Teamwork Graph)' : 'Connected context'}
      />
      <Text>{context.message}</Text>
      {context.relationships.length === 0 ? (
        <EmptyState header="No relationships returned" description="Nothing was invented to fill this space." />
      ) : context.relationships.map((relationship) => (
        <Card key={relationship.id} tone="surface">
          <Inline space="space.075" shouldWrap alignBlock="center">
            <Lozenge appearance="information">{relationship.fromType}</Lozenge>
            <Text weight="bold">{relationship.fromLabel}</Text>
            <Lozenge appearance="accent-teal">{relationship.relation}</Lozenge>
            <Lozenge appearance="information">{relationship.toType}</Lozenge>
            <Text weight="bold">{relationship.toLabel}</Text>
          </Inline>
        </Card>
      ))}
    </Stack>
    </Card>
  );
}

/**
 * Help resolve: human-confirmed Jira actions per linked issue.
 * Each action needs its own confirm step here; the backend refuses
 * anything without the literal confirmation flag. No agent or MCP
 * tool can perform these writes.
 */
function ResolutionActions({ result, onDecision, disabled }) {
  const [confirming, setConfirming] = useState(null);
  const [busyKey, setBusyKey] = useState(null);
  const [done, setDone] = useState({});
  const [error, setError] = useState(null);
  // Ref guard as well as state: UI Kit click events can queue on the
  // host before the disabled state propagates back, so a fast double
  // click must not post two comments or transitions.
  const actInFlightRef = useRef(false);

  if (
    !result ||
    result.status !== 'ok' ||
    !result.issues ||
    result.issues.length === 0
  ) {
    return null;
  }

  const act = async (action, issue) => {
    const key = `${action}:${issue.key}`;
    if (actInFlightRef.current) return;
    actInFlightRef.current = true;
    setBusyKey(key);
    setError(null);
    try {
      if (action === 'comment') {
        await invoke('addFindingsComment', {
          issueKey: issue.key,
          pullRequestTitle: result.pullRequest.title,
          pullRequestUrl: result.pullRequest.url,
          findings: result.findings,
          userConfirmed: true,
        });
        setDone((prev) => ({
          ...prev,
          [key]: `Findings comment added to ${issue.key}.`,
        }));
        if (onDecision) {
          onDecision(`Findings comment posted on ${issue.key}.`);
        }
      } else {
        const response = await invoke('transitionLinkedIssue', {
          issueKey: issue.key,
          userConfirmed: true,
        });
        setDone((prev) => ({
          ...prev,
          [key]:
            `${issue.key} moved to ` +
            `${response.transition.toStatus} ` +
            `(${response.transition.name}).`,
        }));
        if (onDecision) {
          onDecision(
            `${issue.key} status moved to ${response.transition.toStatus}.`,
          );
        }
      }
      setConfirming(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      actInFlightRef.current = false;
      setBusyKey(null);
    }
  };

  return (
    <Card tone="surface" accent="teal">
    <Stack space="space.150">
      <SectionTitle eyebrow="HELP RESOLVE" title="Confirmed Jira actions">
        Confirmed actions run as you in Jira. Nothing happens without
        your confirmation here.
      </SectionTitle>
      {result.issues.map((issue) => (
        <Card key={issue.key} tone="navySoft">
        <Stack space="space.100">
          <Inline space="space.075" shouldWrap alignBlock="center">
            <Tag text={issue.key} color="blue" />
            <Lozenge appearance="inprogress">{issue.status}</Lozenge>
            <Text weight="bold">{issue.summary}</Text>
          </Inline>
          {done[`comment:${issue.key}`] ? (
            <Text>{done[`comment:${issue.key}`]}</Text>
          ) : confirming === `comment:${issue.key}` ? (
            <>
              <Text>
                Add the {result.findings.length} finding(s) as a comment
                on {issue.key}?
              </Text>
              <Button
                appearance="primary"
                isDisabled={disabled || busyKey !== null}
                onClick={() => act('comment', issue)}
              >
                Confirm comment
              </Button>
              <Button
                isDisabled={disabled || busyKey !== null}
                onClick={() => setConfirming(null)}
              >
                Cancel
              </Button>
            </>
          ) : (
            <Button
              isDisabled={disabled || busyKey !== null || result.findings.length === 0}
              onClick={() => setConfirming(`comment:${issue.key}`)}
            >
              Comment findings on {issue.key}
            </Button>
          )}
          {done[`transition:${issue.key}`] ? (
            <Text>{done[`transition:${issue.key}`]}</Text>
          ) : confirming === `transition:${issue.key}` ? (
            <>
              <Text>
                Move {issue.key} to an in-progress status, if its
                workflow allows it from {issue.status}?
              </Text>
              <Button
                appearance="primary"
                isDisabled={disabled || busyKey !== null}
                onClick={() => act('transition', issue)}
              >
                Confirm transition
              </Button>
              <Button
                isDisabled={disabled || busyKey !== null}
                onClick={() => setConfirming(null)}
              >
                Cancel
              </Button>
            </>
          ) : (
            <Button
              isDisabled={disabled || busyKey !== null}
              onClick={() => setConfirming(`transition:${issue.key}`)}
            >
              Move {issue.key} to in progress
            </Button>
          )}
        </Stack>
        </Card>
      ))}
      {error ? (
        <SectionMessage appearance="error" title="Action failed">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}
    </Stack>
    </Card>
  );
}

/**
 * Engineering intelligence summary for the dashboard. Session counts
 * cover analyses run on this page only and are never stored. The
 * project summary is live Jira data for the chosen project.
 */
function IntelligenceSummary({ sessionResults, defaultProjectKey, staleDays }) {
  const [projectKey, setProjectKey] = useState(defaultProjectKey || '');
  const [project, setProject] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const loadInFlightRef = useRef(false);
  // Product context can arrive after first render; adopt the default
  // project key then, unless the user has already typed one.
  useEffect(() => {
    if (defaultProjectKey) {
      setProjectKey((prev) => prev || defaultProjectKey);
    }
  }, [defaultProjectKey]);
  const bySeverity = {};
  const byRule = {};
  let findings = 0;
  for (const result of sessionResults) {
    for (const finding of result.findings || []) {
      findings += 1;
      bySeverity[finding.severity] = (bySeverity[finding.severity] || 0) + 1;
      const rule = finding.id.split(':')[0];
      byRule[rule] = (byRule[rule] || 0) + 1;
    }
  }

  const loadProject = async () => {
    if (loadInFlightRef.current) return;
    loadInFlightRef.current = true;
    setBusy(true);
    setError(null);
    try {
      setProject(
        await invoke('getProjectIntelligence', { projectKey, staleDays }),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Summary failed.');
    } finally {
      loadInFlightRef.current = false;
      setBusy(false);
    }
  };

  return (
    <Card tone="navySoft" accent="cyan">
    <Stack space="space.150">
      <SectionTitle eyebrow="ENGINEERING INTELLIGENCE" title="Summary" />
      <Inline space="space.100" shouldWrap>
        <MetricTile label="Changes checked this session" value={String(sessionResults.length)} tone="surface" />
        <MetricTile label="Findings this session" value={String(findings)} tone="amberSoft" />
        <MetricTile label="Rules triggered" value={String(Object.keys(byRule).length)} tone="tealSoft" />
      </Inline>
      <Text>
        This session only: {sessionResults.length}{' '}
        change(s) checked, {findings} finding(s)
        {Object.keys(bySeverity).length > 0
          ? ` (${Object.entries(bySeverity)
              .map(([severity, count]) => `${severity}: ${count}`)
              .join(', ')})`
          : ''}
        {Object.keys(byRule).length > 0
          ? `. By rule: ${Object.entries(byRule)
              .map(([rule, count]) => `${rule}: ${count}`)
              .join(', ')}`
          : ''}
        .
      </Text>
      <Label labelFor="summary-project-key">Project key for live summary</Label>
      <Textfield
        id="summary-project-key"
        placeholder="e.g. CG"
        value={projectKey}
        onChange={(event) => setProjectKey(event.target.value)}
      />
      <LoadingButton appearance="primary" isLoading={busy} isDisabled={busy} onClick={loadProject}>
        Load live project summary
      </LoadingButton>
      {project ? (
        <Stack space="space.050">
          <Text>{project.message}</Text>
          <Inline space="space.100" shouldWrap>
            <MetricTile label="Open" value={String(project.open)} tone="surface" />
            <MetricTile label="Done" value={String(project.done)} tone="tealSoft" />
            <MetricTile label="Blocked" value={String(project.blocked)} tone="amberSoft" />
            <MetricTile label="Stale" value={String(project.stale)} tone="cyanSoft" />
          </Inline>
          {project.byStatus.length > 0 ? (
            <Text>
              By status:{' '}
              {project.byStatus
                .map((entry) => `${entry.status}: ${entry.count}`)
                .join(', ')}
              .
            </Text>
          ) : null}
          {project.attention.map((issue) => (
            <Card key={issue.key} tone="amberSoft" accent="amber">
              <Inline space="space.075" shouldWrap alignBlock="center">
                <Tag text={issue.key} color="yellow" />
                <Lozenge appearance="warning">{issue.status}</Lozenge>
                <Text weight="bold">{issue.summary}</Text>
              </Inline>
              <Text size="small">Needs attention: {issue.reasons.join(', ')}.</Text>
            </Card>
          ))}
        </Stack>
      ) : null}
      {error ? (
        <SectionMessage appearance="error" title="Summary failed">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}
    </Stack>
    </Card>
  );
}


function FollowUp({ result, defaultProjectKey, onDecision, disabled }) {
  const [projectKey, setProjectKey] = useState(defaultProjectKey || '');
  const [issueType, setIssueType] = useState('Task');
  const [summary, setSummary] = useState('');
  const [description, setDescription] = useState('');
  const [previewLoaded, setPreviewLoaded] = useState(false);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState(null);
  const [error, setError] = useState(null);
  const [linkConfirming, setLinkConfirming] = useState(false);
  const [linking, setLinking] = useState(false);
  const [linked, setLinked] = useState(null);
  // Ref guards alongside state, for queued UI Kit click events (see
  // ResolutionActions): one confirmation must create at most one issue.
  const previewInFlightRef = useRef(false);
  const createInFlightRef = useRef(false);
  const linkInFlightRef = useRef(false);
  // Adopt a late-arriving default project key unless already typed.
  useEffect(() => {
    if (defaultProjectKey) {
      setProjectKey((prev) => prev || defaultProjectKey);
    }
  }, [defaultProjectKey]);

  if (!result || result.status !== 'ok' || result.findings.length === 0) {
    return null;
  }
  if (created) {
    const originalKeys = (result.issues || []).map((issue) => issue.key);
    const link = async () => {
      if (linkInFlightRef.current) return;
      linkInFlightRef.current = true;
      setLinking(true);
      setError(null);
      try {
        const response = await invoke('linkFollowUp', {
          followUpKey: created.key,
          issueKeys: originalKeys,
          userConfirmed: true,
        });
        setLinked(response.linkedIssueKeys);
        if (onDecision) {
          onDecision(
            `Follow-up ${created.key} linked to ` +
              `${response.linkedIssueKeys.join(', ')}.`,
          );
        }
        setLinkConfirming(false);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Linking failed.');
      } finally {
        linkInFlightRef.current = false;
        setLinking(false);
      }
    };
    return (
      <Card tone="tealSoft" accent="teal">
      <Stack space="space.150">
        <SectionMessage appearance="success" title="Follow-up created">
          {created.url ? (
            <Text>
              Created Jira issue{' '}
              <LinkButton href={created.url}>{created.key}</LinkButton>{' '}
              from these findings.
            </Text>
          ) : (
            <Text>
              Created Jira issue {created.key} from these findings.
            </Text>
          )}
        </SectionMessage>
        {linked ? (
          <Text>
            {created.key} linked to {linked.join(', ')}.
          </Text>
        ) : originalKeys.length > 0 && created.key && !created.key.startsWith('(') ? (
          linkConfirming ? (
            <>
              <Text>
                Link {created.key} to {originalKeys.join(', ')} with a
                Relates link? This runs as you.
              </Text>
              <Button
                appearance="primary"
                isDisabled={disabled || linking}
                onClick={link}
              >
                {linking ? 'Linking…' : 'Confirm link'}
              </Button>
              <Button
                isDisabled={disabled || linking}
                onClick={() => setLinkConfirming(false)}
              >
                Cancel
              </Button>
            </>
          ) : (
            <Button isDisabled={disabled} onClick={() => setLinkConfirming(true)}>
              Link follow-up to original issue
            </Button>
          )
        ) : null}
        {error ? (
          <SectionMessage appearance="error" title="Linking failed">
            <Text>{error}</Text>
          </SectionMessage>
        ) : null}
      </Stack>
      </Card>
    );
  }

  const create = async () => {
    // Guard against double clicks: one confirmation, one issue.
    if (createInFlightRef.current) return;
    createInFlightRef.current = true;
    setCreating(true);
    setError(null);
    try {
      const response = await invoke('createFollowUp', {
        projectKey,
        issueType,
        summary,
        description,
        pullRequestTitle: result.pullRequest.title,
        pullRequestUrl: result.pullRequest.url,
        findings: result.findings,
        // Only this explicit confirm step may send the literal true.
        userConfirmed: true,
      });
      setCreated({
        key: response.createdIssueKey || '(key not returned)',
        url: response.createdIssueUrl || null,
      });
      if (onDecision && response.createdIssueKey) {
        onDecision(`Follow-up issue ${response.createdIssueKey} created.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Creation failed.');
    } finally {
      createInFlightRef.current = false;
      setCreating(false);
    }
  };

  const loadPreview = async () => {
    if (previewInFlightRef.current) return;
    previewInFlightRef.current = true;
    setPreviewBusy(true);
    setError(null);
    try {
      const draft = await invoke('previewFollowUp', {
        projectKey,
        issueType,
        pullRequestTitle: result.pullRequest.title,
        pullRequestUrl: result.pullRequest.url,
        findings: result.findings,
      });
      setSummary(draft.summary || '');
      setDescription(draft.description || '');
      setIssueType(draft.issueType || 'Task');
      setPreviewLoaded(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Preview failed.');
    } finally {
      previewInFlightRef.current = false;
      setPreviewBusy(false);
    }
  };

  return (
    <Card tone="surface" accent="amber">
    <Stack space="space.150">
      <SectionTitle eyebrow="FOLLOW-UP" title="Create a follow-up issue">
        Preview, edit, then confirm. Nothing is created until you confirm.
      </SectionTitle>
      <Label labelFor="project-key">Project key</Label>
      <Textfield
        id="project-key"
        placeholder="e.g. CG"
        value={projectKey}
        isDisabled={creating}
        onChange={(event) => setProjectKey(event.target.value)}
      />
      {!previewLoaded ? (
        <LoadingButton isLoading={previewBusy} isDisabled={disabled || previewBusy} onClick={loadPreview}>
          Preview and edit follow-up
        </LoadingButton>
      ) : (
        <>
          <Text>
            Review and edit the follow-up before confirming. Nothing is
            created until you confirm.
          </Text>
          <Label labelFor="follow-up-summary">Summary</Label>
          <Textfield
            id="follow-up-summary"
        placeholder="Follow-up summary"
            value={summary}
            isDisabled={creating}
            onChange={(event) => setSummary(event.target.value)}
          />
          <Label labelFor="follow-up-description">Description</Label>
          <TextArea
            id="follow-up-description"
        placeholder="What needs to happen, and why"
            value={description}
            isDisabled={creating}
            onChange={(event) => setDescription(event.target.value)}
          />
          <Label labelFor="follow-up-type">Issue type</Label>
          <Textfield
            id="follow-up-type"
        placeholder="Task"
            value={issueType}
            isDisabled={creating}
            onChange={(event) => setIssueType(event.target.value)}
          />
        </>
      )}
      {!confirming ? (
        <Button
          isDisabled={disabled || !previewLoaded}
          onClick={() => setConfirming(true)}
        >
          Create follow-up issue from findings
        </Button>
      ) : (
        <>
          <Text>
            Create one Jira issue in {projectKey || '(no project)'} titled
            “{summary}”, listing {result.findings.length} finding(s)?
            This runs as you.
          </Text>
          <Button appearance="primary" isDisabled={disabled || creating} onClick={create}>
            {creating ? 'Creating…' : 'Confirm creation'}
          </Button>
          <Button isDisabled={disabled || creating} onClick={() => setConfirming(false)}>
            Cancel
          </Button>
        </>
      )}
      {error ? (
        <SectionMessage appearance="error" title="Follow-up failed">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}
    </Stack>
    </Card>
  );
}

/**
 * Audit log of confirmed actions, stored in Forge storage.
 * Latest entries first. Read-only display.
 */
function AuditLog() {
  const [entries, setEntries] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const loadInFlightRef = useRef(false);
  const load = async () => {
    if (loadInFlightRef.current) return;
    loadInFlightRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const response = await invoke('getAuditLog', {});
      setEntries(response.entries || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Audit log failed.');
    } finally {
      loadInFlightRef.current = false;
      setBusy(false);
    }
  };
  return (
    <Card tone="surface">
    <Stack space="space.150">
      <SectionTitle eyebrow="AUDIT LOG" title="Confirmed actions" />
      <Text>
        Every action a human confirms here is recorded with its time,
        issue keys and finding ids. Latest 50 entries are kept.
      </Text>
      <LoadingButton isLoading={busy} isDisabled={busy} onClick={load}>
        Load audit log
      </LoadingButton>
      {entries !== null && entries.length === 0 ? (
        <EmptyState header="No confirmed actions yet" description="Actions you confirm here will be recorded with their time and outcome." />
      ) : null}
      {(entries || []).map((entry) => (
        <Card key={entry.id} tone="navySoft">
          <Inline space="space.075" shouldWrap alignBlock="center">
            <Code>{entry.at}</Code>
            <Lozenge appearance="accent-teal">{entry.action}</Lozenge>
            <Text>{entry.outcome}</Text>
          </Inline>
          {entry.issueKeys && entry.issueKeys.length > 0 ? (
            <Text size="small">Issues: {entry.issueKeys.join(', ')}.</Text>
          ) : null}
          {entry.findingIds && entry.findingIds.length > 0 ? (
            <Text size="small">Findings: {entry.findingIds.join(', ')}.</Text>
          ) : null}
        </Card>
      ))}
      {error ? (
        <SectionMessage appearance="error" title="Audit log failed">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}
    </Stack>
    </Card>
  );
}

export function VantiqApp({ mode }) {
  const context = useProductContext();
  const [status, setStatus] = useState(null);
  const [workspace, setWorkspace] = useState('');
  const [repository, setRepository] = useState('');
  const [pullRequestId, setPullRequestId] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [sourceBranch, setSourceBranch] = useState('');
  const [staleDays, setStaleDays] = useState('14');
  const [requireWorkItem, setRequireWorkItem] = useState(true);
  const [workspaces, setWorkspaces] = useState([]);
  const [repositories, setRepositories] = useState([]);
  const [workspaceListState, setWorkspaceListState] = useState('idle');
  const [workspaceListError, setWorkspaceListError] = useState(null);
  const [repositoryListState, setRepositoryListState] = useState('idle');
  const [repositoryListError, setRepositoryListError] = useState(null);
  const [recentSelections, setRecentSelections] = useState([]);
  const [result, setResult] = useState(null);
  const [sessionResults, setSessionResults] = useState([]);
  const [decisions, setDecisions] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [resultSeq, setResultSeq] = useState(0);
  const repoRequestRef = useRef(0);
  const workspaceRequestRef = useRef(0);
  // Mirror of resultSeq for async completions: a confirmed action
  // that finishes after a newer analysis must not have its decision
  // attributed to the new result.
  const resultSeqRef = useRef(0);
  // One analysis or connect at a time, guarded by ref as well as the
  // busy state (queued UI Kit click events can outrun disabled state).
  const inFlightRef = useRef(false);
  const prefilledIssueRef = useRef(null);

  const issueKey = context?.extension?.issue?.key;
  const projectKey =
    context?.extension?.project?.key ||
    (issueKey ? issueKey.split('-')[0] : '');

  useEffect(() => {
    invoke('getStatus')
      .then((response) =>
        setStatus(
          response && typeof response === 'object'
            ? response
            : { bitbucketConnected: false },
        ),
      )
      .catch((err) =>
        setStatus({
          bitbucketConnected: false,
          bitbucketError:
            err instanceof Error ? err.message : 'Bitbucket check failed.',
        }),
      );
  }, []);

  const loadWorkspaces = () => {
    const requestId = ++workspaceRequestRef.current;
    setWorkspaceListState('loading');
    setWorkspaceListError(null);
    invoke('listBitbucketWorkspaces', {})
      .then((response) => {
        if (workspaceRequestRef.current !== requestId) return;
        setWorkspaces(response.workspaces || []);
        if (response.needsAuthorisation) {
          setWorkspaceListState('needs-authorisation');
        } else if (response.error) {
          setWorkspaceListState('error');
          setWorkspaceListError(response.error);
        } else {
          setWorkspaceListState('ready');
        }
      })
      .catch((err) => {
        if (workspaceRequestRef.current !== requestId) return;
        setWorkspaces([]);
        setWorkspaceListState('error');
        setWorkspaceListError(
          err instanceof Error ? err.message : 'Workspace list failed.',
        );
      });
  };

  useEffect(() => {
    if (!status || !status.bitbucketConnected) return;
    loadWorkspaces();
  }, [status]);

  const loadRepositories = (slug) => {
    const requestId = ++repoRequestRef.current;
    setRepositoryListState('loading');
    setRepositoryListError(null);
    invoke('listBitbucketRepositories', { workspace: slug })
      .then((response) => {
        if (repoRequestRef.current !== requestId) return;
        setRepositories(response.repositories || []);
        if (response.needsAuthorisation) {
          setRepositoryListState('needs-authorisation');
        } else if (response.error) {
          setRepositoryListState('error');
          setRepositoryListError(response.error);
        } else {
          setRepositoryListState('ready');
        }
      })
      .catch((err) => {
        if (repoRequestRef.current !== requestId) return;
        setRepositories([]);
        setRepositoryListState('error');
        setRepositoryListError(
          err instanceof Error ? err.message : 'Repository list failed.',
        );
      });
  };

  // Any workspace change invalidates the repository list at once:
  // an in-flight request for the old workspace must not land under
  // the new one during the debounce window, and the old list must
  // not stay selectable while the new one loads.
  const invalidateRepositories = (slug) => {
    repoRequestRef.current += 1;
    setRepositories([]);
    setRepositoryListError(null);
    setRepositoryListState(
      slug.trim().length >= 2 && status && status.bitbucketConnected
        ? 'loading'
        : 'idle',
    );
  };

  const chooseWorkspace = (slug) => {
    setWorkspace(slug);
    setRepository('');
    invalidateRepositories(slug);
  };

  // Repository selector follows the workspace value however it was
  // set: selector, recent selection, or manual typing (debounced).
  useEffect(() => {
    if (!status || !status.bitbucketConnected) return undefined;
    const slug = workspace.trim();
    if (slug.length < 2) return undefined;
    const timer = setTimeout(() => loadRepositories(slug), 700);
    return () => clearTimeout(timer);
  }, [workspace, status]);

  useEffect(() => {
    // Issue panel: prefill the supplied-context path with this issue so
    // the panel does real work even before Bitbucket is connected.
    // Prefill once per issue: clearing the field must not refill it,
    // and a title the user typed is never overwritten. If the panel
    // moves to another issue and the title is still the old prefill,
    // it follows the new issue.
    if (mode !== 'panel' || !issueKey) return;
    if (prefilledIssueRef.current === issueKey) return;
    const previousPrefill = prefilledIssueRef.current
      ? `${prefilledIssueRef.current} change under review`
      : null;
    if (!title || title === previousPrefill) {
      setTitle(`${issueKey} change under review`);
    }
    prefilledIssueRef.current = issueKey;
  }, [mode, issueKey, title]);

  // Decisions are recorded against the result that was on screen
  // when the action was confirmed. The handler captures that
  // result's sequence; if a newer analysis has since replaced it,
  // the decision is dropped here (the audit log still records the
  // action) instead of being attributed to the new result.
  const recordDecision = (seq) => (decision) => {
    if (resultSeqRef.current === seq) {
      setDecisions((prev) => [...prev, decision]);
    }
  };

  const connectBitbucket = async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const response = await invoke('connectBitbucket', {});
      if (response && response.bitbucketConnected) {
        setStatus({ bitbucketConnected: true });
      } else {
        setStatus({
          bitbucketConnected: false,
          bitbucketError:
            'Bitbucket connection did not complete. Try connecting again.',
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connect failed.');
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  };

  const run = async (name, payload) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const response = await invoke(name, payload);
      if (!response || typeof response !== 'object') {
        throw new Error('Analysis returned no result. Try again.');
      }
      setDecisions([]);
      resultSeqRef.current += 1;
      setResultSeq(resultSeqRef.current);
      setResult(response);
      if (response.status === 'ok') {
        // Session-only dashboard counts. Snapshots are stored server-side.
        setSessionResults((prev) => [...prev, response]);
        const entry = {
          workspace: (payload.workspace || '').trim(),
          repository: (payload.repository || '').trim(),
        };
        if (
          name === 'analyzePullRequest' &&
          entry.workspace &&
          entry.repository
        ) {
          setRecentSelections((prev) =>
            [
              entry,
              ...prev.filter(
                (item) =>
                  item.workspace !== entry.workspace ||
                  item.repository !== entry.repository,
              ),
            ].slice(0, 5),
          );
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something failed.');
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  };

  // Blank means "use the backend default"; invalid values fall back there too.
  const staleDaysNumber = Number(staleDays);
  const staleDaysValue =
    staleDays.trim() === '' || !Number.isFinite(staleDaysNumber)
      ? undefined
      : Math.min(365, Math.max(0, Math.trunc(staleDaysNumber)));

  return (
    <Stack space="space.200">
      <Box xcss={{ backgroundColor: BRAND.navy, borderColor: BRAND.teal, borderWidth: '2px', borderStyle: 'solid', borderRadius: '16px', padding: 'space.300' }}>
        <Stack space="space.150">
          <Inline space="space.100" shouldWrap alignBlock="center">
            <Lozenge appearance="accent-teal">ENGINEERING INTELLIGENCE</Lozenge>
            <Lozenge appearance="warning">{mode === 'panel' ? 'ISSUE PANEL' : 'INCIDENT ROOM'}</Lozenge>
            {status ? (
              <Lozenge appearance={status.bitbucketConnected ? 'success' : 'warning'}>
                {status.bitbucketConnected ? 'Bitbucket connected' : 'Bitbucket not connected'}
              </Lozenge>
            ) : <Lozenge appearance="information">Checking connection</Lozenge>}
          </Inline>
          <Heading size="xlarge" color="color.text.inverse">VANTIQ</Heading>
          <Text size="large" weight="bold" color="color.text.inverse">
            A clearer view of engineering risk.
          </Text>
          <Text color="color.text.inverse">
            The VANTIQ Incident Room connects development activity in
            Bitbucket, project issues in Jira and organisational knowledge
            in Confluence to identify and explain delivery risk, then help
            resolve it with confirmed Jira actions. Findings flag missing
            context for a reviewer; they never claim a change is unsafe.
          </Text>
          <Inline space="space.075" shouldWrap>
            <Tag text="Jira" color="blue" />
            <Tag text="Bitbucket" color="teal" />
            <Tag text="Confluence" color="purple" />
            <Tag text="Rovo" color="green" />
            <Tag text="MCP" color="yellow" />
            <Tag text="Teamwork Graph" color="grey" />
          </Inline>
        </Stack>
      </Box>

      {status && !status.bitbucketConnected ? (
        <SectionMessage appearance="information" title="Bitbucket">
          <Text>
            Bitbucket is not connected yet. Connect it to analyse live pull
            requests, or use the supplied-context check below without it.
          </Text>
          {status.bitbucketError ? <Text>{status.bitbucketError}</Text> : null}
          <LoadingButton appearance="primary" isLoading={busy} isDisabled={busy} onClick={connectBitbucket}>
            Connect Bitbucket
          </LoadingButton>
        </SectionMessage>
      ) : null}

      <Card tone="surface">
      <Stack space="space.150">
      <SectionTitle eyebrow="ANALYSIS SETTINGS" title="How checks run" />
      <Label labelFor="stale-days">Stale after (days)</Label>
      <Textfield
        id="stale-days"
        placeholder="14"
        value={staleDays}
        onChange={(event) => setStaleDays(event.target.value)}
      />
      <Text>
        A linked issue not updated within this many days is flagged as
        stale. Leave at 14 for the default, or clear it to use the default.
      </Text>
      <Checkbox
        label="Require a linked work item (rule R-03)"
        isChecked={requireWorkItem}
        onChange={(event) =>
          setRequireWorkItem(event.target.checked)
        }
      />
      <Text>
        When this is on, a pull request with no linked Jira issue is
        flagged. Turn it off if your team does not require a work item
        on every change.
      </Text>
      </Stack>
      </Card>

      <Card tone="surface" accent="teal">
      <Stack space="space.150">
      <SectionTitle eyebrow="LIVE ANALYSIS" title="Analyse a Bitbucket pull request">
        Pick a workspace and repository, or type them. Manual entry always works.
      </SectionTitle>
      {recentSelections.length > 0 ? (
        <Stack space="space.050">
          <Text>Recent selections this session:</Text>
          {recentSelections.map((entry) => (
            <Button
              key={`${entry.workspace}/${entry.repository}`}
              onClick={() => {
                chooseWorkspace(entry.workspace);
                setRepository(entry.repository);
              }}
            >
              {entry.workspace}/{entry.repository}
            </Button>
          ))}
        </Stack>
      ) : null}
      {status && status.bitbucketConnected ? (
        <>
          <Label labelFor="workspace-select">Workspace selector</Label>
          {workspaceListState === 'loading' ? (
            <LoadingState label="Loading workspaces from Bitbucket" />
          ) : workspaceListState === 'needs-authorisation' ? (
            <Text>
              Bitbucket authorisation is needed before workspaces can
              be listed. Type the workspace below, or reconnect
              Bitbucket above.
            </Text>
          ) : workspaceListState === 'error' ? (
            <>
              <SectionMessage appearance="warning">
                <Text>
                  Workspace list could not be loaded: {workspaceListError}{' '}
                  Type the workspace below instead.
                </Text>
              </SectionMessage>
              <Button onClick={loadWorkspaces} iconBefore="refresh">Retry workspace list</Button>
            </>
          ) : workspaces.length === 0 ? (
            <Text>
              No workspaces were returned for this Bitbucket account.
              Type the workspace below instead.
            </Text>
          ) : (
            <Select
              inputId="workspace-select"
              placeholder="Choose a workspace"
              options={workspaces.map((entry) => ({
                label: entry.name,
                value: entry.slug,
              }))}
              value={
                workspace
                  ? {
                      label:
                        workspaces.find((entry) => entry.slug === workspace)
                          ?.name || workspace,
                      value: workspace,
                    }
                  : null
              }
              onChange={(option) =>
                chooseWorkspace(option ? option.value : '')
              }
            />
          )}
          <Label labelFor="repository-select">Repository selector</Label>
          {workspace.trim().length < 2 ? (
            <Text>Choose or type a workspace first.</Text>
          ) : repositoryListState === 'loading' ? (
            <LoadingState label="Loading repositories from Bitbucket" />
          ) : repositoryListState === 'needs-authorisation' ? (
            <Text>
              Bitbucket authorisation is needed before repositories
              can be listed. Type the repository below instead.
            </Text>
          ) : repositoryListState === 'error' ? (
            <>
              <SectionMessage appearance="warning">
                <Text>
                  Repository list could not be loaded:{' '}
                  {repositoryListError} Type the repository below
                  instead.
                </Text>
              </SectionMessage>
              <Button onClick={() => loadRepositories(workspace.trim())}>
                Retry repository list
              </Button>
            </>
          ) : repositories.length === 0 &&
            repositoryListState === 'ready' ? (
            <Text>
              No repositories were returned for this workspace. Type
              the repository below instead.
            </Text>
          ) : (
            <Select
              inputId="repository-select"
              placeholder="Choose a repository"
              options={repositories.map((entry) => ({
                label: entry.name,
                value: entry.slug,
              }))}
              value={
                repository
                  ? {
                      label:
                        repositories.find(
                          (entry) => entry.slug === repository,
                        )?.name || repository,
                      value: repository,
                    }
                  : null
              }
              onChange={(option) =>
                setRepository(option ? option.value : '')
              }
            />
          )}
        </>
      ) : (
        <Text>
          Workspace and repository selectors appear once Bitbucket is
          connected. Manual entry below always works.
        </Text>
      )}
      <Label labelFor="workspace">Workspace</Label>
      <Textfield
        id="workspace"
        placeholder="e.g. preshly90-dev"
        value={workspace}
        onChange={(event) => {
          setWorkspace(event.target.value);
          invalidateRepositories(event.target.value);
        }}
      />
      <Label labelFor="repository">Repository</Label>
      <Textfield
        id="repository"
        placeholder="e.g. contextguard-demo"
        value={repository}
        onChange={(event) => setRepository(event.target.value)}
      />
      <Label labelFor="pull-request-number">Pull request number</Label>
      <Textfield
        id="pull-request-number"
        placeholder="e.g. 3"
        value={pullRequestId}
        onChange={(event) => setPullRequestId(event.target.value)}
      />
      <LoadingButton
        appearance="primary"
        isLoading={busy}
        isDisabled={busy}
        onClick={() =>
          run('analyzePullRequest', {
            workspace,
            repository,
            pullRequestId: Number(pullRequestId),
            staleDays: staleDaysValue,
            requireWorkItem,
          })
        }
      >
        Analyse pull request
      </LoadingButton>
      </Stack>
      </Card>

      <Card tone="cyanSoft">
      <Stack space="space.150">
      <SectionTitle eyebrow="NO BITBUCKET NEEDED" title="Check supplied context against Jira">
        Paste the change details. VANTIQ checks them against live Jira issues.
      </SectionTitle>
      <Label labelFor="pull-request-title-include-the-jira-key-">Pull request title (include the Jira key, e.g. ABC-123)</Label>
      <Textfield
        id="pull-request-title-include-the-jira-key-"
        placeholder="e.g. CG-3 Migrate session storage"
        value={title}
        onChange={(event) => setTitle(event.target.value)}
      />
      <Label labelFor="description">Description</Label>
      <TextArea
        id="description"
        placeholder="Paste the pull request description"
        value={description}
        onChange={(event) => setDescription(event.target.value)}
      />
      <Label labelFor="source-branch">Source branch</Label>
      <Textfield
        id="source-branch"
        placeholder="e.g. feature/CG-3-session"
        value={sourceBranch}
        onChange={(event) => setSourceBranch(event.target.value)}
      />
      <LoadingButton
        appearance="primary"
        isLoading={busy}
        isDisabled={busy}
        onClick={() =>
          run('analyzeSuppliedContext', {
            title,
            description,
            sourceBranch,
            staleDays: staleDaysValue,
            requireWorkItem,
          })
        }
      >
        Check against Jira
      </LoadingButton>
      </Stack>
      </Card>

      {busy ? <LoadingState label="Analysing connected context" /> : null}
      {!result && !busy ? (
        <EmptyState
          header="No analysis yet"
          description="Analyse a pull request or check supplied context. Findings, evidence and the Incident Room report will appear here."
        />
      ) : null}
      {error ? (
        <SectionMessage appearance="error" title="Analysis failed">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}
      {result && result.status === 'needs-bitbucket-authorisation' ? (
        // Credentials can expire after the status check said
        // connected, when the connect banner above is hidden. Always
        // leave a reconnect path next to the warning it resolves.
        <SectionMessage appearance="information" title="Reconnect Bitbucket">
          <Text>
            Connect Bitbucket, then analyse the pull request again.
          </Text>
          <LoadingButton appearance="primary" isLoading={busy} isDisabled={busy} onClick={connectBitbucket}>
            Connect Bitbucket
          </LoadingButton>
        </SectionMessage>
      ) : null}
      <Findings result={result} />
      <IntelligencePanel key={`intel-${resultSeq}`} result={result} />
      <InvestigationReport result={result} decisions={decisions} />
      <Knowledge result={result} />
      <ConnectedContext result={result} />
      <ResolutionActions
        key={`resolution-${resultSeq}`}
        result={result}
        disabled={busy}
        onDecision={recordDecision(resultSeq)}
      />
      <FollowUp
        key={`followup-${resultSeq}`}
        result={result}
        defaultProjectKey={projectKey}
        disabled={busy}
        onDecision={recordDecision(resultSeq)}
      />
      {mode === 'global' ? <AuditLog /> : null}
      {mode === 'global' ? (
        <IntelligenceSummary
          sessionResults={sessionResults}
          defaultProjectKey={projectKey}
          staleDays={staleDaysValue}
        />
      ) : null}
      <Card tone="navySoft">
        <Inline space="space.100" shouldWrap alignBlock="center">
          <Lozenge appearance="accent-teal">VANTIQ</Lozenge>
          <Text size="small">
            Deterministic checks. Evidence first. Severity is how much a
            finding matters; confidence is how well the evidence supports it.
            Writes happen only after your confirmation.
          </Text>
        </Inline>
      </Card>
    </Stack>
  );
}
