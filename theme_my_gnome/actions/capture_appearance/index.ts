import { ORIGINAL_LAYOUT } from '../../backends/applications/index.js';
import { DIALOGS_MARK, OWN_MARK } from '../../catalog/index.js';
import type { IconFamilies, IconThemes } from '../../catalog/index.js';
import type { Configuration } from '../../configuration/index.js';
import type { ExtensionSettingsStore, FileSystem, IniEditor, SettingsStore } from '../../environment/index.js';
import type { FontFormatter } from '../../formatting/index.js';
import { ANTIALIASING, HINTING, MAX_TOP_BAR_HEIGHT, MAX_TOP_BAR_RADIUS, MIN_TOP_BAR_HEIGHT, WALLPAPER_FITS } from '../../models/index.js';
import type { Appearance, Appearances, FontSpec } from '../../models/index.js';
import { GNOME_ACCENTS } from '../../palette/index.js';
import type { BorderGradient } from '../../palette/index.js';

const INTERFACE = 'org.gnome.desktop.interface';
const WM = 'org.gnome.desktop.wm.preferences';
const ACCENT_RULE = /@define-color accent_color (#[0-9a-fA-F]{6});/;
/** The accent as libadwaita reads it from GTK 4's gtk.css, written whatever the scheme. */
const ACCENT_VARIABLE = /--accent-color: (#[0-9a-fA-F]{6});/g;
/** The applied scheme, as this extension and Chameleon recorded it in gtk.css. */
const SCHEME_RULE = /(?:theme-my-gnome|chameleon)-scheme: (\S.*?) \*\//;
const GENERATED_SCHEME_PREFIXES = ['ThemeMyGnome', 'Chameleon'];
const BASE_KEYS = ['X-Theme-My-Gnome-Base', 'X-Chameleon-Base'];

/** Reads what the system currently uses, so editing starts from reality instead of defaults. */
export class CaptureAppearance {
    constructor(
        private readonly configuration: Configuration,
        private readonly gsettings: SettingsStore,
        private readonly ownSettings: ExtensionSettingsStore,
        private readonly tileSettings: ExtensionSettingsStore,
        private readonly iniEditor: IniEditor,
        private readonly iconThemes: IconThemes,
        private readonly iconFamilies: IconFamilies,
        private readonly fontFormatter: FontFormatter,
        private readonly borderGradient: BorderGradient,
        private readonly appearances: Appearances,
        private readonly fileSystem: FileSystem,
    ) {}

    execute(): Appearance {
        const appearance = this.appearances.create();
        appearance.name = 'Current system';
        this.captureGtk(appearance);
        this.captureGsettings(appearance);
        this.captureApplications(appearance);
        this.captureTopBar(appearance);
        this.captureQt(appearance);
        this.captureIcons(appearance);
        this.capturePortals(appearance);
        this.captureExactAccent(appearance);
        this.captureWallpaper(appearance);
        this.captureWindowBorders(appearance);
        return appearance;
    }

    captureWindowBorders(appearance: Appearance): void {
        if (!this.tileSettings.isAvailable())
            return;
        const configuredRadius = this.tileSettings.get('border-radius');
        if (configuredRadius !== null) {
            const radius = Number(configuredRadius);
            if (Number.isInteger(radius) && radius >= 0 && radius <= 60)
                appearance.windowBorders.radius = radius;
        }
        const focused = this.borderGradient.parse(this.tileSettings.getString('active-border') ?? '');
        const unfocused = this.borderGradient.parse(this.tileSettings.getString('inactive-border') ?? '');
        appearance.windowBorders.focused = focused ? [...focused.colors] : [];
        appearance.windowBorders.unfocused = unfocused ? [...unfocused.colors] : [];
    }

    captureTopBar(appearance: Appearance): void {
        const topBar = appearance.topBar;
        topBar.floating = this.ownSettings.get('top-bar-floating') === 'true';
        topBar.islands = this.ownSettings.get('top-bar-islands') === 'true';
        // Number(null) is 0: a key never set keeps the default.
        const radius = Number(this.ownSettings.get('top-bar-radius') ?? NaN);
        if (Number.isInteger(radius) && radius >= 0 && radius <= MAX_TOP_BAR_RADIUS)
            topBar.radius = radius;
        const height = Number(this.ownSettings.get('top-bar-height') ?? NaN);
        if (Number.isInteger(height) && height >= MIN_TOP_BAR_HEIGHT && height <= MAX_TOP_BAR_HEIGHT)
            topBar.height = height;
    }

    captureApplications(appearance: Appearance): void {
        appearance.applications.alphabeticalMenu = Boolean(this.ownSettings.getString(ORIGINAL_LAYOUT));
        appearance.applications.dashToDock = this.ownSettings.get('native-dock-enabled') === 'true';
        const position = this.ownSettings.getString('native-dock-position');
        if (position === 'left' || position === 'right' || position === 'bottom')
            appearance.applications.dockPosition = position;
        appearance.applications.dockAutoHide = this.ownSettings.get('native-dock-auto-hide') === 'true';
        appearance.applications.startInOverview = this.ownSettings.get('start-in-overview') === 'true';
        const iconSize = Number(this.ownSettings.get('native-dock-icon-size'));
        if (Number.isInteger(iconSize) && iconSize >= 24 && iconSize <= 64)
            appearance.applications.dockIconSize = iconSize;
        const radius = Number(this.ownSettings.get('native-dock-radius'));
        if (Number.isInteger(radius) && radius >= 0 && radius <= 40)
            appearance.applications.dockRadius = radius;
    }

    captureWallpaper(appearance: Appearance): void {
        const desktop = this.filePath(this.gsettings.getString('org.gnome.desktop.background', 'picture-uri') ?? '');
        const lockScreen = this.filePath(this.gsettings.getString('org.gnome.desktop.screensaver', 'picture-uri') ?? '');
        appearance.wallpaper.desktop = desktop;
        appearance.wallpaper.lockScreen = lockScreen === desktop ? '' : lockScreen;
        const option = this.gsettings.getString('org.gnome.desktop.background', 'picture-options') ?? '';
        if ((WALLPAPER_FITS as readonly string[]).includes(option))
            appearance.wallpaper.fit = option as Appearance['wallpaper']['fit'];
    }

    filePath(uri: string): string {
        if (!uri.startsWith('file://'))
            return '';
        try {
            return decodeURIComponent(uri.slice('file://'.length));
        } catch {
            return uri.slice('file://'.length);
        }
    }

    /**
     * GNOME only stores a named accent, so the exact color applied is read back from the GTK blocks: GTK 3's, or,
     * with a scheme whose generated theme carries the accent (and so leaves it out of GTK 3's gtk.css), GTK 4's.
     */
    captureExactAccent(appearance: Appearance): void {
        const gtk4 = this.fileSystem.readText(this.configuration.join(this.configuration.configHome, 'gtk-4.0', 'gtk.css'));
        // The last one: the accent's own rule comes after the scheme's.
        const variable = gtk4 === null ? undefined : [...gtk4.matchAll(ACCENT_VARIABLE)].at(-1);
        if (variable !== undefined)
            appearance.colors.accent = variable[1]!.toLowerCase();
        const css = this.fileSystem.readText(this.configuration.join(this.configuration.configHome, 'gtk-3.0', 'gtk.css'));
        if (css === null)
            return;
        const accent = ACCENT_RULE.exec(css);
        if (accent !== null)
            appearance.colors.accent = accent[1]!.toLowerCase();
        const scheme = SCHEME_RULE.exec(css);
        if (scheme !== null)
            // The exact scheme applied, which nothing else records.
            appearance.themes.colorScheme = scheme[1]!;
    }

    captureGtk(appearance: Appearance): void {
        const settings = this.iniEditor.read(this.configuration.join(this.configuration.configHome, 'gtk-3.0', 'settings.ini'))['Settings'] ?? {};
        if ((settings['gtk-theme-name'] ?? '').toLowerCase().includes('dark'))
            appearance.themes.colorScheme = 'adwaita:dark';
        appearance.icons.theme = settings['gtk-icon-theme-name'] ?? '';
        appearance.cursors.theme = settings['gtk-cursor-theme-name'] ?? '';
        if (/^\d+$/.test(settings['gtk-cursor-theme-size'] ?? ''))
            appearance.cursors.size = Number.parseInt(settings['gtk-cursor-theme-size']!, 10);
        if ('gtk-font-name' in settings)
            appearance.fonts.interface = this.fontFormatter.parseGtk(settings['gtk-font-name']!, appearance.fonts.interface);
        if (['1', 'true'].includes(settings['gtk-application-prefer-dark-theme'] ?? ''))
            appearance.themes.colorScheme = 'adwaita:dark';
    }

    captureGsettings(appearance: Appearance): void {
        if (!this.gsettings.hasKey(INTERFACE, 'gtk-theme'))
            return;
        appearance.icons.theme = this.gsettings.getString(INTERFACE, 'icon-theme') || appearance.icons.theme;
        appearance.cursors.theme = this.gsettings.getString(INTERFACE, 'cursor-theme') || appearance.cursors.theme;
        const size = (this.gsettings.get(INTERFACE, 'cursor-size') ?? '').split(/\s+/).pop() ?? '';
        if (/^\d+$/.test(size))
            appearance.cursors.size = Number.parseInt(size, 10);
        const colorScheme = this.gsettings.getString(INTERFACE, 'color-scheme');
        if (colorScheme)
            appearance.themes.colorScheme = colorScheme === 'prefer-dark' ? 'adwaita:dark' : 'adwaita:light';
        const accent = this.gsettings.getString(INTERFACE, 'accent-color') ?? '';
        if (accent in GNOME_ACCENTS)
            appearance.colors.accent = GNOME_ACCENTS[accent]!;
        const fonts = appearance.fonts;
        fonts.interface = this.font(INTERFACE, 'font-name', fonts.interface);
        fonts.document = this.font(INTERFACE, 'document-font-name', fonts.document);
        fonts.monospace = this.font(INTERFACE, 'monospace-font-name', fonts.monospace);
        fonts.windowTitle = this.font(WM, 'titlebar-font', fonts.windowTitle);
        const scaling = Number(this.gsettings.get(INTERFACE, 'text-scaling-factor') ?? '');
        if (this.gsettings.get(INTERFACE, 'text-scaling-factor') && !Number.isNaN(scaling))
            fonts.scaling = scaling;
        const antialiasing = this.gsettings.getString(INTERFACE, 'font-antialiasing') ?? '';
        if ((ANTIALIASING as readonly string[]).includes(antialiasing))
            fonts.antialiasing = antialiasing as typeof fonts.antialiasing;
        const hinting = this.gsettings.getString(INTERFACE, 'font-hinting') ?? '';
        if ((HINTING as readonly string[]).includes(hinting))
            fonts.hinting = hinting as typeof fonts.hinting;
    }

    font(schema: string, key: string, fallback: FontSpec): FontSpec {
        const raw = this.gsettings.getString(schema, key);
        return raw ? this.fontFormatter.parseGtk(raw, fallback) : fallback;
    }

    captureQt(appearance: Appearance): void {
        const kdeglobals = this.iniEditor.read(this.configuration.join(this.configuration.configHome, 'kdeglobals'));
        const scheme = this.generatedSchemeBase(kdeglobals['General']?.['ColorScheme'] ?? '');
        // Breeze's plain light and dark are what GNOME's own schemes give Qt, so GNOME's setting already says it.
        if (scheme.startsWith('Custom-'))
            appearance.themes.colorScheme = `custom:${scheme.slice('Custom-'.length)}`;
        else if (scheme && scheme !== 'BreezeLight' && scheme !== 'BreezeDark')
            appearance.themes.colorScheme = scheme;
    }

    generatedSchemeBase(scheme: string): string {
        if (!GENERATED_SCHEME_PREFIXES.some(prefix => scheme.startsWith(prefix)))
            return scheme;
        const general = this.iniEditor.read(this.configuration.join(this.configuration.dataHome, 'color-schemes', `${scheme}.colors`))['General'] ?? {};
        return BASE_KEYS.map(key => general[key]).find(value => value !== undefined) ?? '';
    }

    /** The system holds a variant, maybe with recolored folders; the profile keeps the family it belongs to. */
    captureIcons(appearance: Appearance): void {
        if (appearance.icons.theme) {
            const variant = this.iconThemes.generatedBase(appearance.icons.theme) || appearance.icons.theme;
            appearance.icons.theme = this.iconFamilies.familyName(variant);
        }
    }

    capturePortals(appearance: Appearance): void {
        const path = this.configuration.join(this.configuration.configHome, 'xdg-desktop-portal', 'portals.conf');
        const preferred = { ...(this.iniEditor.read(path)['preferred'] ?? {}) };
        // A file Theme My GNOME wrote says what was chosen; the rest of its lines come from the system and the choice.
        const lines = (this.fileSystem.readText(path) ?? '').split(/\r\n|\r|\n/);
        const dialogs = lines.find(line => line.startsWith(DIALOGS_MARK));
        const own = lines.find(line => line.startsWith(OWN_MARK));
        if (dialogs !== undefined && own !== undefined) {
            const chosen = new Set(own.slice(OWN_MARK.length).split(',').filter(Boolean));
            appearance.portals.default = dialogs.slice(DIALOGS_MARK.length).trim();
            appearance.portals.interfaces = Object.fromEntries(Object.entries(preferred).filter(([key]) => chosen.has(key)));
            return;
        }
        appearance.portals.default = preferred['default'] ?? '';
        delete preferred['default'];
        appearance.portals.interfaces = Object.fromEntries(Object.entries(preferred).filter(([key]) => key.startsWith('org.freedesktop.impl.portal.')));
    }
}
