import { describe, it } from "node:test";
import assert from "node:assert/strict";

import type { PullRequestContext } from "../src/contracts";
import { extractIssueKeys } from "../src/correlation";

function makeContext(
  overrides: Partial<PullRequestContext> = {},
): PullRequestContext {
  return {
    id: 42,
    title: "Tidy up the settings page",
    description: "Small cleanups, no behaviour change.",
    sourceBranch: "chore/settings-tidy",
    author: "Ada Lovelace",
    state: "OPEN",
    url: "https://bitbucket.org/acme/widgets/pull-requests/42",
    commits: [
      {
        message: "Tidy settings layout",
        url: "https://bitbucket.org/acme/widgets/commits/aaa111",
      },
    ],
    ...overrides,
  };
}

describe("extractIssueKeys", () => {
  it("finds a key in the title", () => {
    const result = extractIssueKeys(
      makeContext({ title: "ABC-123 Add password reset" }),
    );
    assert.equal(result.length, 1);
    assert.equal(result[0]?.key, "ABC-123");
    assert.equal(result[0]?.matches[0]?.source, "title");
  });

  it("finds a key in a branch like feature/ABC-123-x", () => {
    const result = extractIssueKeys(
      makeContext({ sourceBranch: "feature/ABC-123-password-reset" }),
    );
    assert.equal(result.length, 1);
    assert.equal(result[0]?.key, "ABC-123");
    assert.equal(result[0]?.matches[0]?.source, "branch");
  });

  it("finds a key in the description", () => {
    const result = extractIssueKeys(
      makeContext({ description: "Implements the flow from XYZ-9." }),
    );
    assert.equal(result.length, 1);
    assert.equal(result[0]?.key, "XYZ-9");
    assert.equal(result[0]?.matches[0]?.source, "description");
  });

  it("finds a key in a commit message", () => {
    const result = extractIssueKeys(
      makeContext({
        commits: [
          {
            message: "ABC-123 add reset endpoint",
            url: "https://bitbucket.org/acme/widgets/commits/bbb222",
          },
        ],
      }),
    );
    assert.equal(result.length, 1);
    assert.equal(result[0]?.key, "ABC-123");
    assert.equal(result[0]?.matches[0]?.source, "commit");
  });

  it("dedupes by key while keeping every source", () => {
    const result = extractIssueKeys(
      makeContext({
        title: "ABC-123 Add password reset",
        sourceBranch: "feature/ABC-123-password-reset",
        commits: [
          {
            message: "ABC-123 add reset endpoint",
            url: "https://bitbucket.org/acme/widgets/commits/bbb222",
          },
        ],
      }),
    );
    assert.equal(result.length, 1);
    assert.deepEqual(
      result[0]?.matches.map((match) => match.source),
      ["title", "branch", "commit"],
    );
  });

  it("keeps distinct keys in first-seen order", () => {
    const result = extractIssueKeys(
      makeContext({
        title: "ABC-123 and DEF-45 together",
        description: "Also touches GHI-7.",
      }),
    );
    assert.deepEqual(
      result.map((entry) => entry.key),
      ["ABC-123", "DEF-45", "GHI-7"],
    );
  });

  it("returns an empty array when there is no key anywhere", () => {
    assert.deepEqual(extractIssueKeys(makeContext()), []);
  });

  it("does not match encodings, standards or algorithms", () => {
    const result = extractIssueKeys(
      makeContext({
        title: "Switch files to UTF-8 and dates to ISO-8601",
        description:
          "Hash with SHA-256, encrypt with AES-256, see RFC-9110. " +
          "Remove the COVID-19 banner.",
      }),
    );
    assert.deepEqual(result, []);
  });

  it("does not match lowercase keys", () => {
    const result = extractIssueKeys(
      makeContext({ sourceBranch: "feature/abc-123-password-reset" }),
    );
    assert.deepEqual(result, []);
  });

  it("does not match when a letter follows the number", () => {
    const result = extractIssueKeys(
      makeContext({ title: "ABC-123x is not a key reference" }),
    );
    assert.deepEqual(result, []);
  });

  it("matches the whole key, not a suffix of it", () => {
    const result = extractIssueKeys(
      makeContext({ title: "XABC-123 Add password reset" }),
    );
    assert.deepEqual(
      result.map((entry) => entry.key),
      ["XABC-123"],
    );
  });

  it("includes surrounding text in the excerpt", () => {
    const result = extractIssueKeys(
      makeContext({ title: "ABC-123 Add password reset" }),
    );
    const excerpt = result[0]?.matches[0]?.excerpt ?? "";
    assert.ok(excerpt.includes("ABC-123"));
    assert.ok(excerpt.includes("password reset"));
  });
});
