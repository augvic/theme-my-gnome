import type { Configuration } from '../../configuration/index.js';
import type { FileSystem, IniEditor, ManagedBlock } from '../../environment/index.js';
import type { Appearance, ToolkitChoices } from '../../models/index.js';
import type { ColorMath, CustomSchemeBuilder } from '../../palette/index.js';
import type { Backend } from '../backend/index.js';
import { FirefoxProfiles } from './firefox_profiles/index.js';
import { FirefoxStylesheets } from './firefox_stylesheets/index.js';

/** Firefox reads userChrome.css and userContent.css only while this is on. */
const STYLESHEETS_PREFERENCE = 'user_pref("toolkit.legacyUserProfileCustomizations.stylesheets", true);';

/**
 * Firefox: the scheme and the accent in its interface and its own pages, in a marked block of each profile's
 * userChrome.css and userContent.css, and the preference that makes Firefox read them in its user.js. Firefox reads
 * them when it starts: a running Firefox is reopened to show the new look (see FirefoxSession).
 */
export class Firefox implements Backend {
    readonly key = 'firefox';
    readonly label = 'Firefox';
    readonly description = "userChrome.css, userContent.css and user.js in each Firefox profile: the scheme and the accent in Firefox's interface and its own pages.";
    readonly profiles: FirefoxProfiles;
    readonly stylesheets: FirefoxStylesheets;

    constructor(
        configuration: Configuration,
        iniEditor: IniEditor,
        private readonly managedBlock: ManagedBlock,
        colorMath: ColorMath,
        customSchemeBuilder: CustomSchemeBuilder,
        fileSystem: FileSystem,
    ) {
        this.profiles = new FirefoxProfiles(configuration, iniEditor, fileSystem);
        this.stylesheets = new FirefoxStylesheets(colorMath, customSchemeBuilder);
    }

    isAvailable(): boolean {
        return this.profiles.directories().length > 0;
    }

    managedFiles(): string[] {
        return this.profiles.directories().flatMap(profile => [`${profile}/user.js`, `${profile}/chrome/userChrome.css`, `${profile}/chrome/userContent.css`]);
    }

    snapshotSettings(): Record<string, string> {
        return {};
    }

    restoreSettings(): void {}

    apply(appearance: Appearance, toolkits: ToolkitChoices): void {
        const scheme = toolkits.palette;
        for (const profile of this.profiles.directories()) {
            if (scheme === null) {
                // Firefox's own look, which follows GTK's light or dark style.
                this.managedBlock.remove(`${profile}/chrome/userChrome.css`, '/*', ' */');
                this.managedBlock.remove(`${profile}/chrome/userContent.css`, '/*', ' */');
                continue;
            }
            this.managedBlock.write(`${profile}/user.js`, STYLESHEETS_PREFERENCE, '//');
            this.managedBlock.write(`${profile}/chrome/userChrome.css`, this.stylesheets.userChrome(scheme, appearance.colors.accent), '/*', ' */');
            this.managedBlock.write(`${profile}/chrome/userContent.css`, this.stylesheets.userContent(scheme, appearance.colors.accent), '/*', ' */');
        }
    }
}

export { FirefoxProfiles } from './firefox_profiles/index.js';
export { FirefoxStylesheets } from './firefox_stylesheets/index.js';
