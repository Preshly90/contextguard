#!/bin/bash
# Forge CLI environment for VANTIQ (Codegeist 2026).
# The CLI config library chowns its files, which the home filesystem
# rejects, so HOME points at /tmp and settings are re-applied here.
# Token: scoped Forge token "codegeist26", expires 12 Jan 2027,
# stored 600-perm outside the repo; delete after submission and
# revoke on id.atlassian.com.
export HOME=/tmp/forgehome2
mkdir -p "$HOME"
# /tmp is a 512M tmpfs; keep the npm cache on the workspace disk instead.
export npm_config_cache=/home/hatch/workspace/.forge-home/npm-cache
export FORGE_EMAIL="londonprecious02@gmail.com"
export FORGE_API_TOKEN="$(cat /home/hatch/workspace/.forge-home/token.txt)"
forge settings set usage-analytics false >/dev/null 2>&1
forge settings set non-interactive on >/dev/null 2>&1
