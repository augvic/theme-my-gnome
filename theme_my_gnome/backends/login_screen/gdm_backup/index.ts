import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import type { Configuration } from '../../../configuration/index.js';
import type { FileSystem } from '../../../environment/index.js';
import { SafeError } from '../../../errors/index.js';
import type { ColorMath } from '../../../palette/index.js';

const INTERFACE = 'org/gnome/desktop/interface';
const PROFILE_FIELDS = [
    ['accent-color', '--gnome-accent'],
    ['color-scheme', '--color-scheme'],
    ['cursor-theme', '--cursor-theme'],
    ['cursor-size', '--cursor-size'],
    ['icon-theme', '--icon-theme'],
    ['font-name', '--font-name'],
] as const;
const RECIPE = /\/\* theme-my-gnome palette: (#[\da-f]{6}(?:,#[\da-f]{6}){5}) (#[\da-f]{6}) (#[\da-f]{6}) (light|dark) \*\//i;
const LOGIN_MARKER = /\/\* >>> (?:theme-my-gnome|chameleon) login >>> \*\//;

/** Read the appearance GDM actually has, as arguments the privileged helper can validate and replay. */
export class GdmBackup {
    private readonly database: string;
    private readonly resource: string;

    constructor(configuration: Configuration, private readonly files: FileSystem, private readonly math: ColorMath) {
        this.database = configuration.join(configuration.systemRoot, 'etc/dconf/db/gdm.d');
        this.resource = configuration.join(configuration.systemRoot, 'usr/share/gnome-shell/gnome-shell-theme.gresource');
    }

    capture(): string[] {
        const values = new Map<string, string>();
        for (const name of ['90-chameleon', '90-theme-my-gnome']) {
            const path = `${this.database}/${name}`;
            if (!this.files.isFile(path))
                continue;
            const text = this.files.readText(path);
            if (text === null)
                throw new SafeError('Could not read the login screen settings.');
            let section = '';
            for (const line of text.split('\n')) {
                const group = /^\s*\[([^\]]+)\]\s*$/.exec(line);
                if (group) {
                    section = group[1]!;
                    continue;
                }
                const pair = /^\s*([\w-]+)\s*=\s*(.+)$/.exec(line);
                if (section === INTERFACE && pair)
                    values.set(pair[1]!, pair[2]!);
            }
        }
        const settings = PROFILE_FIELDS.flatMap(([key, option]) => {
            const text = values.get(key);
            if (text === undefined)
                return [];
            const type = new GLib.VariantType(key === 'cursor-size' ? 'i' : 's');
            const value = String(GLib.Variant.parse(type, text, null, null).deepUnpack());
            if (key !== 'color-scheme')
                return [option, value];
            if (value === 'default')
                return [option, 'default'];
            if (value === 'prefer-light' || value === 'prefer-dark')
                return [option, value.slice('prefer-'.length)];
            throw new SafeError('The saved login screen color scheme is invalid.');
        });
        return [...settings, ...this.palette()];
    }

    private palette(): string[] {
        if (!this.files.isFile(this.resource))
            return [];
        const resource = Gio.Resource.load(this.resource);
        const data = resource.lookup_data('/org/gnome/shell/theme/gnome-shell-dark.css', Gio.ResourceLookupFlags.NONE);
        const css = new TextDecoder().decode(data.toArray());
        const marker = LOGIN_MARKER.exec(css);
        if (marker === null)
            return [];
        const rules = css.slice(marker.index + marker[0].length);
        const recipe = RECIPE.exec(rules);
        if (recipe)
            return this.paletteArgs(recipe[1]!, recipe[2]!, recipe[3]!, recipe[4]!);
        return this.previousPalette(rules);
    }

    /** Helpers predating backup support generated the same login rules without recording the palette explicitly. */
    private previousPalette(rules: string): string[] {
        const rule = (selector: string) => rules.split(`${selector} {`).at(-1)?.split('}')[0] ?? '';
        const color = (selector: string, property: string) =>
            new RegExp(`(?:^|[;\\s])${property}:\\s*(#[\\da-f]{6})[;\\s]`, 'i').exec(rule(selector))?.[1];
        const notListed = '.login-dialog .login-dialog-not-listed-button';
        const entry = '.login-dialog .login-dialog-prompt-entry';
        const palette = [
            color('#lockDialogGroup', 'background-color'), color(`${entry}:insensitive`, 'background-color'),
            color(entry, 'background-color'), color(`${entry}:hover`, 'background-color'),
            color(notListed, 'color'), color('.login-dialog .login-dialog-banner-view .login-dialog-banner', 'color'),
        ];
        const accent = /st-mix\((#[\da-f]{6}), #ffffff, 60%\)/i.exec(rule(`${entry}:focus`))?.[1];
        if (!accent || palette.some(value => value === undefined))
            throw new SafeError('Could not read the colors of the login screen theme.');
        const scheme = rule(`${notListed}:hover`).includes('st-darken(') ? 'light' : 'dark';
        return this.paletteArgs(palette.join(','), accent, this.math.readableForeground(accent), scheme);
    }

    private paletteArgs(colors: string, accent: string, foreground: string, scheme: string): string[] {
        return ['--gdm-colors', colors, '--accent', accent, '--accent-foreground', foreground, '--theme-color-scheme', scheme];
    }
}
