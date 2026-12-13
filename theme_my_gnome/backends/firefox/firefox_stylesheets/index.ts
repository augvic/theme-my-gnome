import type { CustomScheme } from '../../../models/index.js';
import type { ColorMath, CustomSchemeBuilder } from '../../../palette/index.js';

type Variables = Readonly<Record<string, string>>;

/**
 * The scheme in Firefox, through the design tokens its own stylesheets read: userChrome.css for its interface,
 * userContent.css for its own pages (settings, add-ons, the new tab page). Both are user stylesheets, which rank
 * below Firefox's own unless marked important.
 *
 * Its interface is dressed as a libadwaita app's: the tab strip and the toolbars are one header bar, which takes the
 * window's background while the window is not focused. In a translucent scheme the header bar, the sidebar and the
 * menus let the desktop show through, as GTK apps' do; web pages stay solid, so they read as they were made.
 */
export class FirefoxStylesheets {
    constructor(private readonly colorMath: ColorMath, private readonly customSchemeBuilder: CustomSchemeBuilder) {}

    userChrome(scheme: CustomScheme, accentColor: string): string {
        const builder = this.customSchemeBuilder;
        const math = this.colorMath;
        const glass = (color: string): string => scheme.translucent ? builder.rgba(color, scheme.alpha) : color;
        const headerText = builder.headerText(scheme);
        const border = builder.border(scheme);
        return this.rules(':root', {
            '--toolbox-background-color': glass(scheme.header),
            '--toolbox-background-color-inactive': glass(scheme.background),
            '--toolbox-text-color': headerText,
            '--toolbox-text-color-inactive': headerText,
            // The toolbars are drawn over the tab strip's background, which already holds the header bar's color.
            '--toolbar-background-color': 'transparent',
            '--toolbar-text-color': headerText,
            // Firefox otherwise chooses its own icon color; currentColor also follows disabled and panel text.
            '--toolbarbutton-icon-fill': 'currentColor',
            '--tab-background-color-selected': glass(math.mix(scheme.header, headerText, 0.12)),
            '--tab-text-color-selected': headerText,
            '--tab-background-color-hover': glass(math.mix(scheme.header, headerText, 0.07)),
            '--toolbar-field-background-color': glass(math.mix(scheme.header, headerText, 0.08)),
            '--toolbar-field-text-color': headerText,
            '--toolbar-field-background-color-focus': scheme.surface,
            '--toolbar-field-text-color-focus': scheme.text,
            '--toolbar-field-border-color-focus': math.normalize(accentColor),
            '--panel-background-color': glass(scheme.surface),
            '--panel-text-color': scheme.text,
            '--panel-border-color': border,
            '--panel-separator-color': border,
            '--sidebar-background-color': glass(scheme.header),
            '--sidebar-text-color': headerText,
            '--sidebar-border-color': border,
            '--tabpanel-background-color': scheme.surface,
            ...this.accent(accentColor),
        });
    }

    /** Firefox's own pages only (about:), so web pages keep their own colors. */
    userContent(scheme: CustomScheme, accentColor: string): string {
        const builder = this.customSchemeBuilder;
        const accent = this.colorMath.normalize(accentColor);
        const border = builder.border(scheme);
        const rules = this.rules('  :root', {
            '--background-color-canvas': scheme.background,
            '--background-color-box': scheme.surface,
            '--text-color': scheme.text,
            '--text-color-deemphasized': builder.mutedText(scheme),
            '--card-border-color': border,
            '--border-color-deemphasized': border,
            '--link-color': accent,
            '--link-color-hover': this.shade(accent, 0.15),
            '--link-color-active': this.shade(accent, 0.3),
            '--newtab-background-color': scheme.background,
            '--newtab-background-color-secondary': scheme.surface,
            '--newtab-text-primary-color': scheme.text,
            '--newtab-primary-action-background': accent,
            ...this.accent(accentColor),
        }, '  ');
        return `@-moz-document url-prefix("about:") {\n${rules}\n}`;
    }

    accent(accentColor: string): Variables {
        const accent = this.colorMath.normalize(accentColor);
        const foreground = this.colorMath.readableForeground(accent);
        return {
            '--color-accent-primary': accent,
            '--color-accent-primary-hover': this.shade(accent, 0.15),
            '--color-accent-primary-active': this.shade(accent, 0.3),
            '--color-accent-primary-selected': accent,
            '--button-background-color-primary': accent,
            '--button-text-color-primary': foreground,
            '--focus-outline-color': accent,
        };
    }

    /** The accent toward the text drawn on it, as hovered and pressed buttons are. */
    shade(accent: string, ratio: number): string {
        return this.colorMath.mix(accent, this.colorMath.readableForeground(accent), ratio);
    }

    rules(selector: string, variables: Variables, indent = ''): string {
        const lines = Object.entries(variables).map(([name, value]) => `${indent}  ${name}: ${value} !important;`);
        return [`${selector} {`, ...lines, `${indent}}`].join('\n');
    }
}
