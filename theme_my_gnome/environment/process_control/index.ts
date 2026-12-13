import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import type { ProcessControl } from '../app_processes/index.js';

const SYSTEMD = ['org.freedesktop.systemd1', '/org/freedesktop/systemd1', 'org.freedesktop.systemd1.Manager'] as const;

/** Kills with `kill`, and talks to the user's systemd directly; nothing is waited on. */
export class SystemProcessControl implements ProcessControl {
    terminate(pids: readonly number[]): void {
        if (pids.length === 0)
            return;
        try {
            Gio.Subprocess.new(['kill', '-TERM', '--', ...pids.map(String)], Gio.SubprocessFlags.STDERR_SILENCE);
        } catch {
            // Reopening waits for any process that could not be ended.
        }
    }

    kill(pids: readonly number[]): void {
        if (pids.length === 0)
            return;
        try {
            Gio.Subprocess.new(['kill', '-KILL', '--', ...pids.map(String)], Gio.SubprocessFlags.STDERR_SILENCE);
        } catch {
            // Nothing to kill with: the processes stay, and reopening waits for them.
        }
    }

    stopUnit(unit: string): void {
        this.call('StopUnit', new GLib.Variant('(ss)', [unit, 'replace']));
    }

    startUnit(unit: string): void {
        this.call('StartUnit', new GLib.Variant('(ss)', [unit, 'replace']));
    }

    resetFailedUnit(unit: string): void {
        this.call('ResetFailedUnit', new GLib.Variant('(s)', [unit]));
    }

    private call(method: string, parameters: GLib.Variant): void {
        Gio.DBus.session.call(...SYSTEMD, method, parameters, null, Gio.DBusCallFlags.NONE, -1, null, null);
    }
}
