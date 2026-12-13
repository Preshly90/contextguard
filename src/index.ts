/**
 * ContextGuard core entry point.
 *
 * Pure TypeScript: contracts, issue-key correlation and deterministic
 * delivery-risk rules. No Forge SDK, no network, no UI. The Forge app
 * will import from here and supply the data fetching and presentation.
 */

export * from "./contracts";
export * from "./correlation";
export * from "./rules";
