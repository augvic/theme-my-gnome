import type { Configuration } from '../../../configuration/index.js';
import type { FileSystem, IniEditor } from '../../../environment/index.js';

/**
 * The folders Firefox keeps its profiles in: its own XDG folder (Firefox 147 and later), the older ~/.mozilla, and
 * those of the Flatpak and Snap packages.
 */
const ROOTS: readonly (readonly string[])[] = [
    ['<config>', 'mozilla', 'firefox'],
    ['.mozilla', 'firefox'],
    ['.var', 'app', 'org.mozilla.firefox', 'config', 'mozilla', 'firefox'],
    ['.var', 'app', 'org.mozilla.firefox', '.mozilla', 'firefox'],
    ['snap', 'firefox', 'common', '.mozilla', 'firefox'],
];

/** Every Firefox profile profiles.ini lists, in each place Firefox may be installed from. */
export class FirefoxProfiles {
    constructor(private readonly configuration: Configuration, private readonly iniEditor: IniEditor, private readonly fileSystem: FileSystem) {}

    roots(): string[] {
        return ROOTS.map(parts => parts[0] === '<config>'
            ? this.configuration.join(this.configuration.configHome, ...parts.slice(1))
            : this.configuration.join(this.configuration.home, ...parts));
    }

    /** The profiles' folders that exist, each once. */
    directories(): string[] {
        const found = new Set<string>();
        for (const root of this.roots()) {
            const sections = this.iniEditor.read(`${root}/profiles.ini`);
            for (const [name, values] of Object.entries(sections)) {
                const path = values['Path'];
                if (!name.startsWith('Profile') || !path)
                    continue;
                const directory = values['IsRelative'] === '0' ? path : `${root}/${path}`;
                if (this.fileSystem.isDirectory(directory))
                    found.add(directory.replace(/\/+$/, ''));
            }
        }
        return [...found];
    }
}
