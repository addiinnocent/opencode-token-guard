import type * as SDK from '@opencode/plugin';
export * from './guard.js';
export * from './log.js';
export * from './metrics.js';
type Plugin = SDK.Plugin.Plugin;
/**
 * Guards long agent sessions against token burn. Every provider step re-reads
 * the full (cached) conversation, so the plugin attacks step count and context
 * size directly:
 *
 * - blocks streaks of single-purpose shell calls (chain/batch instead),
 * - nudges when verification runs happen after too few edits,
 * - nudges at a step budget and a context-size budget per session,
 * - blocks shell mutations outside the project root and warns when the
 *   assistant tries to offload in-project work onto the user.
 *
 * Thresholds are configurable via TOKEN_GUARD_* environment variables.
 */
export declare const TokenGuard: Plugin;
export default TokenGuard;
