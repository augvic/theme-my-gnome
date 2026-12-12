import type { Configuration } from '../../configuration/index.js';
import type { FileSystem, IniEditor } from '../../environment/index.js';
import type { Backend } from '../backend/index.js';

/**
 * What Flatpak apps are let read, read-only: GTK's settings and stylesheets (libadwaita's colors among them), the
 * user's GTK themes (the scheme's own theme), and kdeglobals, where Qt apps on the KDE runtime find the scheme. Each
 * also shows up in the app's own ~/.var/app/<id>/config or data, where GTK looks for it inside the sandbox.
 */
export const FLATPAK_FILESYSTEMS = ['xdg-config/gtk-3.0:ro', 'xdg-config/gtk-4.0:ro', 'xdg-data/themes:ro', 'xdg-config/kdeglobals:ro'];
/**
 * Qt apps in a sandbox take the KDE runtime's own platform theme, which reads the scheme's colors and icons from
 * kdeglobals: Theme My GNOME's library is built for the system's Qt, and a runtime's Qt refuses it.
 */
export const FLATPAK_ENVIRONMENT: Readonly<Record<string, string>> = { QT_QPA_PLATFORMTHEME: 'kde' };
/** The session's variables that point Qt at that library: no use in a sandbox, where it is not there. */
export const FLATPAK_UNSET = ['QT_PLUGIN_PATH', 'QT_WAYLAND_DECORATION'];
const CONTEXT = 'Context';
const ENVIRONMENT = 'Environment';

/**
 * Flatpak apps in the color scheme, through the user's global override (what `flatpak override --user` writes, for
 * every app): sandboxed apps otherwise see none of the files the look is written to. Apps take it when they start
 * next; the override's other entries, the user's own, are kept.
 */
export class Flatpak implements Backend {
    readonly key = 'flatpak';
    readonly label = 'Flatpak apps';
    readonly description = "~/.local/share/flatpak/overrides/global: Flatpak apps may read GTK's settings, the scheme's GTK theme and kdeglobals, and Qt apps use the KDE runtime's theme.";
    readonly path: string;
    private readonly installations: string[];

    constructor(configuration: Configuration, private readonly ini: IniEditor, private readonly fileSystem: FileSystem) {
        const userInstallation = configuration.join(configuration.dataHome, 'flatpak');
        this.path = `${userInstallation}/overrides/global`;
        this.installations = [userInstallation, configuration.join(configuration.systemRoot, 'var/lib/flatpak')];
    }

    /** Flatpak is installed: either installation exists. */
    isAvailable(): boolean {
        return this.installations.some(path => this.fileSystem.isDirectory(path));
    }

    managedFiles(): string[] {
        return [this.path];
    }

    snapshotSettings(): Record<string, string> {
        return {};
    }

    restoreSettings(): void {}

    apply(): void {
        const context = this.ini.read(this.path)[CONTEXT] ?? {};
        const environment: Record<string, string> = { ...FLATPAK_ENVIRONMENT };
        // An unset variable is written as Flatpak itself writes it: listed in the context and empty in the environment.
        for (const name of FLATPAK_UNSET)
            environment[name] = '';
        this.ini.updateSections(this.path, {
            [CONTEXT]: {
                filesystems: this.merged(context['filesystems'], FLATPAK_FILESYSTEMS),
                'unset-environment': this.merged(context['unset-environment'], FLATPAK_UNSET),
            },
            [ENVIRONMENT]: environment,
        });
    }

    /**
     * Flatpak's list, "a;b;", with these entries added: an entry the user gave the same path in their own way (written
     * or denied, "!path") is theirs, and stays as it is.
     */
    merged(current: string | undefined, entries: readonly string[]): string {
        const items = (current ?? '').split(';').filter(Boolean);
        const pathOf = (item: string) => item.replace(/^!/, '').replace(/:(ro|rw|create)$/, '');
        for (const entry of entries)
            if (!items.some(item => pathOf(item) === pathOf(entry)))
                items.push(entry);
        return `${items.join(';')};`;
    }
}
