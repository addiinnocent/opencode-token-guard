import { appendFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { metricsPath } from './metrics.js';
/**
 * OpenCode V2 plugins have no server-log API and the background service
 * discards console output, so warnings go into a log file of our own.
 */
export function warnPath(env = process.env) {
    return env.TOKEN_GUARD_LOG_PATH ?? join(dirname(metricsPath(env)), 'token-guard.log');
}
export async function appendWarning(message, env = process.env) {
    try {
        const path = warnPath(env);
        await mkdir(dirname(path), { recursive: true });
        await appendFile(path, `${new Date().toISOString()} ${message}\n`);
    }
    catch { }
}
