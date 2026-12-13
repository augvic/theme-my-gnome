import type { Appearance } from '../../models/index.js';
import type { ExtensionSettingsStore, SettingsStore } from '../../environment/index.js';
import type { Backend } from '../backend/index.js';

const SHELL = 'org.gnome.shell';
const EXTENSION = 'org.gnome.shell.extensions.theme-my-gnome';
const SHELL_LAYOUT = 'app-picker-layout';
export const ORIGINAL_LAYOUT = 'original-app-picker-layout';
const NATIVE_DOCK = 'native-dock-enabled';
const DOCK_POSITION = 'native-dock-position';
const DOCK_AUTO_HIDE = 'native-dock-auto-hide';
const DOCK_ICON_SIZE = 'native-dock-icon-size';
const DOCK_RADIUS = 'native-dock-radius';
const START_IN_OVERVIEW = 'start-in-overview';

/** App-grid ordering and the native dock, through the Shell's settings and this extension's live controller. */
export class Applications implements Backend {
    readonly key = 'applications';
    readonly label = 'Applications';
    readonly description = 'GNOME Shell app-grid order, Theme My GNOME’s native dock and whether the session starts in the overview.';

    constructor(private readonly settings: SettingsStore, private readonly ownSettings: ExtensionSettingsStore) {}

    isAvailable(): boolean {
        return this.settings.hasKey(SHELL, SHELL_LAYOUT) || this.ownSettings.isAvailable();
    }

    managedFiles(): string[] {
        return [];
    }

    snapshotSettings(): Record<string, string> {
        const result: Record<string, string> = {};
        const layout = this.settings.get(SHELL, SHELL_LAYOUT);
        if (layout !== null)
            result[`${SHELL}/${SHELL_LAYOUT}`] = layout;
        for (const key of [ORIGINAL_LAYOUT, NATIVE_DOCK, DOCK_POSITION, DOCK_AUTO_HIDE, DOCK_ICON_SIZE, DOCK_RADIUS, START_IN_OVERVIEW]) {
            const value = this.ownSettings.get(key);
            if (value !== null)
                result[`${EXTENSION}/${key}`] = value;
        }
        return result;
    }

    restoreSettings(values: Readonly<Record<string, string>>): void {
        for (const [compound, value] of Object.entries(values)) {
            const slash = compound.lastIndexOf('/');
            const schema = compound.slice(0, slash);
            if (schema === EXTENSION)
                this.ownSettings.setRaw(compound.slice(slash + 1), value);
            else
                this.settings.setRaw(schema, compound.slice(slash + 1), value);
        }
    }

    apply(appearance: Appearance): void {
        this.applyAlphabeticalMenu(appearance.applications.alphabeticalMenu);
        this.ownSettings.setRaw(NATIVE_DOCK, String(appearance.applications.dashToDock));
        this.ownSettings.setString(DOCK_POSITION, appearance.applications.dockPosition);
        this.ownSettings.setRaw(DOCK_AUTO_HIDE, String(appearance.applications.dockAutoHide));
        this.ownSettings.setRaw(DOCK_ICON_SIZE, String(appearance.applications.dockIconSize));
        this.ownSettings.setRaw(DOCK_RADIUS, String(appearance.applications.dockRadius));
        this.ownSettings.setRaw(START_IN_OVERVIEW, String(appearance.applications.startInOverview));
    }

    applyAlphabeticalMenu(enabled: boolean): void {
        if (!this.settings.hasKey(SHELL, SHELL_LAYOUT))
            return;
        const saved = this.ownSettings.getString(ORIGINAL_LAYOUT) ?? '';
        if (enabled) {
            if (!saved) {
                const current = this.settings.get(SHELL, SHELL_LAYOUT);
                if (current !== null)
                    this.ownSettings.setString(ORIGINAL_LAYOUT, current);
            }
            // Clear saved positions. The Shell controller keeps the displayed icons sorted as they change.
            this.settings.setRaw(SHELL, SHELL_LAYOUT, '@aa{sv} []');
            return;
        }
        if (saved) {
            this.settings.setRaw(SHELL, SHELL_LAYOUT, saved);
            this.ownSettings.setString(ORIGINAL_LAYOUT, '');
        }
    }
}
