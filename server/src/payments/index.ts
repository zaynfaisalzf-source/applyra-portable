/**
 * JazzCash payments module — public surface.
 *
 *   jazzcash.ts  signing, checkout form, callback + inquiry verification
 *   service.ts   gateway-callback orchestration against the Store
 *   routes.ts    gateway-facing Express router (/api/jazzcash/*)
 *
 * The student-facing routes live in src/routes/payments.ts and consume
 * this module through buildCheckoutRedirect / inquireTransaction /
 * jazzcashConfigured. See JAZZCASH.md at the repo root.
 */
export * from "./jazzcash";
export * from "./routes";
export * from "./service";
