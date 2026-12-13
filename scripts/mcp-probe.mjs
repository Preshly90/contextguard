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
  process.argv.slice(2).find((arg) => !arg.startsWith("--")) ??
  "3052775c-f3df-42c7-90cc-fff838b50af0";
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

/**
 * External client route (Route B).
 *
 * `node scripts/mcp-probe.mjs --external` prints the exact admin
 * toggle steps and client configuration. With an OAuth access token
 * obtained through the client's consent flow in MCP_ACCESS_TOKEN, it
 * also performs an authenticated initialize, tools/list and a
 * tools/call of analyze-supplied-context. The token is never printed.
 * Without that token this proves nothing about external invocation,
 * and the output says so.
 */
if (process.argv.includes("--external")) {
  console.log("");
  console.log("External MCP client route");
  console.log("1. admin.atlassian.com, select the organisation.");
  console.log("2. Apps, Sites, the site, Connected apps, ContextGuard.");
  console.log("3. View app details, Tools tab. Enable both tools:");
  console.log("   analyze-pull-request and analyze-supplied-context.");
  console.log("   External exposure is disabled by default, per site.");
  console.log("4. Add the server to an MCP client, for example:");
  console.log(
    `   claude mcp add --transport http contextguard ${endpoint}`,
  );
  console.log("   Then connect and approve the OAuth consent,");
  console.log("   selecting the site where exposure is enabled.");
  console.log("Generic remote HTTP client configuration:");
  console.log(
    JSON.stringify(
      {
        mcpServers: {
          contextguard: { type: "http", url: endpoint },
        },
      },
      null,
      2,
    ),
  );

  const token = process.env.MCP_ACCESS_TOKEN;
  if (!token) {
    console.log(
      "No MCP_ACCESS_TOKEN set, so authenticated external invocation " +
        "was not run and is not claimed.",
    );
  } else {
    const headers = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${token}`,
    };
    const call = async (id, method, params) => {
      const response = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      });
      console.log(`${method}: HTTP ${response.status}`);
      const text = await response.text();
      return { status: response.status, text };
    };
    const init = await call(1, "initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "contextguard-mcp-probe", version: "1.0.0" },
    });
    if (init.status !== 200) process.exit(1);
    const tools = await call(2, "tools/list", {});
    const names = ["analyze-pull-request", "analyze-supplied-context"];
    for (const name of names) {
      console.log(
        `  tool ${name}: ${tools.text.includes(name) ? "listed" : "MISSING"}`,
      );
      if (!tools.text.includes(name)) process.exit(1);
    }
    const result = await call(3, "tools/call", {
      name: "analyze-supplied-context",
      arguments: {
        title: "CG-3 Migrate session storage to Redis",
        sourceBranch: "feature/CG-3-session-redis",
      },
    });
    console.log(
      `  supplied-context result mentions CG-3: ${result.text.includes("CG-3")}`,
    );
    if (result.status !== 200 || !result.text.includes("CG-3")) {
      process.exit(1);
    }
    console.log("External MCP invocation proven for supplied context.");
  }
}
