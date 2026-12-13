import GLib from 'gi://GLib';

import type { Configuration } from '../../configuration/index.js';
import type { FileSystem, JsoncEditor, ManagedBlock } from '../../environment/index.js';
import { SafeError } from '../../errors/index.js';
import type { Appearance, CustomScheme, ToolkitChoices } from '../../models/index.js';
import type { ColorMath, CustomSchemeBuilder } from '../../palette/index.js';
import type { Backend } from '../backend/index.js';

const SNIPPET = 'theme-my-gnome';
const START = '/* >>> theme-my-gnome >>> */';
const END = '/* <<< theme-my-gnome <<< */';

/** A managed CSS snippet in every registered vault, without touching notes or the selected Obsidian theme. */
export class Obsidian implements Backend {
    readonly key = 'obsidian';
    readonly label = 'Obsidian';
    readonly description = 'A color-scheme CSS snippet and appearance settings in registered Obsidian vaults.';
    private readonly registries: readonly string[];

    constructor(configuration: Configuration, private readonly files: FileSystem, private readonly jsonc: JsoncEditor,
        private readonly block: ManagedBlock, private readonly math: ColorMath, private readonly builder: CustomSchemeBuilder) {
        this.registries = [configuration.join(configuration.configHome, 'obsidian', 'obsidian.json'),
            configuration.join(configuration.home, '.var', 'app', 'md.obsidian.Obsidian', 'config', 'obsidian', 'obsidian.json'),
            configuration.join(configuration.home, 'snap', 'obsidian', 'current', '.config', 'obsidian', 'obsidian.json')];
    }

    /** Only existing vault configuration folders are touched; duplicate or stale registry entries are skipped. */
    configurations(): string[] {
        const found = new Set<string>();
        for (const registry of this.registries) {
            let data: unknown;
            try { data = JSON.parse(this.files.readText(registry) ?? 'null'); } catch { continue; }
            if (data === null || typeof data !== 'object' || !('vaults' in data))
                continue;
            const vaults: unknown = data.vaults;
            if (vaults === null || typeof vaults !== 'object' || Array.isArray(vaults))
                continue;
            for (const value of Object.values(vaults)) {
                if (value === null || typeof value !== 'object' || !('path' in value) || typeof value.path !== 'string' || !GLib.path_is_absolute(value.path))
                    continue;
                const configured = 'configDir' in value && typeof value.configDir === 'string' ? value.configDir : '.obsidian';
                if (!configured || configured === '.' || configured === '..' || configured.includes('/') || configured.includes('\\'))
                    continue;
                const directory = GLib.canonicalize_filename(`${value.path}/${configured}`, null);
                if (this.files.isDirectory(directory))
                    found.add(directory);
            }
        }
        return [...found].sort();
    }

    isAvailable(): boolean { return this.configurations().length > 0; }
    managedFiles(): string[] {
        return this.configurations().flatMap(directory => [`${directory}/appearance.json`, `${directory}/snippets/${SNIPPET}.css`]);
    }
    snapshotSettings(): Record<string, string> { return {}; }
    restoreSettings(): void {}

    apply(appearance: Appearance, toolkits: ToolkitChoices): void {
        let failures = 0;
        for (const directory of this.configurations()) {
            const snippet = `${directory}/snippets/${SNIPPET}.css`;
            try {
                const contents = this.files.readText(snippet);
                if (contents === null && (this.files.exists(snippet) || this.files.isSymlink(snippet))) {
                    failures++;
                    continue;
                }
                const existing = contents ?? '';
                const starts = existing.split(START).length - 1;
                const ends = existing.split(END).length - 1;
                if (starts !== ends || starts > 1 || (starts === 1 && existing.indexOf(END) < existing.indexOf(START))) {
                    failures++;
                    continue;
                }
                const snippetTarget = this.files.isSymlink(snippet) ? this.files.realPath(snippet) : snippet;
                if (toolkits.palette === null) {
                    if (starts === 1)
                        this.block.remove(snippetTarget, '/*', ' */');
                    continue;
                }
                const path = `${directory}/appearance.json`;
                const previous = this.files.readText(path);
                if (previous === null && (this.files.exists(path) || this.files.isSymlink(path))) {
                    failures++;
                    continue;
                }
                const next = this.jsonc.addToStringArray(previous ?? '{}\n', 'enabledCssSnippets', SNIPPET);
                if (next === null || this.files.readText(path) !== previous) {
                    failures++;
                    continue;
                }
                const stylesheet = this.stylesheet(toolkits.palette, appearance.colors.accent);
                if (!existing.includes(`${START}\n${stylesheet}\n${END}`))
                    this.block.write(snippetTarget, stylesheet, '/*', ' */');
                if (next !== previous && this.files.readText(path) !== previous) {
                    failures++;
                    continue;
                }
                if (next !== previous)
                    this.files.writeText(this.files.isSymlink(path) ? this.files.realPath(path) : path, next);
            } catch {
                failures++;
            }
        }
        if (failures > 0)
            throw new SafeError(`Could not apply the Obsidian theme to ${failures} vault(s); check their appearance settings and file permissions.`);
    }

    stylesheet(scheme: CustomScheme, accentColor: string): string {
        const math = this.math;
        const background = math.normalize(scheme.background);
        const surface = math.normalize(scheme.surface);
        const header = math.normalize(scheme.header);
        const text = math.normalize(scheme.text);
        const headerText = this.builder.headerText(scheme);
        const accent = math.normalize(accentColor);
        const accentText = math.readableForeground(accent);
        const muted = this.builder.mutedText(scheme);
        const border = this.builder.border(scheme);
        const hover = math.mix(surface, text, 0.09);
        const selection = math.mix(surface, accent, 0.3);
        const accentHover = math.mix(accent, accentText, 0.15);
        const [hue, lightness, saturation] = math.toHls(accent);
        const variables: Record<string, string> = {
            'background-primary': surface, 'background-primary-alt': hover,
            'background-secondary': background, 'background-secondary-alt': header,
            'background-modifier-hover': hover, 'background-modifier-active-hover': selection,
            'background-modifier-border': border, 'background-modifier-border-hover': muted,
            'background-modifier-border-focus': accent, 'background-modifier-form-field': hover,
            'text-normal': text, 'text-muted': muted, 'text-faint': muted,
            'text-on-accent': accentText, 'text-on-accent-inverted': accentText,
            'text-accent': accent, 'text-accent-hover': accentHover, 'text-selection': selection,
            'caret-color': accent, 'interactive-normal': hover, 'interactive-hover': selection,
            'interactive-accent': accent, 'interactive-accent-hover': accentHover,
            'accent-h': String(Math.round(hue * 360)), 'accent-s': `${(saturation * 100).toFixed(1)}%`,
            'accent-l': `${(lightness * 100).toFixed(1)}%`, 'color-accent': accent,
            'color-accent-1': accentHover, 'color-accent-2': accentHover,
            'titlebar-background': header, 'titlebar-background-focused': header,
            'titlebar-text-color': headerText, 'titlebar-text-color-focused': headerText,
            'ribbon-background': header, 'ribbon-background-collapsed': header,
            'tab-container-background': header, 'tab-background-active': surface,
            'tab-text-color': muted, 'tab-text-color-active': text, 'tab-text-color-focused-active': text,
            'tab-text-color-focused-active-current': text, 'tab-divider-color': border, 'tab-outline-color': border,
            'icon-color': text, 'icon-color-hover': text, 'icon-color-focused': text, 'icon-color-active': accent,
            'nav-item-color': text, 'nav-item-color-hover': text, 'nav-item-color-active': text,
            'nav-item-background-hover': hover, 'nav-item-background-active': selection,
            'code-background': hover, 'code-normal': text, 'link-color': accent, 'link-color-hover': accentHover,
        };
        return ['.theme-light, .theme-dark {', ...Object.entries(variables).map(([key, value]) => `  --${key}: ${value};`), '}'].join('\n');
    }
}
