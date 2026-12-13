#!/usr/bin/env python3
"""Seed R-02/R-05 demo PRs (CG-6 blocked, CG-7 stale) in
preshly90-dev/contextguard-demo. Idempotent: existing PRs by title are
reused and verified, not recreated."""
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


def existing_pr(title):
    r = req("GET", "/pullrequests", params={"state": "OPEN", "pagelen": 50})
    for pr in r.json().get("values", []):
        if pr["title"] == title:
            return pr
    return None


def main_sha():
    return req("GET", "/refs/branches/main").json()["target"]["hash"]


def create_branch(name, sha):
    r = requests.post(BASE + "/refs/branches", auth=AUTH, timeout=60,
                      json={"name": name, "target": {"hash": sha}})
    if r.status_code == 201:
        print(f"branch created: {name}")
        return True
    if r.status_code == 400 and "already exists" in r.text:
        print(f"branch exists: {name}")
        return False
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


SPECS = [
    {
        "title": "CG-6 Add audit log export",
        "branch": "feature/CG-6-audit-log-export",
        "description": (
            "Implements CG-6: audit log export covering the last 90 days, "
            "with the export permission checked before any rows are "
            "returned. Export is CSV with one row per audit event."
        ),
        "commit": "CG-6 Add audit log export for the last 90 days with permission check",
        "files": {
            "src/audit/export.ts": """/**
 * Audit log export (CG-6).
 * Exports audit events from the last 90 days as CSV. The caller's
 * export permission is checked before any rows are returned.
 */
export const EXPORT_WINDOW_DAYS = 90;

export interface AuditEvent {
  id: string;
  actor: string;
  action: string;
  createdAt: number;
}

export function exportAuditLog(
  events: AuditEvent[],
  canExport: boolean,
  now = Date.now(),
): string {
  if (!canExport) {
    throw new Error("Export permission required");
  }
  const cutoff = now - EXPORT_WINDOW_DAYS * 24 * 60 * 60_000;
  const rows = events
    .filter((event) => event.createdAt >= cutoff)
    .map((event) =>
      [event.id, event.actor, event.action, new Date(event.createdAt).toISOString()].join(","),
    );
  return ["id,actor,action,created_at", ...rows].join("\\n") + "\\n";
}
""",
        },
    },
    {
        "title": "CG-7 Refactor billing calculations",
        "branch": "feature/CG-7-billing-refactor",
        "description": (
            "Implements CG-7: refactors the billing calculations into a "
            "single pricing module. Invoice totals are unchanged, and tax "
            "rounding tests cover the half-cent cases."
        ),
        "commit": "CG-7 Refactor billing calculations, totals unchanged",
        "files": {
            # Deliberately outside src/billing (a default critical path)
            # so this fixture demonstrates R-05 without R-06 noise.
            "src/pricing/calculations.ts": """/**
 * Billing calculations (CG-7).
 * Refactored into one module; invoice totals are unchanged and tax
 * rounding is half-up to the nearest cent.
 */
export interface LineItem {
  description: string;
  quantity: number;
  unitPriceCents: number;
}

export function lineTotalCents(item: LineItem): number {
  return item.quantity * item.unitPriceCents;
}

export function subtotalCents(items: LineItem[]): number {
  return items.reduce((sum, item) => sum + lineTotalCents(item), 0);
}

export function taxCents(subtotal: number, taxRateBps: number): number {
  // Half-up rounding so a half cent of tax rounds away from zero.
  return Math.floor((subtotal * taxRateBps) / 10_000 + 0.5);
}

export function invoiceTotalCents(items: LineItem[], taxRateBps: number): number {
  const subtotal = subtotalCents(items);
  return subtotal + taxCents(subtotal, taxRateBps);
}
""",
        },
    },
]

sha = main_sha()
print(f"main sha: {sha[:12]}")
results = []
for spec in SPECS:
    found = existing_pr(spec["title"])
    if found:
        print(f"PR exists: #{found['id']} {spec['title']}")
        results.append(found)
        continue
    create_branch(spec["branch"], sha)
    commit(spec["branch"], spec["commit"], spec["files"])
    results.append(create_pr(spec["title"], spec["description"], spec["branch"]))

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

with open("/tmp/contextguard-seed-r02-r05-summary.json", "w") as f:
    json.dump(summary, f, indent=2)
print("\nsummary written to /tmp/contextguard-seed-r02-r05-summary.json")
