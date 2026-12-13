import type { GtkThemes } from '../../catalog/index.js';
import type { Configuration } from '../../configuration/index.js';
import type { FileSystem } from '../../environment/index.js';
import type { Appearance, ToolkitChoices } from '../../models/index.js';
import type { AccentStylesheet, CustomSchemeBuilder } from '../../palette/index.js';
import { GTK_SCHEME_THEME_PREFIX } from '../../synchronization/index.js';
import type { Backend } from '../backend/index.js';

/** Names of the scheme themes generated before, this extension's and Chameleon's, removed once replaced. */
const GENERATED_PREFIXES = [GTK_SCHEME_THEME_PREFIX, 'Chameleon-GTK-'];
/** Where each GTK version's folder of the theme keeps its copy of the base theme. */
const BASE = 'base';

/**
 * Writes the GTK theme that dresses GTK 3 and plain GTK 4 apps in the color scheme: adw-gtk3, light or dark, with
 * the scheme's named colors and the accent laid over it. GTK's own Adwaita paints with fixed colors, so only a
 * theme like adw-gtk3 can wear a scheme; and as a theme, not gtk.css, it reaches apps that are already open,
 * because they restyle whenever the theme name changes. Nothing is written when adw-gtk3 is not installed.
 * adw-gtk3 is copied into the theme, not imported from where it is installed: Flatpak apps see the user's themes,
 * but not the system's /usr/share/themes.
 */
export class GtkSchemeTheme implements Backend {
    readonly key = 'gtk_scheme_theme';
    readonly label = 'GTK scheme theme (adw-gtk3)';
    readonly description = "A GTK theme in the color scheme's colors, built on adw-gtk3 when it is installed, so open GTK apps restyle too.";
    private readonly themes: string;

    constructor(
        configuration: Configuration,
        private readonly gtkThemes: GtkThemes,
        private readonly customSchemeBuilder: CustomSchemeBuilder,
        private readonly accentStylesheet: AccentStylesheet,
        private readonly fileSystem: FileSystem,
    ) {
        this.themes = configuration.join(configuration.dataHome, 'themes');
    }

    isAvailable(): boolean {
        return true;
    }

    managedFiles(): string[] {
        return this.fileSystem.list(this.themes)
            .filter(name => GENERATED_PREFIXES.some(prefix => name.startsWith(prefix)))
            .flatMap(name => this.themeFiles(`${this.themes}/${name}`));
    }

    private themeFiles(path: string): string[] {
        if (this.fileSystem.isDirectory(path))
            return this.fileSystem.list(path).flatMap(name => this.themeFiles(`${path}/${name}`));
        return this.fileSystem.isFile(path) ? [path] : [];
    }

    snapshotSettings(): Record<string, string> {
        return {};
    }

    restoreSettings(): void {}

    apply(appearance: Appearance, toolkits: ToolkitChoices): void {
        const base = toolkits.gtkSchemeBase ? this.gtkThemes.find(toolkits.gtkSchemeBase) : null;
        if (!toolkits.gtkSchemeTheme || base === null || toolkits.palette === null)
            return;
        const target = `${this.themes}/${toolkits.gtkSchemeTheme}`;
        const files: Record<string, string> = {
            'index.theme': `[Desktop Entry]\nType=X-GNOME-Metatheme\nName=${toolkits.gtkSchemeTheme}\nComment=${base.name} in the colors of ${toolkits.palette.name}, by Theme My GNOME\n`,
            'gtk-3.0/gtk.css': this.stylesheet(this.copyBase(`${base.path}/gtk-3.0`, `${target}/gtk-3.0/${BASE}`), [...this.customSchemeBuilder.gtk3Rules(toolkits.palette), ...this.customSchemeBuilder.chromiumRules(toolkits.palette)], this.accentStylesheet.gtk3Rules(appearance.colors.accent)),
            'gtk-4.0/gtk.css': this.stylesheet(this.copyBase(`${base.path}/gtk-4.0`, `${target}/gtk-4.0/${BASE}`), [...this.customSchemeBuilder.gtk4Rules(toolkits.palette), ...this.customSchemeBuilder.chromiumRules(toolkits.palette)], this.accentStylesheet.gtk4Rules(appearance.colors.accent)),
        };
        for (const [name, text] of Object.entries(files)) {
            const path = `${target}/${name}`;
            if (this.fileSystem.readText(path) !== text)
                this.fileSystem.writeText(path, text);
        }
        this.removeOldThemes(toolkits.gtkSchemeTheme);
    }

    /** The base's copy imported, by a path relative to the stylesheet, when the base has a stylesheet to copy. */
    stylesheet(copied: boolean, schemeRules: readonly string[], accentRules: readonly string[]): string {
        const imported = copied ? [`@import url("${BASE}/gtk.css");`] : [];
        return `${[...imported, ...schemeRules, ...accentRules].join('\n')}\n`;
    }

    /**
     * The base theme's folder for one GTK version, with its assets, copied again only when its stylesheet changed (an
     * update of adw-gtk3). False when the base has no stylesheet for that version.
     */
    copyBase(source: string, target: string): boolean {
        const stylesheet = this.fileSystem.readText(`${source}/gtk.css`);
        if (stylesheet === null)
            return false;
        if (this.fileSystem.readText(`${target}/gtk.css`) !== stylesheet) {
            this.fileSystem.removeTree(target);
            this.copyTree(source, target);
        }
        return true;
    }

    copyTree(source: string, target: string): void {
        this.fileSystem.makeDirectories(target);
        for (const name of this.fileSystem.list(source)) {
            if (this.fileSystem.isDirectory(`${source}/${name}`))
                this.copyTree(`${source}/${name}`, `${target}/${name}`);
            else
                this.fileSystem.copy(`${source}/${name}`, `${target}/${name}`);
        }
    }

    /** Open apps already moved to the new name; only that one is still in use. */
    removeOldThemes(keep: string): void {
        for (const name of this.fileSystem.list(this.themes))
            if (name !== keep && GENERATED_PREFIXES.some(prefix => name.startsWith(prefix)))
                this.fileSystem.removeTree(`${this.themes}/${name}`);
    }
}
