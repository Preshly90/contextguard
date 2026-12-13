#!/usr/bin/env node
/**
 * Independent MCP endpoint probe, separate from the Rovo agent.
 *
 * Checks, without any credentials, that Atlassian has registered an
 * MCP server for this app: the OAuth protected-resource metadata must
 * answer, and an unauthenticated MCP initialize must be refused with
 * 401 and a WWW-Authenticate header. That proves the server is
 * deployed and discoverable. Authenticated tool invocation still
 * needs a client with OAuth consent; see docs/mcp-independent-test.md.
 *
 * Usage: node scripts/mcp-probe.mjs [appId]
 */

const appId =
  process.argv[2] ?? "3052775c-f3df-42c7-90cc-fff838b50af0";
const endpoint = `https://mcp.atlassian.com/forge/${appId}`;
const metadataUrl =
  `https://mcp.atlassian.com/.well-known/oauth-protected-resource/forge/${appId}`;

let failures = 0;

const metadata = await fetch(metadataUrl);
console.log(`GET protected-resource metadata: HTTP ${metadata.status}`);
if (metadata.ok) {
  const body = await metadata.json();
  console.log(`  resource: ${body.resource ?? "(not named)"}`);
  console.log(
    `  scopes: ${(body.scopes_supported ?? []).join(", ") || "(none listed)"}`,
  );
} else {
  failures += 1;
  console.log("  FAIL: metadata did not answer");
}

const initialize = await fetch(endpoint, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "contextguard-mcp-probe", version: "1.0.0" },
    },
  }),
});
console.log(`POST initialize without auth: HTTP ${initialize.status}`);
const challenge = initialize.headers.get("www-authenticate");
console.log(`  WWW-Authenticate: ${challenge ?? "(absent)"}`);
if (initialize.status !== 401 || !challenge) {
  failures += 1;
  console.log("  FAIL: expected 401 with an OAuth challenge");
}

if (failures > 0) {
  console.log("MCP probe FAILED");
  process.exit(1);
}
console.log(
  "MCP probe passed: server registered, OAuth-gated, discoverable at " +
    endpoint,
);
