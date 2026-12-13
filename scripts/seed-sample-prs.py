#!/usr/bin/env python3
"""Seed sample PRs in preshly90-dev/contextguard-demo for ContextGuard testing."""
import json
import sys

import requests

WS = "preshly90-dev"
REPO = "contextguard-demo"
BASE = f"https://api.bitbucket.org/2.0/repositories/{WS}/{REPO}"
EMAIL = "londonprecious02@gmail.com"
TOKEN = open("/home/hatch/workspace/.forge-home/bitbucket-seed-token.txt").read().strip()
AUTH = (EMAIL, TOKEN)


def req(method, path, **kw):
    r = requests.request(method, BASE + path, auth=AUTH, timeout=60, **kw)
    if r.status_code >= 400:
        print(f"FAIL {method} {path}: {r.status_code} {r.text[:400]}", file=sys.stderr)
        sys.exit(1)
    return r


def main_sha():
    r = req("GET", "/refs/branches/main")
    return r.json()["target"]["hash"]


def create_branch(name, sha):
    r = requests.post(BASE + "/refs/branches", auth=AUTH, timeout=60,
                      json={"name": name, "target": {"hash": sha}})
    if r.status_code == 201:
        print(f"branch created: {name}")
    elif r.status_code == 400 and "already exists" in r.text:
        print(f"branch exists: {name}")
    else:
        print(f"FAIL branch {name}: {r.status_code} {r.text[:400]}", file=sys.stderr)
        sys.exit(1)


def commit(branch, message, files):
    data = {"branch": branch, "message": message}
    data.update(files)
    r = req("POST", "/src", data=data)
    print(f"commit on {branch}: {message!r} -> {r.status_code}")


def create_pr(title, description, branch):
    r = requests.post(BASE + "/pullrequests", auth=AUTH, timeout=60, json={
        "title": title,
        "description": description,
        "source": {"branch": {"name": branch}},
        "destination": {"branch": {"name": "main"}},
        "close_source_branch": False,
    })
    if r.status_code != 201:
        print(f"FAIL PR {title!r}: {r.status_code} {r.text[:400]}", file=sys.stderr)
        sys.exit(1)
    pr = r.json()
    print(f"PR #{pr['id']}: {title} -> {pr['links']['html']['href']}")
    return pr


sha = main_sha()
print(f"main sha: {sha[:12]}")
results = []

# ---------------------------------------------------------------- PR 1: clean
b = "feature/CG-1-password-reset"
create_branch(b, sha)
commit(b, "CG-1 Add password reset token service with 30 minute expiry", {
    "src/accounts/password-reset.ts": """import { randomBytes, createHash } from "node:crypto";

/**
 * Password reset tokens (CG-1).
 * Links expire after 30 minutes and only the token hash is stored.
 */
export const RESET_LINK_TTL_MINUTES = 30;

interface ResetRecord {
  userId: string;
  tokenHash: string;
  expiresAt: number;
  usedAt: number | null;
}

const records = new Map<string, ResetRecord>();

export function issueResetToken(userId: string, now = Date.now()): string {
  const token = randomBytes(32).toString("hex");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  records.set(tokenHash, {
    userId,
    tokenHash,
    expiresAt: now + RESET_LINK_TTL_MINUTES * 60_000,
    usedAt: null,
  });
  return token;
}

export function consumeResetToken(token: string, now = Date.now()): string | null {
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const record = records.get(tokenHash);
  if (!record || record.usedAt !== null || now > record.expiresAt) {
    return null;
  }
  record.usedAt = now;
  return record.userId;
}
""",
})
commit(b, "CG-1 Rate limit reset requests and cover expiry with tests", {
    "src/accounts/reset-rate-limit.ts": """/**
 * Per-account rate limiting for password reset requests (CG-1):
 * at most 3 requests per hour, so the endpoint cannot be used to
 * flood an inbox.
 */
const WINDOW_MS = 60 * 60_000;
const MAX_REQUESTS = 3;
const attempts = new Map<string, number[]>();

export function resetRequestAllowed(email: string, now = Date.now()): boolean {
  const recent = (attempts.get(email) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_REQUESTS) {
    attempts.set(email, recent);
    return false;
  }
  recent.push(now);
  attempts.set(email, recent);
  return true;
}
""",
    "test/password-reset.test.ts": """import { test } from "node:test";
import assert from "node:assert/strict";
import {
  issueResetToken,
  consumeResetToken,
  RESET_LINK_TTL_MINUTES,
} from "../src/accounts/password-reset";
import { resetRequestAllowed } from "../src/accounts/reset-rate-limit";

test("reset link works before expiry and only once", () => {
  const t0 = 1_700_000_000_000;
  const token = issueResetToken("user-1", t0);
  assert.equal(consumeResetToken(token, t0 + 60_000), "user-1");
  assert.equal(consumeResetToken(token, t0 + 120_000), null);
});

test("reset link is rejected after 30 minutes", () => {
  const t0 = 1_700_000_000_000;
  const token = issueResetToken("user-2", t0);
  const after = t0 + (RESET_LINK_TTL_MINUTES + 1) * 60_000;
  assert.equal(consumeResetToken(token, after), null);
});

test("reset requests are rate limited per account", () => {
  const t0 = 1_700_000_000_000;
  assert.equal(resetRequestAllowed("a@example.com", t0), true);
  assert.equal(resetRequestAllowed("a@example.com", t0 + 1_000), true);
  assert.equal(resetRequestAllowed("a@example.com", t0 + 2_000), true);
  assert.equal(resetRequestAllowed("a@example.com", t0 + 3_000), false);
});
""",
})
results.append(create_pr(
    "CG-1 Add password reset flow",
    "Implements CG-1: password reset links that expire after 30 minutes, "
    "per-account rate limiting on reset requests, and tests covering "
    "expiry, single use and the rate limit. Only token hashes are stored.",
    b,
))

# ------------------------------------------------------- PR 2: no issue key
b = "chore/update-dependencies"
create_branch(b, sha)
commit(b, "Update dependencies and tidy application config", {
    "config/app.config.json": """{
  "appName": "contextguard-demo",
  "environment": "development",
  "features": {
    "betaDashboard": false,
    "newOnboarding": true
  },
  "logging": {
    "level": "info"
  }
}
""",
    "docs/dependencies.md": """# Dependencies

Runtime dependencies were refreshed to the latest patch releases and
the application config was tidied into a single JSON file. No behaviour
change is intended.
""",
})
results.append(create_pr(
    "Update dependencies and tidy config",
    "Refreshes patch-level dependencies and consolidates the application "
    "config into one JSON file. No behaviour change intended.",
    b,
))

# ------------------------------------------------- PR 3: sensitive, thin
b = "feature/CG-3-session-redis"
create_branch(b, sha)
commit(b, "CG-3 Move session storage to Redis", {
    "src/session/redis-store.ts": """import { createClient } from "redis";

/**
 * Redis-backed session store (CG-3).
 */
const client = createClient({ url: process.env.REDIS_URL });
await client.connect();

export async function getSession(id: string): Promise<string | null> {
  return client.get(`session:${id}`);
}

export async function setSession(id: string, data: string): Promise<void> {
  await client.set(`session:${id}`, data, { EX: 60 * 60 * 24 });
}

export async function deleteSession(id: string): Promise<void> {
  await client.del(`session:${id}`);
}
""",
    "src/auth/session-middleware.ts": """import { getSession } from "../session/redis-store";

/**
 * Attaches the session to the request when a valid cookie is present.
 */
export async function sessionMiddleware(req: any, res: any, next: () => void) {
  const sessionId = req.cookies?.session_id;
  if (sessionId) {
    const raw = await getSession(sessionId);
    req.session = raw ? JSON.parse(raw) : null;
  }
  next();
}
""",
})
results.append(create_pr(
    "CG-3 Migrate session storage to Redis",
    "Moves sessions to Redis.",
    b,
))

# ------------------------------------------------------- PR 4: mismatch
b = "feature/CG-2-csv-export"
create_branch(b, sha)
commit(b, "CG-2 Add CSV export for reports", {
    "src/reports/csv-export.ts": """/**
 * CSV export for report downloads (CG-2).
 * Values are quoted when they contain commas, quotes or newlines,
 * and the output uses CRLF row endings for spreadsheet compatibility.
 */
export function toCsv(headers: string[], rows: string[][]): string {
  const escape = (value: string): string =>
    /[",\\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  const render = (cells: string[]): string => cells.map(escape).join(",");
  return [render(headers), ...rows.map(render)].join("\\r\\n") + "\\r\\n";
}
""",
})
results.append(create_pr(
    "CG-2 Add CSV export for reports",
    "Adds a CSV download for the reports page: column headers, quoted "
    "values for commas and quotes, and spreadsheet-friendly row endings. "
    "Wired to the existing export button.",
    b,
))

# ------------------------------------------------------------------ verify
print("\n--- verification ---")
summary = []
for pr in results:
    pid = pr["id"]
    got = req("GET", f"/pullrequests/{pid}").json()
    diff = req("GET", f"/pullrequests/{pid}/diffstat").json()
    files = [v["new"]["path"] if v.get("new") else v["old"]["path"]
             for v in diff.get("values", [])]
    commits = req("GET", f"/pullrequests/{pid}/commits").json()
    msgs = [c["message"].strip() for c in commits.get("values", [])]
    print(f"PR #{pid}: {got['title']!r} branch={got['source']['branch']['name']} "
          f"state={got['state']} files={files} commits={msgs}")
    summary.append({
        "id": pid,
        "title": got["title"],
        "branch": got["source"]["branch"]["name"],
        "url": got["links"]["html"]["href"],
        "files": files,
        "commits": msgs,
    })

with open("/tmp/contextguard-seed-summary.json", "w") as f:
    json.dump(summary, f, indent=2)
print("\nsummary written to /tmp/contextguard-seed-summary.json")
