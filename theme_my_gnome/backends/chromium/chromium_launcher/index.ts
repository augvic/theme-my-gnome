import GLib from 'gi://GLib';

import type { Configuration } from '../../../configuration/index.js';
import type { FileSystem } from '../../../environment/index.js';

/** User desktop launchers keep the original commands, wrapped to load the current Chromium theme. */
export class ChromiumLauncher {
    readonly script: string;
    private readonly targetDirectory: string;
    private readonly applicationRoots: readonly string[];
    private readonly flagsFile: string;

    constructor(configuration: Configuration, private readonly files: FileSystem) {
        this.script = configuration.join(configuration.applicationData, 'chromium-theme-launch.sh');
        this.targetDirectory = configuration.join(configuration.dataHome, 'applications');
        this.applicationRoots = [configuration.dataHome, ...configuration.dataDirs].map(root => configuration.join(root, 'applications'));
        this.flagsFile = configuration.join(configuration.configHome, 'chromium-flags.conf');
    }

    managedFiles(): string[] {
        return [this.script, ...this.launchers().map(({ name }) => `${this.targetDirectory}/${name}`)];
    }

    apply(themeDirectory: string): void {
        const launchers = this.launchers();
        if (launchers.length === 0)
            return;
        this.files.writeText(this.script, this.scriptText(themeDirectory));
        for (const { name, text } of launchers) {
            const wrapped = this.wrap(text);
            const target = `${this.targetDirectory}/${name}`;
            if (wrapped !== text || this.files.isFile(target))
                this.files.writeText(target, wrapped);
        }
    }

    /** Only native Chromium launchers: Flatpak and Snap have different filesystem visibility. */
    launchers(): { name: string; text: string }[] {
        const found: { name: string; text: string }[] = [];
        for (const name of ['chromium.desktop', 'chromium-browser.desktop']) {
            for (const root of this.applicationRoots) {
                const text = this.files.readText(`${root}/${name}`);
                if (text === null)
                    continue;
                if (this.isNative(text))
                    found.push({ name, text });
                break;
            }
        }
        return found;
    }

    isNative(text: string): boolean {
        const exec = /^Exec=(.*)$/m.exec(text)?.[1] ?? '';
        if (exec.startsWith(this.prefix()))
            return true;
        try {
            const command = GLib.shell_parse_argv(exec)[1]?.[0] ?? '';
            return ['chromium', 'chromium-browser'].includes(command.split('/').at(-1) ?? '') && !command.startsWith('/snap/');
        } catch {
            return false;
        }
    }

    /** Quote using the desktop-entry Exec rules; field codes in the original command stay untouched. */
    prefix(): string {
        const quoted = this.script.replaceAll('%', '%%').replace(/[\\"`$]/g, '\\$&');
        return `/bin/sh "${quoted}" `;
    }

    wrap(text: string): string {
        const prefix = this.prefix();
        return text.replace(/^Exec=(.*)$/gm, (line, command: string) => command.startsWith(prefix) || !this.isNative(line) ? line : `Exec=${prefix}${command}`);
    }

    /** Arch's launcher reads this file itself; merge its extension paths with the theme instead of replacing them. */
    configuredExtensions(): string[] {
        const paths: string[] = [];
        const words: string[] = [];
        for (const line of (this.files.readText(this.flagsFile) ?? '').split('\n')) {
            if (!line.trim() || line.trimStart().startsWith('#'))
                continue;
            try {
                words.push(...(GLib.shell_parse_argv(line)[1] ?? []));
            } catch {
                // Chromium ignores malformed lines too.
            }
        }
        for (let i = 0; i < words.length; i++) {
            const word = words[i]!;
            const value = word.startsWith('--load-extension=') ? word.slice('--load-extension='.length)
                : word === '--load-extension' ? words[++i] ?? '' : '';
            if (value)
                paths.push(...value.split(',').filter(Boolean));
        }
        return paths;
    }

    scriptText(themeDirectory: string): string {
        const initial = [...new Set([...this.configuredExtensions(), themeDirectory])].join(',');
        return `#!/bin/sh\nextensions=${GLib.shell_quote(initial)}\nnext_extension=false\nfor argument do\n  if "$next_extension"; then\n    extensions="$extensions,$argument"\n    next_extension=false\n  else\n    case "$argument" in\n      --load-extension=*) extensions="$extensions,\${argument#--load-extension=}" ;;\n      --load-extension) next_extension=true ;;\n    esac\n  fi\ndone\nexec "$@" "--load-extension=$extensions"\n`;
    }
}
