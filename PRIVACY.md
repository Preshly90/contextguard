# ContextGuard Privacy Policy

Last updated: 13 December 2026

ContextGuard is an Atlassian Forge app for Jira. It checks a Bitbucket pull request against the Jira issues it mentions and reports delivery-risk findings to the person who ran the check.

## What ContextGuard reads

When you run a check, ContextGuard reads only what that check needs:

- From Jira, acting as you: the issues mentioned in the pull request, including their key, summary, status, priority, description and last-updated date.
- From Bitbucket, only if you connect it: the pull request you name, including its title, description, source branch, commit messages and the list of changed files. ContextGuard does not read file contents.
- Anything you type or paste into ContextGuard yourself, such as a pull request title, branch name, changed file paths, acceptance criteria or critical paths.

## What ContextGuard writes

ContextGuard creates a Jira follow-up issue only when you review the findings and confirm creation in the app. It makes no other changes in Jira or Bitbucket. Bitbucket access is read-only.

## What ContextGuard stores

ContextGuard stores no personal data and keeps no database. Analysis runs in memory for the length of the request and the findings are shown to you. Nothing from your Jira issues or pull requests is saved by the app.

## Bitbucket connection

Connecting Bitbucket uses OAuth through Atlassian. You authorise access on Bitbucket, and Atlassian holds the resulting tokens. ContextGuard never sees your Bitbucket password. You can disconnect at any time from your Atlassian account settings, and you can also revoke the authorisation in Bitbucket.

## Sharing

ContextGuard does not sell data and does not share your data with advertisers or analytics services. Requests go only to Atlassian services and, when you connect it, the Bitbucket API. Atlassian and Bitbucket process data under their own privacy policies.

## Contact

For questions about this policy, contact the developer through the support contact listed on the ContextGuard listing.
