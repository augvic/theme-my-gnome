import type { ProcessLauncher } from '../../environment/index.js';
import type { Backend } from '../backend/index.js';

/**
 * The program, as its command line starts: with its path or without. Matched on the whole command line, as the kernel
 * cuts its name to 15 characters, and from its start, so an editor with a file of that name open is left alone.
 */
const FRAMES_CLIENT = '^(/[^ ]*/)?mutter-x11-frames( |$)';

/**
 * The title bars of X11 apps (those started through XWayland, as many AppImages are): GNOME draws them in a process of
 * its own, mutter-x11-frames, which reads the GTK 4 stylesheet once, when it starts. It is ended after the stylesheet
 * changes, and GNOME starts it again at once, so the next X11 window opens in the new look. Ended with SIGHUP: it
 * quits on SIGTERM as if asked to, and GNOME only starts it again after a signal it does not handle (nor after SIGKILL).
 */
export class X11Frames implements Backend {
    readonly key = 'x11_frames';
    readonly label = 'X11 title bars';
    readonly description = "mutter-x11-frames: started again, so X11 apps' title bars take the new GTK 4 stylesheet.";

    constructor(private readonly launcher: ProcessLauncher, private readonly user: number) {}

    isAvailable(): boolean {
        return true;
    }

    managedFiles(): string[] {
        return [];
    }

    snapshotSettings(): Record<string, string> {
        return {};
    }

    /** A restored backup brings an older stylesheet back. */
    restoreSettings(): void {
        this.restart();
    }

    apply(): void {
        this.restart();
    }

    /** Nothing happens when it is not running: no X11 app is open, and the next one starts it with the new look. */
    restart(): void {
        this.launcher.spawn(['pkill', '--signal', 'HUP', '--uid', String(this.user), '--full', FRAMES_CLIENT]);
    }
}
