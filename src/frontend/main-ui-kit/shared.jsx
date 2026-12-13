import React, { useEffect, useState } from 'react';
import {
  Button,
  Heading,
  Inline,
  Label,
  LinkButton,
  Lozenge,
  SectionMessage,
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
              {finding.confidence ? (
                <Text>confidence {finding.confidence}</Text>
              ) : null}
              <Text>{finding.summary}</Text>
            </Inline>
            <Text>{finding.reason}</Text>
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
function ResolutionActions({ result }) {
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
        This session only, nothing stored: {sessionResults.length}{' '}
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


function FollowUp({ result, defaultProjectKey }) {
  const [projectKey, setProjectKey] = useState(defaultProjectKey || '');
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
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Creation failed.');
    } finally {
      setCreating(false);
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
      {!confirming ? (
        <Button onClick={() => setConfirming(true)}>
          Create follow-up issue from findings
        </Button>
      ) : (
        <>
          <Text>
            Create one Jira issue in {projectKey || '(no project)'} listing{' '}
            {result.findings.length} finding(s)? This runs as you.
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
  const [result, setResult] = useState(null);
  const [sessionResults, setSessionResults] = useState([]);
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
        // Session-only dashboard counts. Analyses are never stored.
        setSessionResults((prev) => [...prev, response]);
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

      <Heading size="small">Analyse a Bitbucket pull request</Heading>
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
      <Knowledge result={result} />
      <ConnectedContext result={result} />
      <ResolutionActions result={result} />
      <FollowUp result={result} defaultProjectKey={projectKey} />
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
