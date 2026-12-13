import type { Configuration } from '../../configuration/index.js';
import type { FileSystem, JsoncEditor } from '../../environment/index.js';
import type { Appearance, CustomScheme, ToolkitChoices } from '../../models/index.js';
import type { ColorMath, CustomSchemeBuilder } from '../../palette/index.js';
import type { Backend } from '../backend/index.js';

/** VS Code watches its JSONC settings and applies workbench colors without restarting its windows. */
export class VsCode implements Backend {
    readonly key = 'vscode';
    readonly label = 'Visual Studio Code';
    readonly description = 'Workbench and syntax colors in VS Code user settings, preserving existing customizations.';
    private readonly users: readonly string[];

    constructor(configuration: Configuration, private readonly files: FileSystem, private readonly jsonc: JsoncEditor,
        private readonly math: ColorMath, private readonly builder: CustomSchemeBuilder) {
        this.users = [configuration.join(configuration.configHome, 'Code', 'User'),
            configuration.join(configuration.home, '.var', 'app', 'com.visualstudio.code', 'config', 'Code', 'User'),
            configuration.join(configuration.home, 'snap', 'code', 'current', '.config', 'Code', 'User')];
    }

    settingsFiles(): string[] {
        return this.users.filter(user => this.files.isDirectory(user)).flatMap(user => [
            `${user}/settings.json`,
            ...this.files.list(`${user}/profiles`).map(profile => `${user}/profiles/${profile}/settings.json`).filter(path => this.files.isFile(path)),
        ]);
    }
    isAvailable(): boolean { return this.users.some(user => this.files.isDirectory(user)); }
    managedFiles(): string[] { return this.settingsFiles(); }
    snapshotSettings(): Record<string, string> { return {}; }
    restoreSettings(): void {}

    apply(appearance: Appearance, toolkits: ToolkitChoices): void {
        const colors = toolkits.palette === null ? null : this.colors(toolkits.palette, appearance.colors.accent);
        const syntax = toolkits.palette === null ? null : this.syntaxColors(toolkits.palette, appearance.colors.accent);
        const semantic = syntax === null ? null : this.semanticColors(syntax);
        for (const path of this.settingsFiles()) {
            const previous = this.files.readText(path);
            if (previous === null && colors === null)
                continue;
            let next = previous ?? '{}\n';
            next = this.jsonc.updateObject(next, 'workbench.colorCustomizations', colors) ?? next;
            next = this.jsonc.updateObject(next, 'editor.tokenColorCustomizations', syntax) ?? next;
            next = this.jsonc.updateNestedObject(next, 'editor.semanticTokenColorCustomizations', 'rules', semantic) ?? next;
            // Never rewrite malformed JSONC or replace a setting that is not an object.
            if (next !== previous && this.files.readText(path) === previous && this.jsonc.isValid(next))
                this.files.writeText(this.files.isSymlink(path) ? this.files.realPath(path) : path, next);
        }
    }

    /** Analogous colors from the accent, adjusted against the editor background for readability. */
    syntaxColors(scheme: CustomScheme, accentColor: string): Record<string, string> {
        const math = this.math;
        const background = math.normalize(scheme.surface);
        const accent = math.normalize(accentColor);
        const [accentHue, , accentSaturation] = math.toHls(accent);
        const [textHue, , textSaturation] = math.toHls(scheme.text);
        const saturation = accentSaturation >= 0.08 ? accentSaturation : textSaturation;
        const hue = accentSaturation >= 0.08 ? accentHue : textHue;
        const luminance = math.luminance(background);
        const contrast = (color: string): number => {
            const light = math.luminance(color);
            return (Math.max(light, luminance) + 0.05) / (Math.min(light, luminance) + 0.05);
        };
        const readable = (color: string, minimum = 4.5): string => {
            if (contrast(color) >= minimum)
                return color;
            const target = luminance > 0.179 ? '#000000' : '#ffffff';
            for (let step = 1; step <= 20; step++) {
                const adjusted = math.mix(color, target, step / 20);
                if (contrast(adjusted) >= minimum)
                    return adjusted;
            }
            return target;
        };
        const shade = (shift: number): string => saturation < 0.08
            ? readable(math.normalize(scheme.text))
            : readable(math.fromHls((hue + shift + 1) % 1, luminance < 0.18 ? 0.72 : 0.30, Math.min(0.8, Math.max(0.4, saturation))));
        return {
            comments: readable(math.mix(scheme.text, background, 0.4), 3),
            keywords: readable(accent), strings: shade(0.24), numbers: shade(0.36),
            types: shade(0.13), functions: shade(-0.13), variables: readable(math.normalize(scheme.text)),
        };
    }

    semanticColors(syntax: Readonly<Record<string, string>>): Record<string, string> {
        return {
            comment: syntax['comments']!, keyword: syntax['keywords']!, string: syntax['strings']!, number: syntax['numbers']!,
            class: syntax['types']!, interface: syntax['types']!, type: syntax['types']!, enum: syntax['types']!,
            typeParameter: syntax['types']!, namespace: syntax['types']!, function: syntax['functions']!,
            method: syntax['functions']!, variable: syntax['variables']!, parameter: syntax['variables']!,
            property: syntax['variables']!, enumMember: syntax['numbers']!,
        };
    }

    colors(scheme: CustomScheme, accentColor: string): Record<string, string> {
        const math = this.math;
        const background = math.normalize(scheme.background);
        const surface = math.normalize(scheme.surface);
        const header = math.normalize(scheme.header);
        const text = math.normalize(scheme.text);
        const headerText = this.builder.headerText(scheme);
        const accent = math.normalize(accentColor);
        const accentText = math.readableForeground(accent);
        const border = this.builder.border(scheme);
        const muted = this.builder.mutedText(scheme);
        const hover = math.mix(surface, text, 0.09);
        const selected = math.mix(surface, accent, 0.3);
        const input = math.mix(surface, text, 0.06);
        return {
            'foreground': text, 'disabledForeground': muted, 'focusBorder': accent, 'widget.border': border,
            'descriptionForeground': muted, 'icon.foreground': text, 'selection.background': selected,
            'window.activeBorder': border, 'window.inactiveBorder': border,
            'titleBar.activeBackground': header, 'titleBar.activeForeground': headerText,
            'titleBar.inactiveBackground': background, 'titleBar.inactiveForeground': muted,
            'activityBar.background': header, 'activityBar.foreground': headerText, 'activityBar.inactiveForeground': muted,
            'activityBar.border': border, 'activityBarBadge.background': accent, 'activityBarBadge.foreground': accentText,
            'sideBar.background': background, 'sideBar.foreground': text, 'sideBar.border': border,
            'sideBarTitle.foreground': text, 'sideBarSectionHeader.background': hover, 'sideBarSectionHeader.foreground': text,
            'panel.background': background, 'panel.foreground': text, 'panel.border': border,
            'panelTitle.activeForeground': text, 'panelTitle.inactiveForeground': muted, 'panelTitle.activeBorder': accent,
            'statusBar.background': header, 'statusBar.foreground': headerText, 'statusBar.border': border,
            'statusBar.noFolderBackground': header, 'statusBar.debuggingBackground': accent, 'statusBar.debuggingForeground': accentText,
            'editor.background': surface, 'editor.foreground': text, 'editorGutter.background': surface,
            'editorLineNumber.foreground': muted, 'editorLineNumber.activeForeground': text,
            'editor.selectionBackground': selected, 'editor.inactiveSelectionBackground': hover,
            'editor.lineHighlightBackground': hover, 'editorWidget.background': background, 'editorWidget.foreground': text,
            'editorWidget.border': border, 'editorGroup.border': border, 'editorGroupHeader.tabsBackground': background,
            'tab.activeBackground': surface, 'tab.activeForeground': text, 'tab.activeBorderTop': accent,
            'tab.inactiveBackground': background, 'tab.inactiveForeground': muted, 'tab.border': border,
            'terminal.background': surface, 'terminal.foreground': text,
            'input.background': input, 'input.foreground': text, 'input.border': border, 'input.placeholderForeground': muted,
            'dropdown.background': surface, 'dropdown.foreground': text, 'dropdown.border': border,
            'list.activeSelectionBackground': selected, 'list.activeSelectionForeground': text,
            'list.inactiveSelectionBackground': hover, 'list.inactiveSelectionForeground': text,
            'list.hoverBackground': hover, 'list.hoverForeground': text,
            'menu.background': surface, 'menu.foreground': text, 'menu.border': border,
            'menu.selectionBackground': selected, 'menu.selectionForeground': text,
            'button.background': accent, 'button.foreground': accentText,
            'button.hoverBackground': math.mix(accent, accentText, 0.15),
            'button.secondaryBackground': hover, 'button.secondaryForeground': text,
            'badge.background': accent, 'badge.foreground': accentText,
            'scrollbarSlider.background': `${muted}66`, 'scrollbarSlider.hoverBackground': `${muted}99`,
            'scrollbarSlider.activeBackground': `${muted}cc`, 'progressBar.background': accent,
            'textLink.foreground': accent, 'textLink.activeForeground': accent,
        };
    }
}
