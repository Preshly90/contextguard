# ContextGuard Privacy Policy

Last updated: 13 December 2026

ContextGuard is an Atlassian Forge platform. It connects development activity in Bitbucket, project issues in Jira and organisational knowledge in Confluence to identify and explain delivery risk for the person who ran the check.

## What ContextGuard reads

When you run a check, ContextGuard reads only what that check needs:

- From Jira, acting as you: the issues mentioned in the pull request, including their key, summary, status, priority, description, last-updated date, assignee and reporter names, and issue links. For the dashboard project summary, the most recently updated issues in a project you name.
- From Confluence, acting as you: search results for pages mentioning the linked issue keys or relevant terms, including page titles, spaces, links and short excerpts.
- From Teamwork Graph, acting as you and only where an admin has granted the read scopes: related work items, linked pull requests, goals and page contributor names for the issues and pages in the check.
- From Bitbucket, only if you connect it: the pull request you name, including its title, description, source branch, commit messages and the list of changed files. ContextGuard does not read file contents.
- Anything you type or paste into ContextGuard yourself, such as a pull request title, branch name, changed file paths, acceptance criteria or critical paths.

## What ContextGuard writes

ContextGuard writes to Jira only when you review the findings and confirm each action in the dashboard: creating a follow-up issue, commenting findings on a linked issue, moving a linked issue to an in-progress status, and linking a follow-up issue to the original. It makes no changes in Confluence or Bitbucket. Bitbucket and Confluence access is read-only, and Teamwork Graph access is read-only.

## What ContextGuard stores

ContextGuard stores no personal data and keeps no database. Analysis runs in memory for the length of the request and the findings are shown to you. Dashboard session counts live only in the open page. Nothing from your Jira issues, Confluence pages or pull requests is saved by the app.

## Bitbucket connection

Connecting Bitbucket uses OAuth through Atlassian. You authorise access on Bitbucket, and Atlassian holds the resulting tokens. ContextGuard never sees your Bitbucket password. You can disconnect at any time from your Atlassian account settings, and you can also revoke the authorisation in Bitbucket.

## Sharing

ContextGuard does not sell data and does not share your data with advertisers or analytics services. Requests go only to Atlassian services and, when you connect it, the Bitbucket API. Atlassian and Bitbucket process data under their own privacy policies.

## Contact

For questions about this policy, contact the developer through the support contact listed on the ContextGuard listing.
