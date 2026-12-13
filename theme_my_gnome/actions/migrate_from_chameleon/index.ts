import type { Configuration } from '../../configuration/index.js';
import type { FileSystem, SettingsStore } from '../../environment/index.js';
import { _, format, ngettext } from '../../translation/index.js';

/** Where Theme My GNOME keeps what it takes over from Chameleon's settings. */
export interface MigratedPreferences {
    migratedFromChameleon(): boolean;
    setMigratedFromChameleon(): void;
    setCurrentProfile(path: string): void;
    setReopenApps(choice: 'ask' | 'always' | 'never'): void;
    setLoginScreenUnattended(allowed: boolean): void;
    declineAddOns(keys: readonly string[]): void;
    setQuickSwitch(enabled: boolean, shortcut: string): void;
}

const MEDIA_KEYS = 'org.gnome.settings-daemon.plugins.media-keys';
const CHAMELEON_SHORTCUT = '/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/chameleon-switcher/';
const USER_THEME = 'org.gnome.shell.extensions.user-theme';
/** Qt's key names that differ from GNOME's. */
const QT_KEYS: Readonly<Record<string, string>> = { space: 'space', esc: 'Escape', del: 'Delete', ins: 'Insert', pgup: 'Page_Up', pgdown: 'Page_Down', backspace: 'BackSpace' };
const QT_MODIFIERS: Readonly<Record<string, string>> = { meta: '<Super>', super: '<Super>', ctrl: '<Control>', control: '<Control>', alt: '<Alt>', shift: '<Shift>' };

/**
 * Imports Chameleon's profiles, color schemes and settings, and removes its conflicting switcher and Shell
 * integration. Runs once.
 */
export class MigrateFromChameleon {
    constructor(
        private readonly configuration: Configuration,
        private readonly preferences: MigratedPreferences,
        private readonly gsettings: SettingsStore,
        private readonly fileSystem: FileSystem,
    ) {}

    /** What was taken over, in words; empty when there was nothing or it ran before. */
    execute(): string[] {
        if (this.preferences.migratedFromChameleon())
            return [];
        const legacy = this.configuration.legacyApplicationData;
        const done: string[] = [];
        if (this.fileSystem.isDirectory(legacy)) {
            for (const folder of ['profiles', 'schemes'] as const) {
                const copied = this.copyFolder(`${legacy}/${folder}`, `${this.configuration.applicationData}/${folder}`);
                if (copied > 0)
                    done.push(format(this.counted(folder, copied), copied));
            }
            this.copyFolder(legacy, this.configuration.applicationData, name => name === 'login-screen.sha256');
            const pictures = this.wallpapers();
            if (pictures > 0)
                done.push(format(ngettext('%s wallpaper', '%s wallpapers', pictures), pictures));
            if (this.settings(`${legacy}/preferences.json`))
                done.push(_('settings'));
        }
        if (this.removeShortcut())
            done.push(_("Chameleon's switcher shortcut"));
        const autostart = `${this.configuration.configHome}/autostart/io.github.chameleon.switcher.desktop`;
        if (this.fileSystem.isFile(autostart)) {
            this.fileSystem.removeTree(autostart);
            done.push(_("Chameleon's switcher at login"));
        }
        if ((this.gsettings.getString(USER_THEME, 'name') ?? '').startsWith('Chameleon') && this.gsettings.setString(USER_THEME, 'name', ''))
            done.push(_("Chameleon's Shell theme"));
        this.preferences.setMigratedFromChameleon();
        return done;
    }

    /**
     * The pictures Chameleon kept for its profiles move with them: copied where Theme My GNOME keeps wallpapers, and
     * the profiles and the desktop now point at the copies, the same pictures.
     */
    private wallpapers(): number {
        const legacy = this.configuration.join(this.configuration.dataHome, 'backgrounds', 'chameleon');
        const target = this.configuration.wallpapersDirectory;
        if (!this.fileSystem.isDirectory(legacy))
            return 0;
        const copied = this.copyFolder(legacy, target);
        const profiles = `${this.configuration.applicationData}/profiles`;
        for (const name of this.fileSystem.list(profiles).filter(file => file.endsWith('.json'))) {
            const text = this.fileSystem.readText(`${profiles}/${name}`);
            if (text !== null && text.includes(`${legacy}/`))
                this.fileSystem.writeText(`${profiles}/${name}`, text.replaceAll(`${legacy}/`, `${target}/`));
        }
        for (const [schema, key] of [['org.gnome.desktop.background', 'picture-uri'], ['org.gnome.desktop.background', 'picture-uri-dark'], ['org.gnome.desktop.screensaver', 'picture-uri']] as const) {
            const uri = this.gsettings.getString(schema, key) ?? '';
            if (!uri.startsWith(`file://${legacy}/`))
                continue;
            const moved = uri.replace(`file://${legacy}/`, `file://${target}/`);
            if (this.fileSystem.isFile(decodeURIComponent(moved.slice('file://'.length))))
                this.gsettings.setString(schema, key, moved);
        }
        return copied;
    }

    private counted(folder: 'profiles' | 'schemes', count: number): string {
        switch (folder) {
        case 'profiles':
            return ngettext('%s profile', '%s profiles', count);
        case 'schemes':
            return ngettext('%s color scheme', '%s color schemes', count);
        }
    }

    /** Copies the entries a newer copy does not have yet, folders whole; returns how many. */
    private copyFolder(source: string, target: string, wanted: (name: string) => boolean = () => true): number {
        let copied = 0;
        for (const name of this.fileSystem.list(source).filter(wanted).sort()) {
            const from = `${source}/${name}`;
            const to = `${target}/${name}`;
            if (this.fileSystem.exists(to))
                continue;
            this.copyTree(from, to);
            copied++;
        }
        return copied;
    }

    private copyTree(from: string, to: string): void {
        if (this.fileSystem.isDirectory(from)) {
            this.fileSystem.makeDirectories(to);
            for (const name of this.fileSystem.list(from))
                this.copyTree(`${from}/${name}`, `${to}/${name}`);
        } else if (this.fileSystem.isFile(from)) {
            this.fileSystem.copy(from, to);
        }
    }

    private settings(path: string): boolean {
        let data: Record<string, unknown>;
        try {
            data = JSON.parse(this.fileSystem.readText(path) ?? '') as Record<string, unknown>;
        } catch {
            return false;
        }
        const current = data['current_profile'];
        if (typeof current === 'string' && current.startsWith(`${this.configuration.legacyApplicationData}/profiles/`))
            this.preferences.setCurrentProfile(`${this.configuration.applicationData}/profiles/${current.slice(current.lastIndexOf('/') + 1)}`);
        const reopen = data['reopen_apps'];
        if (reopen === 'ask' || reopen === 'always' || reopen === 'never')
            this.preferences.setReopenApps(reopen);
        if (data['login_screen_unattended'] === true)
            this.preferences.setLoginScreenUnattended(true);
        const declined = data['declined_add_ons'];
        if (Array.isArray(declined))
            this.preferences.declineAddOns(declined.filter((key): key is string => typeof key === 'string'));
        const quick = data['quick_switch'] as { enabled?: unknown; shortcut?: unknown } | undefined;
        if (quick && typeof quick.enabled === 'boolean') {
            const shortcut = typeof quick.shortcut === 'string' ? this.accelerator(quick.shortcut) : '';
            if (shortcut || !quick.enabled)
                this.preferences.setQuickSwitch(quick.enabled, shortcut || '<Super><Alt>p');
        }
        return true;
    }

    /** Qt's notation, as Chameleon stored it ("Meta+Alt+P"), in GNOME's ("<Super><Alt>p"); '' when it cannot be read. */
    accelerator(shortcut: string): string {
        const parts = shortcut.split('+').map(part => part.trim()).filter(Boolean);
        const key = parts.pop();
        if (key === undefined || parts.some(part => QT_MODIFIERS[part.toLowerCase()] === undefined))
            return '';
        return parts.map(part => QT_MODIFIERS[part.toLowerCase()]).join('') + (key.length === 1 ? key.toLowerCase() : QT_KEYS[key.toLowerCase()] ?? key);
    }

    private removeShortcut(): boolean {
        const raw = this.gsettings.get(MEDIA_KEYS, 'custom-keybindings');
        if (raw === null || !raw.includes(CHAMELEON_SHORTCUT))
            return false;
        const paths = [...raw.matchAll(/'([^']*)'/g)].map(match => match[1]!).filter(path => path !== CHAMELEON_SHORTCUT);
        return this.gsettings.setRaw(MEDIA_KEYS, 'custom-keybindings', paths.length > 0 ? `[${paths.map(path => `'${path}'`).join(', ')}]` : '@as []');
    }
}
