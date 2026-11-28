/**
 * OpenCode V2 plugins have no server-log API and the background service
 * discards console output, so warnings go into a log file of our own.
 */
export declare function warnPath(env?: NodeJS.ProcessEnv): string;
export declare function appendWarning(message: string, env?: NodeJS.ProcessEnv): Promise<void>;
