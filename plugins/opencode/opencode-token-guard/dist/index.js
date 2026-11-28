import { Guard, classifyBash, isOffloadAsk, mutatesOutsideProject, OFFLOAD_MESSAGE, optionsFromEnv, outsideMutationReason, } from './guard.js';
import { appendWarning } from './log.js';
import { bumpMetrics } from './metrics.js';
export * from './guard.js';
export * from './log.js';
export * from './metrics.js';
/** OpenCode V2's shell executor; its `command` argument is a shell command line. */
const SHELL_TOOL = 'shell';
const EDIT_TOOLS = new Set(['edit', 'write']);
function shellCommand(input) {
    const command = input?.command;
    return typeof command === 'string' ? command : undefined;
}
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
export const TokenGuard = {
    id: 'token-guard',
    async setup(ctx) {
        const guard = new Guard(optionsFromEnv());
        const seenSteps = new Set();
        // assistantMessageID -> ordinal -> text of the assistant's text parts.
        const textParts = new Map();
        const notify = async (kind, message) => {
            await bumpMetrics(kind);
            await appendWarning(message);
        };
        await ctx.tool.hook('execute.before', async (event) => {
            if (event.tool === SHELL_TOOL) {
                const command = shellCommand(event.input);
                if (command !== undefined) {
                    if (mutatesOutsideProject(command, ctx.location.directory)) {
                        await bumpMetrics('blockedOutsideMutation');
                        throw new Error(outsideMutationReason(ctx.location.directory));
                    }
                    const decision = guard.onBashBefore(command);
                    if (!decision.allow) {
                        await bumpMetrics('blockedBashStreaks');
                        throw new Error(decision.reason);
                    }
                }
            }
            if (EDIT_TOOLS.has(event.tool))
                guard.onEdit();
        });
        await ctx.tool.hook('execute.after', async (event) => {
            if (event.tool !== SHELL_TOOL)
                return;
            const command = shellCommand(event.input);
            if (command === undefined || classifyBash(command) !== 'verify')
                return;
            const nudge = guard.onVerifyAfter(command);
            if (nudge)
                await notify('verifyChurn', nudge);
        });
        // One plugin instance exists per location and every instance sees the event
        // stream of every session, so each counts only its own location's steps.
        const directory = ctx.location.directory;
        const controller = new AbortController();
        void (async () => {
            for await (const event of ctx.event.subscribe({
                types: ['session.text.ended', 'session.step.ended'],
                signal: controller.signal,
            })) {
                if (event.location?.directory !== directory)
                    continue;
                const { assistantMessageID } = event.data;
                if (event.type === 'session.text.ended') {
                    let parts = textParts.get(assistantMessageID);
                    if (!parts) {
                        parts = new Map();
                        textParts.set(assistantMessageID, parts);
                    }
                    parts.set(event.data.ordinal, event.data.text);
                    continue;
                }
                if (seenSteps.has(assistantMessageID))
                    continue;
                seenSteps.add(assistantMessageID);
                // The step is complete: scan its accumulated text before anything else.
                const parts = textParts.get(assistantMessageID);
                textParts.delete(assistantMessageID);
                if (parts && isOffloadAsk([...parts.values()].join('\n'))) {
                    await notify('offloadAsk', OFFLOAD_MESSAGE);
                }
                const stepNudge = guard.onAssistantStep();
                if (stepNudge)
                    await notify('stepBudget', stepNudge);
                const { input, cache } = event.data.tokens;
                const ctxNudge = guard.onContextSize(input + cache.read + cache.write);
                if (ctxNudge)
                    await notify('contextBudget', ctxNudge);
            }
        })();
        return () => controller.abort();
    },
};
export default TokenGuard;
