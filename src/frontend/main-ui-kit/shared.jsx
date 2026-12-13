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
 * Follow-up issue creation is a two-step confirm in this UI and is the
 * only place `userConfirmed: true` is ever sent.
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

function FollowUp({ result, defaultProjectKey }) {
  const [projectKey, setProjectKey] = useState(defaultProjectKey || '');
  const [confirming, setConfirming] = useState(false);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState(null);
  const [error, setError] = useState(null);

  if (!result || result.status !== 'ok' || result.findings.length === 0) {
    return null;
  }
  if (created) {
    return (
      <SectionMessage appearance="success" title="Follow-up created">
        {created.url ? (
          <Text>
            Created Jira issue{' '}
            <LinkButton href={created.url}>{created.key}</LinkButton> from
            these findings.
          </Text>
        ) : (
          <Text>Created Jira issue {created.key} from these findings.</Text>
        )}
      </SectionMessage>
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
      setResult(await invoke(name, payload));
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
        Evidence-backed delivery-risk findings for a pull request, checked
        against its linked Jira issues. Findings flag missing context for a
        reviewer; they never claim a change is unsafe.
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
      <FollowUp result={result} defaultProjectKey={projectKey} />
    </Stack>
  );
}
