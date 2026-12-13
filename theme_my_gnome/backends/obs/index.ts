import Gio from 'gi://Gio';

import type { Configuration } from '../../configuration/index.js';
import type { FileSystem, IniEditor } from '../../environment/index.js';
import type { Appearance, CustomScheme, ToolkitChoices } from '../../models/index.js';
import type { ColorMath, CustomSchemeBuilder } from '../../palette/index.js';
import type { Backend } from '../backend/index.js';

const THEME_ID = 'io.github.augvic.ThemeMyGnome';

/** A Yami variant carries the scheme into OBS's own stylesheet and its Qt palette. */
export class Obs implements Backend {
    readonly key = 'obs';
    readonly label = 'OBS Studio';
    readonly description = 'An OBS Studio theme variant and appearance settings in each installed OBS configuration.';
    private readonly roots: readonly string[];

    constructor(configuration: Configuration, private readonly ini: IniEditor, private readonly math: ColorMath,
        private readonly builder: CustomSchemeBuilder, private readonly files: FileSystem,
        private readonly running: () => boolean = () => Obs.isRunning(files)) {
        this.roots = [configuration.join(configuration.configHome, 'obs-studio'),
            configuration.join(configuration.home, '.var', 'app', 'com.obsproject.Studio', 'config', 'obs-studio')];
    }

    isAvailable(): boolean { return this.roots.some(root => this.files.isDirectory(root)); }
    managedFiles(): string[] {
        return this.roots.filter(root => this.files.isDirectory(root))
            .flatMap(root => [`${root}/user.ini`, `${root}/themes/ThemeMyGnome.ovt`]);
    }
    snapshotSettings(): Record<string, string> { return {}; }
    restoreSettings(): void {}

    apply(appearance: Appearance, toolkits: ToolkitChoices): void {
        const scheme = toolkits.palette;
        if (scheme === null)
            return;
        const running = this.running();
        for (const root of this.roots.filter(path => this.files.isDirectory(path))) {
            const theme = `${root}/themes/ThemeMyGnome.ovt`;
            const stylesheet = this.stylesheet(scheme, appearance.colors.accent, toolkits.qtDark);
            if (this.files.readText(theme) !== stylesheet)
                this.files.writeText(theme, stylesheet);
            // OBS owns user.ini in memory and can overwrite changes on exit. Never touch it while OBS is open.
            if (!running)
                this.ini.update(`${root}/user.ini`, 'Appearance', { Theme: THEME_ID, AutoReload: 'true' });
        }
    }

    stylesheet(scheme: CustomScheme, accentColor: string, dark: boolean): string {
        const mix = (base: string, target: string, ratio: number): string => this.math.mix(base, target, ratio);
        const accent = this.math.normalize(accentColor);
        const text = this.math.normalize(scheme.text);
        const background = this.math.normalize(scheme.background);
        const surface = this.math.normalize(scheme.surface);
        const accentText = this.math.readableForeground(accent);
        const headerText = this.builder.headerText(scheme);
        const variables: Record<string, string> = {
            bg_window: background, bg_base: surface, bg_preview: background,
            grey1: mix(surface, text, 0.42), grey2: mix(surface, text, 0.28),
            grey3: mix(surface, text, 0.20), grey4: mix(surface, text, 0.14),
            grey5: mix(surface, text, 0.08), grey6: surface, grey7: background, grey8: mix(background, text, 0.04),
            text, text_light: text, text_muted: mix(text, background, 0.4),
            text_disabled: mix(text, background, 0.5), text_inactive: text,
            primary: accent, primary_light: mix(accent, accentText, 0.15),
            primary_lighter: mix(accent, accentText, 0.3), primary_dark: mix(accent, background, 0.2),
            primary_darker: mix(accent, background, 0.4),
            palette_highlightedText: accentText, palette_link: accent, palette_linkVisited: accent,
        };
        const lines = Object.entries(variables).map(([name, value]) => `    --${name}: ${value};`);
        return [`@OBSThemeMeta {`, `    name: 'Theme My GNOME';`, `    id: '${THEME_ID}';`,
            `    extends: '${dark ? 'com.obsproject.Yami' : 'com.obsproject.Yami.Light'}';`,
            `    author: 'Theme My GNOME';`, `    dark: '${dark ? 'true' : 'false'}';`, `}`, '',
            '@OBSThemeVars {', ...lines, '}', '',
            `QMenuBar, QDockWidget::title { background-color: ${scheme.header}; color: ${headerText}; }`,
            `QMenuBar::item:selected { color: ${accentText}; }`, ''].join('\n');
    }

    /** Do not overwrite a live OBS instance's in-memory configuration, including a Flatpak instance's. */
    static isRunning(files: FileSystem): boolean {
        const uid = new Gio.Credentials().get_unix_user();
        return files.list('/proc').some(name => /^\d+$/.test(name) && files.owner(`/proc/${name}`) === uid
            && /(?:^|\/)obs(?: \(deleted\))?$/.test(files.linkTarget(`/proc/${name}/exe`) ?? ''));
    }
}
