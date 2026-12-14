import type Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export interface AppRestartRule {
    readonly app: string;
    readonly process: string;
    readonly command: string;
    readonly background: boolean;
}

/** Parse a command with quoted arguments. GLib launches it directly with the user's session environment. */
export function restartCommand(command: string): string[] {
    try {
        const [, words] = GLib.shell_parse_argv(command);
        return words?.[0] && GLib.find_program_in_path(words[0]) ? words : [];
    } catch {
        return [];
    }
}

/** Add-on keys that changed: Tiling My GNOME is now Tile My GNOME, so declining one declines the other. */
const RENAMED_ADD_ONS: Readonly<Record<string, string>> = { 'tiling-my-gnome@augvic': 'tile-my-gnome@augvic' };

/** Theme My GNOME's own settings, as opposed to the looks it applies, kept in the extension's GSettings schema. */
export class Preferences {
    constructor(private readonly settings: Gio.Settings) {}

    currentProfile(): string {
        return this.settings.get_string('current-profile');
    }

    setCurrentProfile(path: string): void {
        this.settings.set_string('current-profile', path);
    }

    /** The interface language picked: '' for the system's. */
    language(): string {
        return this.settings.get_string('language');
    }

    setLanguage(code: string): void {
        this.settings.set_string('language', code);
    }

    /** Calls back once the interface language changed. */
    connectLanguage(changed: () => void): number {
        return this.settings.connect('changed::language', () => changed());
    }

    disconnect(id: number): void {
        this.settings.disconnect(id);
    }

    /** Calls back whenever another profile becomes the one in use. */
    connectCurrentProfile(changed: () => void): number {
        return this.settings.connect('changed::current-profile', () => changed());
    }

    reopenApps(): 'ask' | 'always' | 'never' {
        const value = this.settings.get_string('reopen-apps');
        return value === 'always' || value === 'never' ? value : 'ask';
    }

    setReopenApps(choice: 'ask' | 'always' | 'never'): void {
        this.settings.set_string('reopen-apps', choice);
    }

    appRestartRules(): AppRestartRule[] {
        const rules = this.settings.get_value('app-restart-rules').deepUnpack() as [string, string, string, boolean][];
        return rules.map(([app, process, command, background]) => ({ app, process, command, background }));
    }

    setAppRestartRules(rules: readonly AppRestartRule[]): void {
        this.settings.set_value('app-restart-rules', new GLib.Variant('a(sssb)', rules.map((rule): [string, string, string, boolean] => [
            rule.app, rule.process, rule.command, rule.background,
        ])));
    }

    /** Whether the user allowed the login screen to be updated without asking for the password. */
    loginScreenUnattended(): boolean {
        return this.settings.get_boolean('login-screen-unattended');
    }

    setLoginScreenUnattended(allowed: boolean): void {
        this.settings.set_boolean('login-screen-unattended', allowed);
    }

    /** The stylesheet laid over GNOME Shell's theme by the last look applied, or '' for none. */
    shellStylesheet(): string {
        return this.settings.get_string('shell-stylesheet');
    }

    setShellStylesheet(path: string): void {
        this.settings.set_string('shell-stylesheet', path);
    }

    /** What apps were last shown, as ProfileSummary.look says it, or '' when nothing has been applied since. */
    appliedLook(): string {
        return this.settings.get_string('applied-look');
    }

    setAppliedLook(look: string): void {
        this.settings.set_string('applied-look', look);
    }

    /** The blur the last look applied asks of the Shell, as JSON, or '' for none. */
    shellBlur(): string {
        return this.settings.get_string('shell-blur');
    }

    setShellBlur(look: string): void {
        this.settings.set_string('shell-blur', look);
    }

    migratedFromChameleon(): boolean {
        return this.settings.get_boolean('migrated-from-chameleon');
    }

    setMigratedFromChameleon(): void {
        this.settings.set_boolean('migrated-from-chameleon', true);
    }

    migratedKvantumSchemes(): boolean {
        return this.settings.get_boolean('migrated-kvantum-schemes');
    }

    setMigratedKvantumSchemes(): void {
        this.settings.set_boolean('migrated-kvantum-schemes', true);
    }

    /** Add-ons the user asked not to be offered again; an old add-on key counts for the add-on it was renamed to. */
    declinedAddOns(): Set<string> {
        return new Set(this.settings.get_strv('declined-add-ons').map(key => RENAMED_ADD_ONS[key] ?? key));
    }

    declineAddOns(keys: readonly string[]): void {
        this.settings.set_strv('declined-add-ons', [...new Set([...this.declinedAddOns(), ...keys])].sort());
    }

    quickSwitch(): { enabled: boolean; shortcut: string } {
        return { enabled: this.settings.get_boolean('quick-switch-enabled'), shortcut: this.settings.get_strv('quick-switch')[0] ?? '' };
    }

    setQuickSwitch(enabled: boolean, shortcut: string): void {
        this.settings.set_boolean('quick-switch-enabled', enabled);
        this.settings.set_strv('quick-switch', shortcut ? [shortcut] : []);
    }
}
