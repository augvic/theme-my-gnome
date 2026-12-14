import type { OpenWindow } from '../open_window/index.js';

/**
 * An app to end and start again, with the desktop entry that starts it and the windows to put back. pids are its
 * processes; an app running in the background has no windows, and command then starts it in the background again
 * (empty when it is simply opened anew the next time it is used), or service names the user service that starts it.
 */
export interface AppRelaunch {
    readonly app: string;
    readonly name: string;
    readonly desktopFile: string;
    readonly command: readonly string[];
    readonly windows: readonly OpenWindow[];
    readonly pids: readonly number[];
    readonly background: boolean;
    readonly service?: string;
    readonly custom?: boolean;
}
