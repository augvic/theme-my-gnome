import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const SYSTEMD = 'org.freedesktop.systemd1';
const MANAGER = `${SYSTEMD}.Manager`;
const MANAGER_PATH = '/org/freedesktop/systemd1';

/** Signals and calls on the session bus, made directly (no gdbus or systemctl process) and never waited on. */
export interface SessionMessages {
    emitSignal(path: string, interfaceName: string, signal: string, parameters: GLib.Variant | null): void;
    /** Restarts a user service if it runs, as `systemctl --user try-restart`, in the background. */
    tryRestartUnit(unit: string): void;
    /** Starts a D-Bus service if it is not running, as its first caller would, in the background. */
    startService(name: string): void;
    /** Variables apps started from now on by systemd or D-Bus see, as `systemctl --user set-environment` does. */
    setEnvironment(variables: Readonly<Record<string, string>>): void;
    environment?(keys: readonly string[]): Record<string, string>;
    restoreEnvironment?(keys: readonly string[], variables: Readonly<Record<string, string>>): void;
}

export class SessionBus implements SessionMessages {
    emitSignal(path: string, interfaceName: string, signal: string, parameters: GLib.Variant | null): void {
        try {
            Gio.DBus.session.emit_signal(null, path, interfaceName, signal, parameters);
        } catch {
            // Nobody to tell: the session bus is gone.
        }
    }

    tryRestartUnit(unit: string): void {
        Gio.DBus.session.call(
            'org.freedesktop.systemd1', '/org/freedesktop/systemd1', 'org.freedesktop.systemd1.Manager', 'TryRestartUnit',
            new GLib.Variant('(ss)', [unit, 'replace']), null, Gio.DBusCallFlags.NONE, -1, null, null);
    }

    startService(name: string): void {
        Gio.DBus.session.call(
            'org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'StartServiceByName',
            new GLib.Variant('(su)', [name, 0]), null, Gio.DBusCallFlags.NONE, -1, null, null);
    }

    setEnvironment(variables: Readonly<Record<string, string>>): void {
        const assignments = Object.entries(variables).map(([key, value]) => `${key}=${value}`);
        Gio.DBus.session.call(
            'org.freedesktop.systemd1', '/org/freedesktop/systemd1', 'org.freedesktop.systemd1.Manager', 'SetEnvironment',
            new GLib.Variant('(as)', [assignments]), null, Gio.DBusCallFlags.NONE, -1, null, null);
        Gio.DBus.session.call(
            'org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'UpdateActivationEnvironment',
            new GLib.Variant('(a{ss})', [variables]), null, Gio.DBusCallFlags.NONE, -1, null, null);
    }
    environment(keys: readonly string[]): Record<string, string> {
        try {
            const value = Gio.DBus.session.call_sync(SYSTEMD, MANAGER_PATH, 'org.freedesktop.DBus.Properties', 'Get',
                new GLib.Variant('(ss)', [MANAGER, 'Environment']), new GLib.VariantType('(v)'), Gio.DBusCallFlags.NONE, 1000, null);
            const assignments = value.get_child_value(0).get_variant().get_strv();
            const settings: Record<string, string> = {};
            for (const assignment of assignments) {
                const equals = assignment.indexOf('=');
                const key = assignment.slice(0, equals);
                if (equals > 0 && keys.includes(key))
                    settings[key] = assignment.slice(equals + 1);
            }
            return settings;
        } catch {
            return Object.fromEntries(keys.flatMap(key => {
                const value = GLib.getenv(key);
                return value === null ? [] : [[key, value]];
            }));
        }
    }

    restoreEnvironment(keys: readonly string[], variables: Readonly<Record<string, string>>): void {
        const unset = keys.filter(key => !(key in variables));
        const set = keys.filter(key => key in variables).map(key => `${key}=${variables[key]}`);
        Gio.DBus.session.call_sync(SYSTEMD, MANAGER_PATH, MANAGER, 'UnsetAndSetEnvironment',
            new GLib.Variant('(asas)', [unset, set]), null, Gio.DBusCallFlags.NONE, 2000, null);
        // D-Bus activation has no unset operation. Empty values replace the previous overrides.
        Gio.DBus.session.call_sync('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'UpdateActivationEnvironment',
            new GLib.Variant('(a{ss})', [Object.fromEntries(keys.map(key => [key, variables[key] ?? '']))]),
            null, Gio.DBusCallFlags.NONE, 2000, null);
    }

}
