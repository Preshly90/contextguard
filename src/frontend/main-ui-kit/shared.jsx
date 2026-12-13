import React, { useEffect, useState } from 'react';
import {
  Button,
  Checkbox,
  Heading,
  Inline,
  Label,
  LinkButton,
  Lozenge,
  SectionMessage,
  Select,
  Stack,
  Text,
  TextArea,
  Textfield,
  useProductContext,
} from '@forge/react';
import { invoke } from '@forge/bridge';

/**
 * ContextGuard UI Kit frontend, shared by the Jira global page and the
 * issue panel entries.
 *
 * Two honest paths:
 *   1. Live pull request analysis (needs the Bitbucket connection).
 *   2. Supplied-context analysis (title/description/branch typed by the
 *      user, checked against live Jira issues; no Bitbucket needed).
 *
 * This is the ContextGuard dashboard: risk reports, evidence,
 * recommendations and Jira actions. The global page is the dashboard
 * surface; the issue panel shares the same components.
 *
 * Every Jira write is a two-step confirm in this UI and this file is
 * the only place `userConfirmed: true` is ever sent.
 */

const SEVERITY_APPEARANCE = {
  high: 'removed',
  medium: 'inprogress',
  low: 'default',
  info: 'new',
};

function Findings({ result }) {
  if (!result) return null;
  if (result.status === 'needs-bitbucket-authorisation') {
    return (
      <SectionMessage appearance="warning" title="Bitbucket not connected">
        <Text>{result.summary}</Text>
      </SectionMessage>
    );
  }
  return (
    <Stack space="space.150">
      <Heading size="small">
        {result.pullRequest.id > 0
          ? `Pull request #${result.pullRequest.id}: ${result.pullRequest.title}`
          : result.pullRequest.title}
      </Heading>
      {result.correlatedIssueKeys.length > 0 ? (
        <Text>
          Linked Jira issues:{' '}
          {result.correlatedIssueKeys.map((entry) => entry.key).join(', ')}
        </Text>
      ) : (
        <Text>No Jira issue keys were found.</Text>
      )}
      {result.findings.length === 0 ? (
        <SectionMessage appearance="success" title="No findings">
          <Text>No delivery-risk findings for this change.</Text>
        </SectionMessage>
      ) : (
        result.findings.map((finding) => (
          <Stack key={finding.id} space="space.050">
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
              <Text>{finding.summary}</Text>
            </Inline>
            <Text>{finding.reason}</Text>
            {finding.confidenceBasis ? (
              <Text>
                Confidence basis ({finding.confidenceTier}):{' '}
                {finding.confidenceBasis.join('; ')}. Severity is how
                much this matters; confidence is how well the evidence
                supports it.
              </Text>
            ) : null}
            <Text>Recommendation: {finding.recommendation}</Text>
            {finding.evidence.map((evidence) =>
              evidence.url ? (
                <LinkButton key={`${finding.id}-${evidence.recordId}`} href={evidence.url}>
                  {evidence.label}
                </LinkButton>
              ) : null,
            )}
          </Stack>
        ))
      )}
      {result.warnings.map((warning) => (
        <SectionMessage key={warning} appearance="warning">
          <Text>{warning}</Text>
        </SectionMessage>
      ))}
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
    <Stack space="space.150">
      <Heading size="small">Investigation report</Heading>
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
        <Heading size="small">Linked Jira issues and current states</Heading>
        {report.linkedIssues.length === 0 ? (
          <Text>{report.linkedIssuesMessage}</Text>
        ) : (
          report.linkedIssues.map((issue) => (
            <Text key={issue.key}>
              {issue.key}: {issue.summary} Status: {issue.status}
              {issue.blocked ? ' (blocked)' : ''}. Priority:{' '}
              {issue.priority}. Last updated {issue.updatedAt}.
            </Text>
          ))
        )}
      </Stack>
      <Stack space="space.050">
        <Heading size="small">Evidence timeline</Heading>
        {report.evidenceTimeline.length === 0 ? (
          <Text>{report.evidenceTimelineMessage}</Text>
        ) : (
          report.evidenceTimeline.map((event, index) => (
            <Text key={`${event.at}-${index}`}>
              {event.at} [{event.source}] {event.label}
            </Text>
          ))
        )}
      </Stack>
      <Stack space="space.050">
        <Heading size="small">What changed since the last analysis</Heading>
        <Text>{report.changes.message}</Text>
        {report.changes.changes.map((change) => (
          <Text key={`${change.type}-${change.subject}`}>
            {change.message}
          </Text>
        ))}
      </Stack>
      <Stack space="space.050">
        <Heading size="small">Files and sensitive paths affected</Heading>
        <Text>{report.filesAndSensitivePaths.message}</Text>
        {report.filesAndSensitivePaths.sensitivePaths.map((entry) => (
          <Text key={entry.criticalPath}>
            {entry.criticalPath}: {entry.files.join(', ')}
          </Text>
        ))}
        {report.filesAndSensitivePaths.changedFiles.length > 0 ? (
          <Text>
            Changed files:{' '}
            {report.filesAndSensitivePaths.changedFiles.join(', ')}
          </Text>
        ) : null}
      </Stack>
      <Stack space="space.050">
        <Heading size="small">Recommended next actions</Heading>
        {report.recommendedNextActions.map((action) => (
          <Text key={action}>{action}</Text>
        ))}
      </Stack>
      <Stack space="space.050">
        <Heading size="small">
          Reviewer decisions and resolution status
        </Heading>
        {decisions && decisions.length > 0 ? (
          decisions.map((decision) => (
            <Text key={decision}>Confirmed: {decision}</Text>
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
    <Stack space="space.100">
      <Heading size="small">Related Confluence knowledge</Heading>
      {result.knowledge && result.knowledge.length > 0 ? (
        result.knowledge.map((page) => (
          <Stack key={page.id} space="space.050">
            <LinkButton href={page.url}>{page.title}</LinkButton>
            <Text>
              {page.spaceName ? `Space: ${page.spaceName}. ` : ''}
              {page.matchedTerms && page.matchedTerms.length > 0
                ? `Matched: ${page.matchedTerms.join(', ')}.`
                : ''}
            </Text>
            {page.excerpt ? <Text>{page.excerpt}</Text> : null}
          </Stack>
        ))
      ) : (
        <Text>{result.knowledgeMessage}</Text>
      )}
    </Stack>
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
    <Stack space="space.100">
      <Heading size="small">
        {context.source === 'teamwork-graph'
          ? 'Connected context (Teamwork Graph)'
          : 'Connected context'}
      </Heading>
      <Text>{context.message}</Text>
      {context.relationships.map((relationship) => (
        <Text key={relationship.id}>
          {relationship.fromType}: {relationship.fromLabel}{' '}
          {relationship.relation} {relationship.toType}:{' '}
          {relationship.toLabel}
        </Text>
      ))}
    </Stack>
  );
}

/**
 * Help resolve: human-confirmed Jira actions per linked issue.
 * Each action needs its own confirm step here; the backend refuses
 * anything without the literal confirmation flag. No agent or MCP
 * tool can perform these writes.
 */
function ResolutionActions({ result, onDecision }) {
  const [confirming, setConfirming] = useState(null);
  const [busyKey, setBusyKey] = useState(null);
  const [done, setDone] = useState({});
  const [error, setError] = useState(null);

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
    if (busyKey) return;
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
      setBusyKey(null);
    }
  };

  return (
    <Stack space="space.100">
      <Heading size="small">Help resolve</Heading>
      <Text>
        Confirmed actions run as you in Jira. Nothing happens without
        your confirmation here.
      </Text>
      {result.issues.map((issue) => (
        <Stack key={issue.key} space="space.050">
          <Text>
            {issue.key}: {issue.summary} ({issue.status})
          </Text>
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
                isDisabled={busyKey !== null}
                onClick={() => act('comment', issue)}
              >
                Confirm comment
              </Button>
              <Button
                isDisabled={busyKey !== null}
                onClick={() => setConfirming(null)}
              >
                Cancel
              </Button>
            </>
          ) : (
            <Button
              isDisabled={busyKey !== null || result.findings.length === 0}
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
                isDisabled={busyKey !== null}
                onClick={() => act('transition', issue)}
              >
                Confirm transition
              </Button>
              <Button
                isDisabled={busyKey !== null}
                onClick={() => setConfirming(null)}
              >
                Cancel
              </Button>
            </>
          ) : (
            <Button
              isDisabled={busyKey !== null}
              onClick={() => setConfirming(`transition:${issue.key}`)}
            >
              Move {issue.key} to in progress
            </Button>
          )}
        </Stack>
      ))}
      {error ? (
        <SectionMessage appearance="error">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}
    </Stack>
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
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      setProject(
        await invoke('getProjectIntelligence', { projectKey, staleDays }),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Summary failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack space="space.100">
      <Heading size="small">Engineering intelligence summary</Heading>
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
        value={projectKey}
        onChange={(event) => setProjectKey(event.target.value)}
      />
      <Button isDisabled={busy} onClick={loadProject}>
        Load live project summary
      </Button>
      {project ? (
        <Stack space="space.050">
          <Text>{project.message}</Text>
          <Text>
            Open: {project.open}. Done: {project.done}. Blocked:{' '}
            {project.blocked}. Stale: {project.stale}.
          </Text>
          <Text>
            By status:{' '}
            {project.byStatus
              .map((entry) => `${entry.status}: ${entry.count}`)
              .join(', ')}
            .
          </Text>
          {project.attention.map((issue) => (
            <Text key={issue.key}>
              {issue.key}: {issue.summary} ({issue.status}) needs
              attention: {issue.reasons.join(', ')}.
            </Text>
          ))}
        </Stack>
      ) : null}
      {error ? (
        <SectionMessage appearance="error">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}
    </Stack>
  );
}


function FollowUp({ result, defaultProjectKey, onDecision }) {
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

  if (!result || result.status !== 'ok' || result.findings.length === 0) {
    return null;
  }
  if (created) {
    const originalKeys = (result.issues || []).map((issue) => issue.key);
    const link = async () => {
      if (linking) return;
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
        setLinking(false);
      }
    };
    return (
      <Stack space="space.100">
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
        ) : originalKeys.length > 0 ? (
          linkConfirming ? (
            <>
              <Text>
                Link {created.key} to {originalKeys.join(', ')} with a
                Relates link? This runs as you.
              </Text>
              <Button
                appearance="primary"
                isDisabled={linking}
                onClick={link}
              >
                {linking ? 'Linking…' : 'Confirm link'}
              </Button>
              <Button
                isDisabled={linking}
                onClick={() => setLinkConfirming(false)}
              >
                Cancel
              </Button>
            </>
          ) : (
            <Button onClick={() => setLinkConfirming(true)}>
              Link follow-up to original issue
            </Button>
          )
        ) : null}
        {error ? (
          <SectionMessage appearance="error">
            <Text>{error}</Text>
          </SectionMessage>
        ) : null}
      </Stack>
    );
  }

  const create = async () => {
    // Guard against double clicks: one confirmation, one issue.
    if (creating) return;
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
      setCreating(false);
    }
  };

  const loadPreview = async () => {
    if (previewBusy) return;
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
      setPreviewBusy(false);
    }
  };

  return (
    <Stack space="space.100">
      <Heading size="small">Follow-up issue</Heading>
      <Label labelFor="project-key">Project key</Label>
      <Textfield
        id="project-key"
        value={projectKey}
        isDisabled={creating}
        onChange={(event) => setProjectKey(event.target.value)}
      />
      {!previewLoaded ? (
        <Button isDisabled={previewBusy} onClick={loadPreview}>
          {previewBusy ? 'Preparing preview…' : 'Preview and edit follow-up'}
        </Button>
      ) : (
        <>
          <Text>
            Review and edit the follow-up before confirming. Nothing is
            created until you confirm.
          </Text>
          <Label labelFor="follow-up-summary">Summary</Label>
          <Textfield
            id="follow-up-summary"
            value={summary}
            isDisabled={creating}
            onChange={(event) => setSummary(event.target.value)}
          />
          <Label labelFor="follow-up-description">Description</Label>
          <TextArea
            id="follow-up-description"
            value={description}
            isDisabled={creating}
            onChange={(event) => setDescription(event.target.value)}
          />
          <Label labelFor="follow-up-type">Issue type</Label>
          <Textfield
            id="follow-up-type"
            value={issueType}
            isDisabled={creating}
            onChange={(event) => setIssueType(event.target.value)}
          />
        </>
      )}
      {!confirming ? (
        <Button
          isDisabled={!previewLoaded}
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
          <Button appearance="primary" isDisabled={creating} onClick={create}>
            {creating ? 'Creating…' : 'Confirm creation'}
          </Button>
          <Button isDisabled={creating} onClick={() => setConfirming(false)}>
            Cancel
          </Button>
        </>
      )}
      {error ? (
        <SectionMessage appearance="error">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}
    </Stack>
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
  const load = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await invoke('getAuditLog', {});
      setEntries(response.entries || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Audit log failed.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Stack space="space.100">
      <Heading size="small">Confirmed action audit log</Heading>
      <Text>
        Every action a human confirms here is recorded with its time,
        issue keys and finding ids. Latest 50 entries are kept.
      </Text>
      <Button isDisabled={busy} onClick={load}>
        {busy ? 'Loading…' : 'Load audit log'}
      </Button>
      {entries !== null && entries.length === 0 ? (
        <Text>No confirmed actions have been recorded yet.</Text>
      ) : null}
      {(entries || []).map((entry) => (
        <Text key={entry.id}>
          {entry.at} [{entry.action}] {entry.outcome}
          {entry.findingIds && entry.findingIds.length > 0
            ? ` Findings: ${entry.findingIds.join(', ')}.`
            : ''}
        </Text>
      ))}
      {error ? (
        <SectionMessage appearance="error">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}
    </Stack>
  );
}

export function ContextGuardApp({ mode }) {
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

  const issueKey = context?.extension?.issue?.key;
  const projectKey =
    context?.extension?.project?.key ||
    (issueKey ? issueKey.split('-')[0] : '');

  useEffect(() => {
    invoke('getStatus')
      .then(setStatus)
      .catch(() => setStatus({ bitbucketConnected: false }));
  }, []);

  const loadWorkspaces = () => {
    setWorkspaceListState('loading');
    setWorkspaceListError(null);
    invoke('listBitbucketWorkspaces', {})
      .then((response) => {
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
    setRepositoryListState('loading');
    setRepositoryListError(null);
    invoke('listBitbucketRepositories', { workspace: slug })
      .then((response) => {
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
        setRepositories([]);
        setRepositoryListState('error');
        setRepositoryListError(
          err instanceof Error ? err.message : 'Repository list failed.',
        );
      });
  };

  const chooseWorkspace = (slug) => {
    setWorkspace(slug);
    setRepositories([]);
    setRepositoryListState('idle');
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
    if (mode === 'panel' && issueKey && !title) {
      setTitle(`${issueKey} change under review`);
    }
  }, [mode, issueKey, title]);

  const run = async (name, payload) => {
    setBusy(true);
    setError(null);
    try {
      const response = await invoke(name, payload);
      setResult(response);
      if (response && response.status === 'ok') {
        // Session-only dashboard counts. Snapshots are stored server-side.
        setSessionResults((prev) => [...prev, response]);
        if (name === 'analyzePullRequest' && payload.workspace) {
          const entry = {
            workspace: payload.workspace,
            repository: payload.repository,
          };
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
      setBusy(false);
    }
  };

  // Blank means "use the backend default"; invalid values fall back there too.
  const staleDaysValue =
    staleDays.trim() === '' ? undefined : Number(staleDays);

  return (
    <Stack space="space.200">
      <Heading size="medium">ContextGuard</Heading>
      <Text>
        Engineering intelligence. Connected context. Safer decisions.
      </Text>
      <Text>
        The ContextGuard dashboard connects development activity in
        Bitbucket, project issues in Jira and organisational knowledge
        in Confluence to identify and explain delivery risk, then help
        resolve it with confirmed Jira actions. Findings flag missing
        context for a reviewer; they never claim a change is unsafe.
      </Text>

      {status && !status.bitbucketConnected ? (
        <SectionMessage appearance="information" title="Bitbucket">
          <Text>
            Bitbucket is not connected yet. Connect it to analyse live pull
            requests, or use the supplied-context check below without it.
          </Text>
          {status.bitbucketError ? <Text>{status.bitbucketError}</Text> : null}
          <Button onClick={() => run('connectBitbucket', {})}>
            Connect Bitbucket
          </Button>
        </SectionMessage>
      ) : null}

      <Label labelFor="stale-days">Stale after (days)</Label>
      <Textfield
        id="stale-days"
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

      <Heading size="small">Analyse a Bitbucket pull request</Heading>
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
            <Text>Loading workspaces from Bitbucket…</Text>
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
              <Button onClick={loadWorkspaces}>Retry workspace list</Button>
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
                  ? { label: workspace, value: workspace }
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
            <Text>Loading repositories from Bitbucket…</Text>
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
                  ? { label: repository, value: repository }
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
        value={workspace}
        onChange={(event) => setWorkspace(event.target.value)}
      />
      <Label labelFor="repository">Repository</Label>
      <Textfield
        id="repository"
        value={repository}
        onChange={(event) => setRepository(event.target.value)}
      />
      <Label labelFor="pull-request-number">Pull request number</Label>
      <Textfield
        id="pull-request-number"
        value={pullRequestId}
        onChange={(event) => setPullRequestId(event.target.value)}
      />
      <Button
        appearance="primary"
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
      </Button>

      <Heading size="small">Or check supplied context against Jira</Heading>
      <Label labelFor="pull-request-title-include-the-jira-key-">Pull request title (include the Jira key, e.g. ABC-123)</Label>
      <Textfield
        id="pull-request-title-include-the-jira-key-"
        value={title}
        onChange={(event) => setTitle(event.target.value)}
      />
      <Label labelFor="description">Description</Label>
      <TextArea
        id="description"
        value={description}
        onChange={(event) => setDescription(event.target.value)}
      />
      <Label labelFor="source-branch">Source branch</Label>
      <Textfield
        id="source-branch"
        value={sourceBranch}
        onChange={(event) => setSourceBranch(event.target.value)}
      />
      <Button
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
      </Button>

      {error ? (
        <SectionMessage appearance="error">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}
      <Findings result={result} />
      <InvestigationReport result={result} decisions={decisions} />
      <Knowledge result={result} />
      <ConnectedContext result={result} />
      <ResolutionActions
        result={result}
        onDecision={(decision) =>
          setDecisions((prev) => [...prev, decision])
        }
      />
      <FollowUp
        result={result}
        defaultProjectKey={projectKey}
        onDecision={(decision) =>
          setDecisions((prev) => [...prev, decision])
        }
      />
      {mode === 'global' ? <AuditLog /> : null}
      {mode === 'global' ? (
        <IntelligenceSummary
          sessionResults={sessionResults}
          defaultProjectKey={projectKey}
          staleDays={staleDaysValue}
        />
      ) : null}
    </Stack>
  );
}
