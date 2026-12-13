import type { CustomScheme } from '../../models/index.js';
import type { ColorMath } from '../color_math/index.js';

export type Sections = Record<string, Record<string, string>>;
/**
 * The backgrounds a translucent scheme lets the desktop show through: windows, views, header bars, sidebars, cards,
 * dialogs, and the popovers, menus and dropdowns that float over them, so the whole app is as see-through as GNOME
 * Shell's own surfaces.
 */
const GLASS: ReadonlySet<string> = new Set([
    'window_bg_color', 'view_bg_color', 'headerbar_bg_color', 'headerbar_backdrop_color', 'sidebar_bg_color', 'sidebar_backdrop_color',
    'secondary_sidebar_bg_color', 'card_bg_color', 'dialog_bg_color', 'popover_bg_color', 'theme_bg_color', 'theme_base_color', 'theme_unfocused_bg_color', 'theme_unfocused_base_color',
]);
/**
 * The dialogs libadwaita draws inside their window (AdwDialog's floating and bottom sheets). GTK cannot blur what is
 * behind them there, so with translucent backgrounds the window's own content would show through them: they keep the
 * scheme's colors, solid, as do the window's own backgrounds within them.
 */
const IN_WINDOW_SHEETS = 'floating-sheet > sheet, bottom-sheet > sheet';
const STATUS_COLORS: Readonly<Record<string, string>> = { ForegroundNegative: '#da4453', ForegroundNeutral: '#f67400', ForegroundPositive: '#27ae60' };

/**
 * Expands a custom scheme's four colors into everything each toolkit needs: the named colors libadwaita and
 * GTK 3's Adwaita read, and every group of a KDE color scheme.
 */
export class CustomSchemeBuilder {
    constructor(private readonly colorMath: ColorMath) {}

    isDark(scheme: CustomScheme): boolean {
        return this.colorMath.luminance(scheme.background) < 0.18;
    }

    button(scheme: CustomScheme): string {
        return this.colorMath.mix(scheme.surface, scheme.text, 0.1);
    }

    border(scheme: CustomScheme): string {
        return this.colorMath.mix(scheme.background, scheme.text, 0.18);
    }

    mutedText(scheme: CustomScheme): string {
        return this.colorMath.mix(scheme.text, scheme.background, 0.4);
    }

    /** Header bars can be very different from the window, so their text gets whichever color reads best. */
    headerText(scheme: CustomScheme): string {
        const contrast = Math.abs(this.colorMath.luminance(scheme.header) - this.colorMath.luminance(scheme.text));
        return contrast > 0.35 ? scheme.text : this.colorMath.readableForeground(scheme.header);
    }

    /**
     * The scheme's colors with the backgrounds in GLASS at the scheme's opacity, as rgba() both GTK 3 and GTK 4
     * read, in named colors and CSS variables alike.
     */
    glass(colors: Record<string, string>, scheme: CustomScheme): Record<string, string> {
        if (!scheme.translucent)
            return colors;
        return Object.fromEntries(Object.entries(colors).map(([name, value]) => [name, GLASS.has(name) ? this.rgba(value, scheme.alpha) : value]));
    }

    rgba(color: string, alpha: number): string {
        const [red, green, blue] = this.colorMath.toRgb(color);
        return `rgba(${red}, ${green}, ${blue}, ${alpha.toFixed(2)})`;
    }

    gtk4Rules(scheme: CustomScheme): string[] {
        const named = this.glass(this.libadwaitaColors(scheme), scheme);
        const rules = Object.entries(named).map(([name, value]) => `@define-color ${name} ${value};`);
        const variables = Object.entries(named).map(([name, value]) => `--${name.replaceAll('_', '-')}: ${value};`).join(' ');
        rules.push(`:root { ${variables} }`);
        return rules;
    }

    /** Solid backgrounds for the dialogs drawn inside their window, for translucent schemes (see IN_WINDOW_SHEETS). */
    gtk4DialogRules(scheme: CustomScheme): string[] {
        if (!scheme.translucent)
            return [];
        return [`${IN_WINDOW_SHEETS} { background-color: ${scheme.background}; --window-bg-color: ${scheme.background}; --dialog-bg-color: ${scheme.background}; }`];
    }

    gtk3Rules(scheme: CustomScheme): string[] {
        const colors: Record<string, string> = {
            theme_bg_color: scheme.background,
            theme_fg_color: scheme.text,
            theme_base_color: scheme.surface,
            theme_text_color: scheme.text,
            theme_unfocused_bg_color: scheme.background,
            theme_unfocused_fg_color: scheme.text,
            theme_unfocused_base_color: scheme.surface,
            theme_unfocused_text_color: scheme.text,
            insensitive_bg_color: scheme.background,
            insensitive_fg_color: this.mutedText(scheme),
            borders: this.border(scheme),
            unfocused_borders: this.border(scheme),
            ...this.libadwaitaColors(scheme),
        };
        return Object.entries(this.glass(colors, scheme)).map(([name, value]) => `@define-color ${name} ${value};`);
    }

    /** Chromium samples synthetic GTK widgets marked .chromium to color its own interface. */
    chromiumRules(scheme: CustomScheme): string[] {
        const headerText = this.headerText(scheme);
        return [
            `window.background.chromium { background-image: none; background-color: ${scheme.header}; color: ${headerText}; } /* chromium */`,
            `#headerbar.chromium { background-image: none; background-color: ${scheme.header}; color: ${headerText}; } /* chromium */`,
            `#headerbar.chromium:backdrop { background-image: none; background-color: ${scheme.background}; } /* chromium */`,
            `label.chromium { color: ${headerText}; } /* chromium */`,
            `entry.chromium { background-image: none; background-color: ${scheme.surface}; color: ${scheme.text}; } /* chromium */`,
            `menu.chromium, popover.chromium { background-image: none; background-color: ${scheme.surface}; color: ${scheme.text}; } /* chromium */`,
            `menu.chromium label.chromium, popover.chromium label.chromium { color: ${scheme.text}; } /* chromium */`,
        ];
    }

    libadwaitaColors(scheme: CustomScheme): Record<string, string> {
        const headerText = this.headerText(scheme);
        return {
            window_bg_color: scheme.background,
            window_fg_color: scheme.text,
            view_bg_color: scheme.surface,
            view_fg_color: scheme.text,
            headerbar_bg_color: scheme.header,
            headerbar_fg_color: headerText,
            headerbar_backdrop_color: scheme.background,
            sidebar_bg_color: scheme.header,
            sidebar_fg_color: headerText,
            sidebar_backdrop_color: scheme.background,
            secondary_sidebar_bg_color: this.colorMath.mix(scheme.header, scheme.background, 0.5),
            secondary_sidebar_fg_color: headerText,
            card_bg_color: scheme.surface,
            card_fg_color: scheme.text,
            dialog_bg_color: scheme.background,
            dialog_fg_color: scheme.text,
            popover_bg_color: scheme.surface,
            popover_fg_color: scheme.text,
            thumbnail_bg_color: scheme.surface,
            thumbnail_fg_color: scheme.text,
        };
    }

    kdeSections(scheme: CustomScheme): Sections {
        const headerText = this.headerText(scheme);
        const groups: Record<string, readonly [string, string]> = {
            'Colors:Window': [scheme.background, scheme.text],
            'Colors:View': [scheme.surface, scheme.text],
            'Colors:Button': [this.button(scheme), scheme.text],
            'Colors:Selection': [scheme.text, scheme.background],
            'Colors:Tooltip': [scheme.header, headerText],
            'Colors:Complementary': [scheme.header, headerText],
            'Colors:Header': [scheme.header, headerText],
            'Colors:Header][Inactive': [scheme.background, scheme.text],
        };
        const sections: Sections = {
            'ColorEffects:Disabled': { ColorEffect: '0', ContrastAmount: '0.65', ContrastEffect: '1', IntensityAmount: '0.1', IntensityEffect: '2' },
            'ColorEffects:Inactive': { ChangeSelectionColor: 'true', Enable: 'false' },
        };
        for (const [group, [background, foreground]] of Object.entries(groups))
            sections[group] = this.group(background, foreground, scheme);
        sections['General'] = { ColorScheme: scheme.kdeName, Name: `${scheme.name} (Custom)` };
        sections['WM'] = {
            activeBackground: this.colorMath.toKde(scheme.header),
            activeForeground: this.colorMath.toKde(headerText),
            inactiveBackground: this.colorMath.toKde(scheme.background),
            inactiveForeground: this.colorMath.toKde(this.mutedText(scheme)),
        };
        return sections;
    }

    group(background: string, foreground: string, scheme: CustomScheme): Record<string, string> {
        const math = this.colorMath;
        const values: Record<string, string> = {
            BackgroundNormal: math.toKde(background),
            BackgroundAlternate: math.toKde(math.mix(background, foreground, 0.05)),
            ForegroundNormal: math.toKde(foreground),
            ForegroundInactive: math.toKde(math.mix(foreground, background, 0.4)),
            ForegroundActive: math.toKde(foreground),
            ForegroundLink: math.toKde('#3daee9'),
            ForegroundVisited: math.toKde('#9b59b6'),
            DecorationFocus: math.toKde(this.border(scheme)),
            DecorationHover: math.toKde(this.border(scheme)),
        };
        for (const [key, color] of Object.entries(STATUS_COLORS))
            values[key] = math.toKde(color);
        return values;
    }

    renderKde(sections: Sections): string {
        return Object.entries(sections)
            .map(([section, values]) => `[${section}]\n${Object.entries(values).map(([key, value]) => `${key}=${value}\n`).join('')}`)
            .join('\n');
    }
}
