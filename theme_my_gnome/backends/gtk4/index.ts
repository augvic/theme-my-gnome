import type { GtkThemes } from '../../catalog/index.js';
import type { Configuration } from '../../configuration/index.js';
import type { FileSystem, IniEditor, IniUpdate, ManagedBlock } from '../../environment/index.js';
import type { FontFormatter } from '../../formatting/index.js';
import type { Appearance, ToolkitChoices } from '../../models/index.js';
import type { AccentStylesheet, CustomSchemeBuilder } from '../../palette/index.js';
import type { Backend } from '../backend/index.js';

/** GTK 4 and libadwaita: settings.ini, and the scheme and accent as the CSS variables libadwaita reads. */
export class Gtk4 implements Backend {
    readonly key = 'gtk4';
    readonly label = 'GTK 4 / libadwaita';
    readonly description = '~/.config/gtk-4.0: settings.ini, theme stylesheet import and libadwaita accent colors.';
    private readonly directory: string;

    constructor(
        configuration: Configuration,
        private readonly gtkThemes: GtkThemes,
        private readonly iniEditor: IniEditor,
        private readonly managedBlock: ManagedBlock,
        private readonly fontFormatter: FontFormatter,
        private readonly accentStylesheet: AccentStylesheet,
        private readonly customSchemeBuilder: CustomSchemeBuilder,
        private readonly fileSystem: FileSystem,
    ) {
        this.directory = configuration.join(configuration.configHome, 'gtk-4.0');
    }

    isAvailable(): boolean {
        return true;
    }

    managedFiles(): string[] {
        return [`${this.directory}/settings.ini`, `${this.directory}/gtk.css`, `${this.directory}/gtk-dark.css`];
    }

    snapshotSettings(): Record<string, string> {
        return {};
    }

    restoreSettings(): void {}

    apply(appearance: Appearance, toolkits: ToolkitChoices): void {
        this.iniEditor.update(`${this.directory}/settings.ini`, 'Settings', this.settings(appearance, toolkits));
        const themeFolder = this.themeFolder(toolkits.gtkTheme);
        for (const stylesheet of ['gtk.css', 'gtk-dark.css'])
            this.writeStylesheet(stylesheet, themeFolder, appearance, toolkits);
    }

    settings(appearance: Appearance, toolkits: ToolkitChoices): IniUpdate {
        const fonts = appearance.fonts;
        return {
            'gtk-theme-name': this.supportsGtk4(toolkits.gtkTheme) ? toolkits.gtkTheme : null,
            'gtk-icon-theme-name': appearance.icons.theme || null,
            'gtk-cursor-theme-name': appearance.cursors.theme || null,
            'gtk-cursor-theme-size': String(appearance.cursors.size),
            'gtk-font-name': this.fontFormatter.gtk(fonts.interface),
            'gtk-application-prefer-dark-theme': toolkits.gtkDark ? '1' : '0',
            'gtk-hint-font-metrics': fonts.hinting !== 'none' ? '1' : '0',
        };
    }

    supportsGtk4(theme: string): boolean {
        return theme ? this.gtkThemes.find(theme)?.supports('gtk-4.0') ?? false : false;
    }

    themeFolder(theme: string): string | null {
        const entry = theme ? this.gtkThemes.find(theme) : null;
        return entry?.supports('gtk-4.0') ? `${entry.path === '/' ? '' : entry.path}/gtk-4.0` : null;
    }

    writeStylesheet(stylesheet: string, themeFolder: string | null, appearance: Appearance, toolkits: ToolkitChoices): void {
        const lines: string[] = [];
        if (themeFolder !== null) {
            let source = `${themeFolder}/${stylesheet}`;
            if (!this.fileSystem.isFile(source))
                source = `${themeFolder}/gtk.css`;
            if (this.fileSystem.isFile(source))
                lines.push(`@import url("file://${source}");`);
        }
        lines.push(...this.schemeRules(appearance, toolkits));
        this.managedBlock.write(`${this.directory}/${stylesheet}`, lines.join('\n'), '/*', ' */', true);
    }

    /**
     * libadwaita apps take the scheme from here, read once when they start. Open apps follow the light or dark
     * style live, so the colors hold only while the style is the scheme's own: switching to a scheme of the other
     * tone turns open apps to GNOME's own light or dark at once, and apps opened afterwards get the exact colors.
     * Only the CSS variables libadwaita reads are written, as named colors cannot change with the style.
     */
    schemeRules(appearance: Appearance, toolkits: ToolkitChoices): string[] {
        const rules = toolkits.gtkCustom !== null ? this.customSchemeBuilder.gtk4Rules(toolkits.gtkCustom) : [];
        const variables = [...rules, ...this.accentStylesheet.gtk4Rules(appearance.colors.accent)].filter(rule => rule.startsWith(':root'));
        const dialogs = toolkits.gtkCustom !== null ? this.customSchemeBuilder.gtk4DialogRules(toolkits.gtkCustom) : [];
        const chromium = toolkits.palette !== null ? this.customSchemeBuilder.chromiumRules(toolkits.palette) : [];
        const style = toolkits.gtkDark ? 'dark' : 'light';
        return [
            `@media (prefers-color-scheme: ${style}) {`,
            ...[...variables, ...dialogs, ...chromium].map(rule => `  ${rule}`),
            '}',
        ];
    }
}
