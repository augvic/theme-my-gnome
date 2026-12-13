import type { Configuration } from '../../configuration/index.js';
import type { IniEditor, IniUpdate, ManagedBlock } from '../../environment/index.js';
import type { FontFormatter } from '../../formatting/index.js';
import type { Appearance, ToolkitChoices } from '../../models/index.js';
import type { AccentStylesheet, CustomSchemeBuilder } from '../../palette/index.js';
import type { Backend } from '../backend/index.js';

/** Lets the applied scheme be read back from gtk.css, which GNOME's own settings cannot tell. */
export const SCHEME_MARKER = 'theme-my-gnome-scheme:';
/** The marker Chameleon wrote, still read back. */
export const LEGACY_SCHEME_MARKER = 'chameleon-scheme:';

/** GTK 3: settings.ini, and the scheme and accent colors in gtk.css. */
export class Gtk3 implements Backend {
    readonly key = 'gtk3';
    readonly label = 'GTK 3';
    readonly description = '~/.config/gtk-3.0/settings.ini plus the accent color (also used for selections) in gtk.css.';
    private readonly directory: string;

    constructor(
        configuration: Configuration,
        private readonly iniEditor: IniEditor,
        private readonly managedBlock: ManagedBlock,
        private readonly fontFormatter: FontFormatter,
        private readonly accentStylesheet: AccentStylesheet,
        private readonly customSchemeBuilder: CustomSchemeBuilder,
    ) {
        this.directory = configuration.join(configuration.configHome, 'gtk-3.0');
    }

    isAvailable(): boolean {
        return true;
    }

    managedFiles(): string[] {
        return [`${this.directory}/settings.ini`, `${this.directory}/gtk.css`];
    }

    snapshotSettings(): Record<string, string> {
        return {};
    }

    restoreSettings(): void {}

    apply(appearance: Appearance, toolkits: ToolkitChoices): void {
        this.iniEditor.update(`${this.directory}/settings.ini`, 'Settings', this.settings(appearance, toolkits));
        this.managedBlock.write(`${this.directory}/gtk.css`, this.css(appearance, toolkits), '/*', ' */');
    }

    settings(appearance: Appearance, toolkits: ToolkitChoices): IniUpdate {
        const fonts = appearance.fonts;
        return {
            'gtk-theme-name': toolkits.gtkSchemeTheme || toolkits.gtkTheme,
            'gtk-icon-theme-name': appearance.icons.theme || null,
            'gtk-cursor-theme-name': appearance.cursors.theme || null,
            'gtk-cursor-theme-size': String(appearance.cursors.size),
            'gtk-font-name': this.fontFormatter.gtk(fonts.interface),
            'gtk-application-prefer-dark-theme': toolkits.gtkDark ? '1' : '0',
            'gtk-xft-antialias': fonts.antialiasing === 'none' ? '0' : '1',
            'gtk-xft-hinting': fonts.hinting === 'none' ? '0' : '1',
            'gtk-xft-hintstyle': this.fontFormatter.hintStyle(fonts.hinting),
            'gtk-xft-rgba': this.fontFormatter.xftRgba(fonts.antialiasing),
        };
    }

    css(appearance: Appearance, toolkits: ToolkitChoices): string {
        const marker = toolkits.colorScheme ? [`/* ${SCHEME_MARKER} ${toolkits.colorScheme} */`] : [];
        if (toolkits.gtkSchemeTheme)
            // The generated theme carries the scheme and the accent. gtk.css is read once and outranks any theme, so
            // colors repeated here would pin open apps to the previous scheme when the theme changes.
            return marker.join('\n');
        const custom = toolkits.gtkCustom !== null ? this.customSchemeBuilder.gtk3Rules(toolkits.gtkCustom) : [];
        const chromium = toolkits.palette !== null ? this.customSchemeBuilder.chromiumRules(toolkits.palette) : [];
        return [...marker, ...custom, ...chromium, ...this.accentStylesheet.gtk3Rules(appearance.colors.accent)].join('\n');
    }
}
