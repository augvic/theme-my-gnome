import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import type { IconThemes } from '../../catalog/index.js';
import type { Configuration } from '../../configuration/index.js';
import type { CommandRunner, FileSystem, LoginScreenHelper } from '../../environment/index.js';
import type { FontFormatter } from '../../formatting/index.js';
import type { Appearance, CustomScheme, DisplayManager, ToolkitChoices } from '../../models/index.js';
import type { ColorMath } from '../../palette/index.js';
import type { Backend } from '../backend/index.js';
import { SafeError } from '../../errors/index.js';
import { _ } from '../../translation/index.js';
import { GdmBackup } from './gdm_backup/index.js';
import { SystemFont } from './system_font/index.js';
import { SystemIconTheme } from './system_icon_theme/index.js';

/** Whether the user allowed the login screen to be updated without the password. */
export interface LoginPermission {
    loginScreenUnattended(): boolean;
}

/**
 * Gives GDM, GNOME's login screen, the user's appearance: color scheme, accent, cursor, icons and font. The files
 * belong to root, so theme-my-gnome-login-screen writes them: with the administrator password, or without it once
 * the user allowed that. It only runs when something the login screen shows actually changed.
 */
export class LoginScreen implements Backend {
    readonly key = 'login_screen';
    readonly label = 'Login screen';
    readonly description = "GDM's color scheme, cursor, accent color, interface font and icons, written with administrator rights.";
    private readonly systemIconTheme: SystemIconTheme;
    private readonly systemFont: SystemFont;
    private readonly stateFile: string;
    private readonly backup: GdmBackup;

    constructor(
        configuration: Configuration,
        private readonly displayManager: DisplayManager,
        private readonly helper: LoginScreenHelper,
        private readonly permission: LoginPermission,
        private readonly iconThemes: IconThemes,
        private readonly colorMath: ColorMath,
        private readonly fontFormatter: FontFormatter,
        commandRunner: CommandRunner,
        private readonly fileSystem: FileSystem,
    ) {
        this.systemIconTheme = new SystemIconTheme(configuration, iconThemes, fileSystem);
        this.systemFont = new SystemFont(configuration, commandRunner, fileSystem);
        this.backup = new GdmBackup(configuration, fileSystem, colorMath);
        this.stateFile = configuration.join(configuration.applicationData, 'login-screen.sha256');
    }

    isAvailable(): boolean {
        return this.manager() !== '';
    }

    managedFiles(): string[] {
        return [];
    }

    snapshotSettings(): Record<string, string> {
        try {
            return { appearance: JSON.stringify(this.backup.capture()) };
        } catch (error) {
            return { unavailable: error instanceof Error ? error.message : String(error) };
        }
    }

    needsRestore(values: Readonly<Record<string, string>>): boolean {
        if (!this.isAvailable() || values['appearance'] === undefined)
            return false;
        return this.snapshotSettings()['appearance'] !== values['appearance'];
    }

    restoreSettings(values: Readonly<Record<string, string>>): void {
        if (values['appearance'] === undefined)
            throw new SafeError(values['unavailable'] ?? _('This backup did not record the login screen appearance.'));
        if (!this.needsRestore(values))
            return;
        const settings: unknown = JSON.parse(values['appearance']);
        if (!Array.isArray(settings) || !settings.every(value => typeof value === 'string'))
            throw new SafeError('The saved login screen appearance is invalid.');
        this.fileSystem.removeTree(this.stateFile);
        this.helper.restore(settings, this.permission.loginScreenUnattended());
        if (this.needsRestore(values))
            throw new SafeError(_('The login screen could not be restored to the saved appearance.'));
    }

    apply(appearance: Appearance, toolkits: ToolkitChoices): void {
        this.update(appearance, toolkits);
    }

    update(appearance: Appearance, toolkits: ToolkitChoices): void {
        const argumentsList = this.request(appearance, toolkits);
        const fingerprint = this.fingerprint(argumentsList);
        if (this.isCurrent(fingerprint))
            return;
        this.helper.apply(argumentsList, this.permission.loginScreenUnattended());
        this.fileSystem.writeText(this.stateFile, fingerprint);
    }

    /** Whether applying the appearance would change what the login screen shows. */
    hasChanges(appearance: Appearance, toolkits: ToolkitChoices): boolean {
        return this.isAvailable() && !this.isCurrent(this.fingerprint(this.request(appearance, toolkits)));
    }

    needsPassword(): boolean {
        return !(this.permission.loginScreenUnattended() && this.helper.isInstalled());
    }

    /** "gdm" when the login screen is GDM, the only one dressed; "" otherwise. */
    manager(): string {
        return this.displayManager.key === 'gdm' ? 'gdm' : '';
    }

    request(appearance: Appearance, toolkits: ToolkitChoices): string[] {
        const math = this.colorMath;
        const accent = math.normalize(appearance.colors.accent);
        const argumentsList = [
            '--manager', this.manager(),
            '--accent', accent,
            '--accent-foreground', math.readableForeground(accent),
            '--gnome-accent', math.nearestGnomeAccent(accent),
            '--color-scheme', toolkits.gtkDark ? 'dark' : 'light',
        ];
        if (appearance.cursors.theme)
            argumentsList.push('--cursor-theme', appearance.cursors.theme, '--cursor-size', String(appearance.cursors.size));
        // The generated theme only changes folder icons; using the base keeps the request the same before it exists.
        let icons = toolkits.gtkIconTheme || appearance.icons.theme;
        if (icons) {
            icons = this.iconThemes.generatedBase(icons) || icons;
            argumentsList.push('--icon-theme', icons);
        }
        for (const folder of this.systemIconTheme.foldersToCopy(icons, appearance.cursors.theme))
            argumentsList.push('--copy-icon-theme', folder);
        const font = appearance.fonts.interface;
        if (font.family) {
            argumentsList.push('--font-name', this.fontFormatter.gtk(font));
            for (const source of this.systemFont.filesToCopy(font.family))
                argumentsList.push('--copy-font', source);
        }
        if (toolkits.palette !== null)
            argumentsList.push('--gdm-colors', this.gdmColors(toolkits.palette).join(','));
        return argumentsList;
    }

    /**
     * Background, surface, field, hovered field, text and secondary text, for GDM's rebuilt theme. Fields and buttons
     * need to stand apart from the background even when a scheme's surface is its background.
     */
    gdmColors(palette: CustomScheme): string[] {
        const math = this.colorMath;
        const background = palette.background;
        const text = palette.text;
        const surface = Math.abs(math.luminance(palette.surface) - math.luminance(background)) > 0.02 ? palette.surface : math.mix(background, text, 0.08);
        return [background, surface, math.mix(surface, text, 0.08), math.mix(surface, text, 0.14), text, math.mix(text, background, 0.3)];
    }

    fingerprint(argumentsList: readonly string[]): string {
        const checksum = new GLib.Checksum(GLib.ChecksumType.SHA256);
        checksum.update(new TextEncoder().encode([...argumentsList, this.helper.version(this.helper.script())].join('\0')));
        argumentsList.forEach((option, index) => {
            if (option !== '--copy-font')
                return;
            const info = Gio.File.new_for_path(argumentsList[index + 1]!).query_info('standard::size,time::modified,time::modified-nsec', Gio.FileQueryInfoFlags.NONE, null);
            checksum.update(new TextEncoder().encode(`${info.get_size()}:${info.get_attribute_uint64('time::modified')}.${info.get_attribute_uint32('time::modified-nsec')}\0`));
        });
        return checksum.get_string() ?? '';
    }

    isCurrent(fingerprint: string): boolean {
        return (this.fileSystem.readText(this.stateFile) ?? '').trim() === fingerprint;
    }
}

export { SystemFont } from './system_font/index.js';
export { SystemIconTheme } from './system_icon_theme/index.js';
