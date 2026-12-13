import Gio from 'gi://Gio';

import type { Logger } from '../../logger/index.js';
import type { BlurLook } from '../../palette/index.js';

/** A target's outcome, as the worker reports it. */
export interface TargetOutcome {
    readonly target: string;
    readonly label: string;
    readonly succeeded: boolean;
    readonly message: string;
}

/** What the switcher shows of a profile, and what tells whether open apps need reopening for it. */
export interface ProfileSummary {
    readonly path: string;
    readonly name: string;
    readonly wallpaper: string;
    readonly accent: string;
    readonly scheme: string;
    readonly dark: boolean;
    /** The scheme, icons and accent, and what the scheme holds: what open apps would show differently. */
    readonly look: string;
}

export type WorkerRequest =
    | { readonly command: 'describe' }
    | { readonly command: 'wallpaper-previews'; readonly wallpapers: readonly string[] }
    | { readonly command: 'migrate' }
    | { readonly command: 'summarize'; readonly profile: string }
    | { readonly command: 'create-backup' }
    | { readonly command: 'restore-login-screen'; readonly identifier: string }
    | { readonly command: 'restore-backup'; readonly identifier: string; readonly skipLoginScreen: boolean }
    | { readonly command: 'prepare-apply'; readonly profile: string }
    | { readonly command: 'apply'; readonly profile: string; readonly skipping: readonly string[]; readonly backupIdentifier: string }
    | { readonly command: 'login-screen-needs-password'; readonly profile: string }
    | { readonly command: 'update-login-screen'; readonly profile: string }
    | { readonly command: 'build-qt-theme' };

export interface WorkerReplies {
    describe: { profiles: ProfileSummary[] };
    'wallpaper-previews': { previews: Record<string, string> };
    migrate: { done: string[]; kvantum: string[] };
    summarize: { profile: ProfileSummary };
    apply: { results: TargetOutcome[]; backupIdentifier: string; shellStylesheet: string | null; shellBlur: BlurLook | null };
    'create-backup': { identifier: string };
    'prepare-apply': { identifier: string; skipLoginScreen: boolean; results: TargetOutcome[] };
    'restore-login-screen': { result: TargetOutcome | null };
    'restore-backup': { results: TargetOutcome[]; shellStylesheet: string | null };
    'login-screen-needs-password': { needsPassword: boolean };
    'update-login-screen': { result: TargetOutcome };
    'build-qt-theme': { built: boolean };
}

/**
 * Runs the worker, a separate gjs process that does the heavy and blocking work (writing files, asking for the
 * administrator password, refreshing caches), so GNOME Shell never stalls and its own password dialog can show.
 */
export class WorkerClient {
    constructor(private readonly workerPath: string, private readonly logger: Logger) {}

    run<Command extends WorkerRequest['command']>(request: Extract<WorkerRequest, { command: Command }>): Promise<WorkerReplies[Command]> {
        return new Promise((resolve, reject) => {
            let process: Gio.Subprocess;
            try {
                process = Gio.Subprocess.new(['gjs', '-m', this.workerPath, JSON.stringify(request)], Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
            } catch (error) {
                reject(error);
                return;
            }
            process.communicate_utf8_async(null, null, (_source, result) => {
                try {
                    const [, stdout, stderr] = process.communicate_utf8_finish(result);
                    for (const line of (stderr ?? '').split('\n').filter(Boolean))
                        this.logger.info(`worker: ${line}`);
                    const lines = (stdout ?? '').trim().split('\n');
                    const reply = JSON.parse(lines[lines.length - 1] ?? '') as { ok: boolean; value?: WorkerReplies[Command]; error?: string };
                    if (reply.ok)
                        resolve(reply.value!);
                    else
                        reject(new Error(reply.error ?? 'The worker failed.'));
                } catch (error) {
                    reject(error);
                }
            });
        });
    }
}
