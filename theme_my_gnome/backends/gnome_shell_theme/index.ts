import GLib from 'gi://GLib';

import type { Configuration } from '../../configuration/index.js';
import type { FileSystem } from '../../environment/index.js';
import { CustomScheme } from '../../models/index.js';
import type { Appearance, ToolkitChoices } from '../../models/index.js';
import { ShellGlass } from '../../palette/index.js';
import type { ColorMath } from '../../palette/index.js';
import type { Backend } from '../backend/index.js';

/** GNOME's own overview colors, for schemes whose colors cannot be read. */
const FALLBACK = {
    light: new CustomScheme('Adwaita Light', 'adwaita-light', '#ebebed', '#fafafb', '#ebebed', '#222226'),
    dark: new CustomScheme('Adwaita Dark', 'adwaita-dark', '#222226', '#38383b', '#2e2e32', '#fafafb'),
};
const STYLESHEET_PREFIX = 'overview-';
/**
 * The Shell's surfaces that float on the desktop, each see-through in a translucent scheme; what is drawn on them
 * becomes a layer of the scheme's text (see ShellGlass). The menus and quick settings come with the top bar's rules.
 */
const SHELL_SURFACES = ['.switcher-list', '.workspace-switcher', '.resize-popup', '.osd-window', '.candidate-popup-content', '.modal-dialog', '#keyboard', '.dash-label'];
/** The overview's own surfaces; the overview itself is tinted over the wallpaper the extension puts behind it. */
const OVERVIEW_SURFACES = ['.search-section-content', '#dash .dash-background', '.app-folder-dialog'];
/** A notification banner is a message on the desktop rather than in a menu: GNOME's message gray, see-through. */
const BANNER_PLACE = 0.154;

/** Puts a stylesheet on GNOME Shell's theme, over GNOME's own, replacing the one put there before. */
export interface ShellStyles {
    load(path: string): void;
    clear(): void;
    /** The stylesheet GNOME Shell shows now, or ''. */
    current(): string;
}

/**
 * Dresses GNOME Shell in the color scheme. GNOME's light style only lightens the top bar and menus, and both styles
 * keep the overview, app grid, folders, search and dash in GNOME's own dark gray: a stylesheet with those parts in
 * the scheme's colors goes on top of GNOME's own theme, whichever style it is in, with the top bar and the dock, which
 * GNOME draws only black or white. The extension puts it there
 * itself, so neither a shell theme nor the User Themes extension is needed.
 */
export class GnomeShellTheme implements Backend {
    readonly key = 'gnome_shell_theme';
    readonly label = 'GNOME Shell';
    readonly description = "The overview, top bar, dock, menus, dialogs, notifications and popups in the color scheme's colors.";
    private readonly directory: string;
    private readonly glass = new ShellGlass();

    constructor(
        configuration: Configuration,
        private readonly templatePath: string,
        private readonly shellTemplatePath: string,
        private readonly colorMath: ColorMath,
        private readonly fileSystem: FileSystem,
        private readonly shellStyles: ShellStyles,
        private readonly blur?: { shellBlur(): string; setShellBlur(value: string): void },
    ) {
        this.directory = configuration.join(configuration.applicationData, 'shell');
    }

    isAvailable(): boolean {
        return this.fileSystem.isFile(this.templatePath);
    }

    managedFiles(): string[] {
        const stylesheet = this.shellStyles.current();
        return stylesheet ? [stylesheet] : [];
    }

    snapshotSettings(): Record<string, string> {
        return { stylesheet: this.shellStyles.current(), blur: this.blur?.shellBlur() ?? '' };
    }

    restoreSettings(values: Readonly<Record<string, string>>): void {
        const stylesheet = values['stylesheet'] ?? '';
        if (stylesheet && !this.fileSystem.isFile(stylesheet))
            throw new Error(`Missing Shell stylesheet: ${stylesheet}`);
        if (stylesheet)
            this.shellStyles.load(stylesheet);
        else
            this.shellStyles.clear();
        this.blur?.setShellBlur(values['blur'] ?? '');
    }

    apply(appearance: Appearance, toolkits: ToolkitChoices): void {
        const palette = toolkits.palette;
        const accent = appearance.colors.accent;
        const scheme = palette ?? FALLBACK[toolkits.gtkDark ? 'dark' : 'light'];
        const translucent = palette !== null && palette.translucent;
        let stylesheet = this.stylesheet(scheme, toolkits.gtkDark, accent, translucent);
        // With or without blur: the blur only softens what shows through, at the scheme's own opacity.
        if (palette !== null)
            stylesheet += this.barsStylesheet(palette);
        stylesheet += this.nativeDockStylesheet(scheme, appearance.applications.dockRadius);
        if (palette !== null)
            stylesheet += this.dockIconsStylesheet(palette);
        stylesheet += this.widgetsStylesheet(scheme, toolkits.gtkDark, accent, translucent);
        // Named after its contents: the Shell keeps a stylesheet it loaded once, so a changed one needs a new name.
        const name = `${STYLESHEET_PREFIX}${(GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, stylesheet, -1) ?? '').slice(0, 10)}.css`;
        const path = `${this.directory}/${name}`;
        if (this.fileSystem.readText(path) !== stylesheet)
            this.fileSystem.writeText(path, stylesheet);
        // The one the Shell shows now stays until the Shell has let it go: it reads its stylesheets again whenever
        // GNOME's own style changes, and a missing one keeps it from taking the new style at all.
        const shown = this.shellStyles.current();
        this.shellStyles.load(path);
        for (const old of this.fileSystem.list(this.directory))
            if (old !== name && `${this.directory}/${old}` !== shown && old.startsWith(STYLESHEET_PREFIX))
                this.fileSystem.removeTree(`${this.directory}/${old}`);
    }

    /**
     * The overview, app grid, folders, search and dash. With translucent, they let the desktop show through as the
     * scheme's windows do: the overview is tinted with the scheme's background over the wallpaper the extension puts
     * behind it (GNOME hides the desktop there), and its tiles and buttons are layers of the scheme's text.
     */
    stylesheet(scheme: CustomScheme, dark: boolean, accentColor?: string, translucent = false): string {
        const math = this.colorMath;
        const background = scheme.background;
        const text = scheme.text;
        // The dash and search results sit on the overview: they need to stand apart from it even when a scheme's
        // surface is its background.
        const surface = this.surface(scheme);
        const values: Record<string, string> = {
            '@OVERVIEW@': background,
            '@SURFACE@': surface,
            '@ENTRY@': math.mix(surface, text, 0.08),
            '@ENTRY_HOVER@': math.mix(surface, text, 0.14),
            '@ENTRY_DISABLED@': math.mix(background, text, 0.04),
            '@THUMBNAIL@': math.mix(background, text, 0.15),
            '@DIM@': math.mix(text, background, 0.35),
            '@INK@': text,
            '@INK_RGB@': this.rgb(text),
            '@SURFACE_RGB@': this.rgb(surface),
            '@OVERVIEW_RGB@': this.rgb(background),
            '@SHADE@': dark ? 'st-lighten' : 'st-darken',
        };
        let body = this.fileSystem.readText(this.templatePath) ?? '';
        if (translucent && body)
            body = this.glassOverview(body, scheme, dark);
        for (const [placeholder, value] of Object.entries(values))
            body = body.replaceAll(placeholder, value);
        return this.accentColors(body, accentColor);
    }

    /**
     * The top bar and Dash to Dock's dock in the scheme's background and text: GNOME draws them black or white,
     * following only its light or dark style. Each selector gets a rule of its own: GNOME Shell weighs a rule with
     * several selectors below what its selectors would weigh alone. The overview keeps its transparent top bar, and
     * the dock there stands apart from the overview in the scheme's surface, as the overview's dash does.
     */
    barsStylesheet(scheme: CustomScheme): string {
        const background = this.see(scheme.background, scheme);
        const ink = scheme.text;
        const inkRgb = this.rgb(ink);
        const hover = `box-shadow: inset 0 0 0 100px rgba(${inkRgb}, 0.17);`;
        const active = `box-shadow: inset 0 0 0 100px rgba(${inkRgb}, 0.28);`;
        const activeHover = `box-shadow: inset 0 0 0 100px rgba(${inkRgb}, 0.32);`;
        const rules: [string, string][] = [
            ['#panel', `background-color: ${background};\n  box-shadow: inset 0 -0.5px 0 0 rgba(${inkRgb}, 0.1);`],
            ['#panel .panel-button', `color: ${ink};`],
            ['#panel .panel-button:focus', hover],
            ['#panel .panel-button:hover', hover],
            ['#panel .panel-button:active', active],
            ['#panel .panel-button:checked', active],
            ['#panel .panel-button:active:hover', activeHover],
            ['#panel .panel-button:checked:hover', activeHover],
            ['#panel .panel-button#panelActivities .workspace-dot', `background-color: ${ink};`],
            ['#panel .panel-button.clock-display', `color: ${ink};`],
            ['#panel .panel-button.clock-display:focus .clock', hover],
            ['#panel .panel-button.clock-display:hover .clock', hover],
            ['#panel .panel-button.clock-display:active .clock', active],
            ['#panel .panel-button.clock-display:checked .clock', active],
            ['#panel .panel-button.clock-display:active .clock:hover', activeHover],
            ['#panel .panel-button.clock-display:checked .clock:hover', activeHover],
            ['.popup-menu-boxpointer .popup-menu-content', `background-color: ${background};`],
            ['.popup-menu-boxpointer .quick-settings', `background-color: ${background};`],
            ['#dashtodockContainer #dash .dash-background', `background-color: ${background};`],
            ['#dashtodockContainer:overview #dash .dash-background', `background-color: ${this.see(this.surface(scheme), scheme)};`],
        ];
        return [
            '',
            '/* The top bar and the dock in the color scheme. */',
            ...rules.map(([selector, declaration]) => `${selector} {\n  ${declaration} }`),
            '',
        ].join('\n\n');
    }

    /** The extension's desktop and overview dock in the scheme's surface, at its opacity, and saved corner radius. */
    nativeDockStylesheet(scheme: CustomScheme, radius: number): string {
        const surface = this.see(this.surface(scheme), scheme);
        const text = scheme.text;
        const textRgb = this.rgb(text);
        const safeRadius = Math.max(0, Math.min(40, Math.trunc(radius)));
        return [
            '/* Theme My GNOME native dock: the scheme surface and configurable shape. */',
            `#theme-my-gnome-native-dock {\n  background-color: ${surface};\n  border-radius: ${safeRadius}px;\n  color: ${text}; }`,
            `#theme-my-gnome-native-dock .theme-my-gnome-dock-button.focused,\n#theme-my-gnome-native-dock .theme-my-gnome-dock-button:checked {\n  background-color: rgba(${textRgb}, 0.08); }`,
            `#theme-my-gnome-native-dock .theme-my-gnome-dock-button:hover {\n  background-color: rgba(${textRgb}, 0.12); }`,
            `#theme-my-gnome-native-dock .theme-my-gnome-dock-button:focus {\n  background-color: rgba(${textRgb}, 0.16); }`,
            `#theme-my-gnome-native-dock .theme-my-gnome-dock-separator {\n  background-color: rgba(${textRgb}, 0.24); }`,
            `#theme-my-gnome-native-dock .theme-my-gnome-dock-indicator {\n  background-color: ${text}; }`,
            '',
        ].join('\n\n');
    }

    /**
     * Dash to Dock's icons on the dock's own color: the overview's dash paints each icon in the
     * scheme's surface, which shows as darker tiles on the dock. Hover, focus and the focused app are layers of the
     * scheme's text over the dock. Two ids outweigh the overview's and Dash to Dock's rules.
     *
     * The line between the favorites and the other open apps is Dash to Dock's faint white, lost on a light dock: it
     * takes the scheme's text, stronger on a light dock. Dash to Dock's rule for it names the dock's side and how it
     * is drawn (extended, shrunk): one rule for each, the widget's type making it weigh a little more.
     */
    dockIconsStylesheet(scheme: CustomScheme): string {
        const inkRgb = this.rgb(scheme.text);
        const states: [string, string][] = [
            ['', 'transparent'],
            ['.focused', `rgba(${inkRgb}, 0.12)`],
            [':hover', `rgba(${inkRgb}, 0.1)`],
            [':focus', `rgba(${inkRgb}, 0.1)`],
            [':checked', `rgba(${inkRgb}, 0.16)`],
            [':active', `rgba(${inkRgb}, 0.2)`],
        ];
        const rules = states.flatMap(([state, color]) => ['.overview-tile', '.show-apps'].map(item =>
            `#dashtodockContainer #dash .dash-item-container ${item}${state} .overview-icon {\n  background-color: ${color}; }`));
        const line = `rgba(${inkRgb}, ${this.colorMath.luminance(scheme.background) > 0.5 ? 0.3 : 0.15})`;
        for (const side of ['bottom', 'top', 'left', 'right'])
            for (const drawn of ['', '.shrink', '.extended', '.extended.shrink'])
                rules.push(`#dashtodockContainer.${side}${drawn} #dash StWidget.dash-separator {\n  background-color: ${line}; }`);
        return ['', '/* The dock\'s icons on the dock\'s own color, and its separator in the scheme\'s text. */', ...rules, ''].join('\n\n');
    }

    /**
     * The menus, quick settings, calendar, notifications, dialogs, switchers and other popups: GNOME's own dark rules
     * for them, with GNOME's selectors so its cascade is kept whole and this stylesheet, loaded after GNOME's, wins
     * each tie. Each gray goes to its place between the scheme's background (0) and text (1); shades go towards the
     * text, whether the scheme is light or dark. The menus' own background comes with the top bar.
     */
    widgetsStylesheet(scheme: CustomScheme, dark: boolean, accentColor?: string, translucent = false): string {
        const math = this.colorMath;
        const accent = accentColor === undefined ? null : math.normalize(accentColor);
        const tone = (place: string) => math.mix(scheme.background, scheme.text, Number(place));
        let template = this.fileSystem.readText(this.shellTemplatePath) ?? '';
        if (translucent && template)
            template = this.glassWidgets(template, scheme, dark, tone);
        const body = template
            .replace(/@TONE_RGB([+-][\d.]+)@/g, (_match, place: string) => this.rgb(tone(place)))
            .replace(/@TONE([+-][\d.]+)@/g, (_match, place: string) => tone(place))
            .replaceAll('@SHADE@', dark ? 'st-lighten' : 'st-darken')
            .replaceAll('@DEEPEN@', dark ? 'st-darken' : 'st-lighten')
            .replaceAll('@ACCENT_INK@', accent === null
                ? dark ? 'st-mix(-st-accent-color, #ffffff, 60%)' : '-st-accent-color'
                : dark ? math.mix(accent, '#ffffff', 0.6) : accent);
        return body ? this.accentColors(`\n\n${body}`, accentColor) : '';
    }

    /**
     * The menus, dialogs, popups and tooltips see-through: the surfaces in SHELL_SURFACES at the scheme's opacity,
     * and what GNOME draws on them as layers of the scheme's text. A banner is GNOME's message, on the desktop.
     */
    private glassWidgets(template: string, scheme: CustomScheme, dark: boolean, tone: (place: string) => string): string {
        const alpha = scheme.alpha;
        const surface = (value: string): string => {
            const solid = /^@TONE([+-][\d.]+)@$/.exec(value);
            if (solid !== null)
                return `rgba(${this.rgb(tone(solid[1]!))}, ${alpha})`;
            const layer = /^rgba\(@TONE_RGB([+-][\d.]+)@,\s*([\d.]+)\)$/.exec(value);
            if (layer !== null)
                return `rgba(${this.rgb(tone(layer[1]!))}, ${Math.min(alpha, Number(layer[2]))})`;
            return value;
        };
        const glass = this.glass.apply(template, {
            place: atom => {
                const match = /^@TONE([+-][\d.]+)@$/.exec(atom);
                return match === null || Number(match[1]) < 0 ? null : Number(match[1]);
            },
            inkRgb: this.rgb(scheme.text),
            dark,
            surfaces: Object.fromEntries(SHELL_SURFACES.map(selector => [selector, surface])),
        });
        const banner = `rgba(${this.rgb(tone(String(BANNER_PLACE)))}, ${alpha})`;
        return `${glass}\n\n/* Notification banners float on the desktop. */\n\n.message.notification-banner {\n  background-color: ${banner}; }\n`;
    }

    /** The overview's own surfaces see-through, and the tint over the wallpaper behind the overview. */
    private glassOverview(template: string, scheme: CustomScheme, dark: boolean): string {
        const alpha = scheme.alpha;
        const places: Record<string, number> = { '@OVERVIEW@': 0, '@SURFACE@': 0, '@INK@': 1, '@ENTRY@': 0.08, '@ENTRY_HOVER@': 0.14, '@ENTRY_DISABLED@': 0.04 };
        const surfaces: Record<string, (value: string) => string> = Object.fromEntries(OVERVIEW_SURFACES.map(selector =>
            [selector, (value: string) => value === '@SURFACE@' ? `rgba(@SURFACE_RGB@, ${alpha})` : value]));
        surfaces['#overviewGroup'] = () => 'transparent';
        surfaces['.workspace-animation'] = value => value;
        const glass = this.glass.apply(template, { place: atom => places[atom] ?? null, inkRgb: '@INK_RGB@', dark, surfaces });
        return `${glass}\n/* The tint over the wallpaper behind the overview. */\n#theme-my-gnome-overview-tint {\n  background-color: rgba(@OVERVIEW_RGB@, ${alpha}); }\n`;
    }

    /** A color at the scheme's opacity, as rgba() when the scheme is translucent. */
    private see(color: string, scheme: CustomScheme): string {
        return scheme.translucent ? `rgba(${this.rgb(color)}, ${scheme.alpha})` : color;
    }

    /** Replaces GNOME Shell's named accent colors with the exact accent saved in the appearance. */
    private accentColors(stylesheet: string, accentColor?: string): string {
        if (accentColor === undefined)
            return stylesheet;
        const accent = this.colorMath.normalize(accentColor);
        return stylesheet
            .replaceAll('-st-accent-color', accent)
            .replaceAll('-st-accent-fg-color', this.colorMath.readableForeground(accent));
    }

    /** The scheme's surface, or one that stands apart from its background when the scheme's does not. */
    private surface(scheme: CustomScheme): string {
        const math = this.colorMath;
        return Math.abs(math.luminance(scheme.surface) - math.luminance(scheme.background)) > 0.02 ? scheme.surface : math.mix(scheme.background, scheme.text, 0.08);
    }

    rgb(color: string): string {
        return this.colorMath.toRgb(color).join(', ');
    }
}
