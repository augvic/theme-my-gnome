import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';

import type { AppLauncher } from '../../actions/index.js';

/** Starts apps as GNOME Shell does from its own menus, each in its own systemd scope. */
export class ShellLauncher implements AppLauncher {
    open(entry: { desktopFile: string; command: readonly string[] }): void {
        const app = entry.desktopFile ? Shell.AppSystem.get_default().lookup_app(GLib.path_get_basename(entry.desktopFile)) : null;
        try {
            if (app !== null)
                app.launch(0, -1, Shell.AppLaunchGpu.APP_PREF);
            else if (entry.command.length > 0)
                this.startInBackground(entry.command);
        } catch (error) {
            console.warn(`[theme-my-gnome] Could not reopen ${entry.desktopFile}: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    startInBackground(command: readonly string[]): void {
        try {
            const commandline = command.map(word => GLib.shell_quote(word.replaceAll('%', '%%'))).join(' ');
            Gio.AppInfo.create_from_commandline(commandline, null, Gio.AppInfoCreateFlags.NONE)
                .launch([], global.create_app_launch_context(0, -1));
        } catch (error) {
            console.warn(`[theme-my-gnome] Could not start ${command[0]}: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
}
