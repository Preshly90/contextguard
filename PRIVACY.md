# ContextGuard Privacy Policy

Last updated: 13 December 2026

ContextGuard is an Atlassian Forge platform. It connects development activity in Bitbucket, project issues in Jira and organisational knowledge in Confluence to identify and explain delivery risk for the person who ran the check.

## What ContextGuard reads

When you run a check, ContextGuard reads only what that check needs:

- From Jira, acting as you: the issues mentioned in the pull request, including their key, summary, status, priority, description, last-updated date, assignee and reporter names, and issue links. For the dashboard project summary, the most recently updated issues in a project you name.
- From Confluence, acting as you: search results for pages mentioning the linked issue keys or relevant terms, including page titles, spaces, links and short excerpts.
- From Teamwork Graph, acting as you and only where an admin has granted the read scopes: related work items, linked pull requests, goals and page contributor names for the issues and pages in the check.
- From Bitbucket, only if you connect it: the workspaces and repositories you can access, for the selectors, and the pull request you name, including its title, description, source branch, commit messages and the list of changed files. ContextGuard does not read file contents.
- Anything you type or paste into ContextGuard yourself, such as a pull request title, branch name, changed file paths, acceptance criteria or critical paths.

## What ContextGuard writes

ContextGuard writes to Jira only when you review the findings and confirm each action in the dashboard: creating a follow-up issue, commenting findings on a linked issue, moving a linked issue to an in-progress status, and linking a follow-up issue to the original. It makes no changes in Confluence or Bitbucket. Bitbucket and Confluence access is read-only, and Teamwork Graph access is read-only.

## What ContextGuard stores

For change detection, each analysis stores one small snapshot per pull request in Atlassian Forge storage, inside your site's app installation. A snapshot contains only the Bitbucket workspace, repository and pull request number, the linked Jira issue keys with their status and blocked state, the changed file paths that matched a critical path, the finding rule ids and severities, and the analysis timestamp. It contains no names, no issue summaries or descriptions, no file contents and no tokens.

The next analysis of the same pull request compares against the snapshot and reports what changed, for example an issue reopened or a dependency becoming blocked. Each analysis overwrites the previous snapshot, so only the latest snapshot per pull request is kept. Snapshots stay until the next analysis overwrites them or the app is uninstalled. Dashboard session counts and recent workspace selections live only in the open page.

ContextGuard also keeps an audit log of actions a human confirms in the dashboard, in the same Forge storage. Each entry holds the action type, the timestamp, the Atlassian account id of the person who confirmed, the Jira issue keys involved, the finding ids, and a short outcome line. It holds no issue summaries, descriptions or file contents. Only the latest 50 entries are kept; older entries are dropped as new ones arrive. The audit log is shown on the dashboard to users of the site.

## Bitbucket connection

Connecting Bitbucket uses OAuth through Atlassian. You authorise access on Bitbucket, and Atlassian holds the resulting tokens. ContextGuard never sees your Bitbucket password. You can disconnect at any time from your Atlassian account settings, and you can also revoke the authorisation in Bitbucket.

## Sharing

ContextGuard does not sell data and does not share your data with advertisers or analytics services. Requests go only to Atlassian services and, when you connect it, the Bitbucket API. Atlassian and Bitbucket process data under their own privacy policies.

## Contact

For questions about this policy, contact the developer through the support contact listed on the ContextGuard listing.
