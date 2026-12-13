import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import type { ReopenApps, WindowLayout } from '../../actions/index.js';
import type { Clock, FileSystem, ProfileSummary, WorkerClient, WorkerReplies } from '../../environment/index.js';
import type { Logger } from '../../logger/index.js';
import type { AppRelaunch, OpenWindow } from '../../models/index.js';
import type { Preferences } from '../../preferences/index.js';
import type { StShellStyles } from '../../shell_environment/index.js';
import type { ReopenPrompt } from '../reopen_prompt/index.js';
import type { ScreenFade } from '../screen_fade/index.js';
import { _, format } from '../../translation/index.js';
import { ProfileSwitcherPopup } from './switcher_popup/index.js';

const SHORTCUT_KEY = 'quick-switch';
const VEIL_IN_MILLISECONDS = 320;
const VEIL_OUT_MILLISECONDS = 600;
const MINIMUM_VEIL_MILLISECONDS = 350;
/** GNOME Shell cross-fades a new wallpaper for about a second; it finishes behind the black veil. */
const WALLPAPER_SETTLE_MILLISECONDS = 1100;
/** The Shell and open apps redraw in their new colors shortly after the settings change. */
const DESKTOP_SETTLE_MILLISECONDS = 500;

type Applied = WorkerReplies['apply'];

/**
 * Switching profiles never shows anything half done: the whole screen first fades to black, and only then is the
 * profile applied, so panels and apps reload unseen; once everything has settled, the screen fades back in, finished.
 * The quick switcher opens on the shortcut; Theme My GNOME's own window asks for a switch over D-Bus.
 */
export class ProfileSwitcher {
    private profiles: ProfileSummary[] | null = null;
    private loading: Promise<ProfileSummary[]> | null = null;
    private wallpaperPreviews: Promise<Readonly<Record<string, string>>> = Promise.resolve({});
    private popup: ProfileSwitcherPopup | null = null;
    private enabled = false;
    private busy = false;
    private bound = false;
    private settingsChanged = 0;
    private monitor: Gio.FileMonitor | null = null;

    constructor(
        private readonly settings: Gio.Settings,
        private readonly preferences: Preferences,
        private readonly worker: WorkerClient,
        private readonly reopenApps: ReopenApps,
        private readonly prompt: ReopenPrompt,
        private readonly fade: ScreenFade,
        private readonly shellStyles: StShellStyles,
        private readonly clock: Clock,
        private readonly fileSystem: FileSystem,
        private readonly logger: Logger,
        private readonly profilesDirectory: string,
        private readonly preparePreferences: (window: OpenWindow) => (() => Promise<boolean>) | null,
    ) {}

    enable(): void {
        this.enabled = true;
        const stylesheet = this.preferences.shellStylesheet();
        if (stylesheet)
            this.shellStyles.load(stylesheet);
        this.settingsChanged = this.settings.connect('changed', (_settings, key: string) => {
            if (key === SHORTCUT_KEY || key === 'quick-switch-enabled')
                this.bindShortcut();
        });
        this.bindShortcut();
        this.fileSystem.makeDirectories(this.profilesDirectory);
        this.monitor = Gio.File.new_for_path(this.profilesDirectory).monitor_directory(Gio.FileMonitorFlags.NONE, null);
        this.monitor.connect('changed', () => {
            this.profiles = null;
        });
        void this.migrate();
    }

    /** Takes over Chameleon's profiles and settings, and Kvantum's color schemes, the first time; then reads the profiles. */
    private async migrate(): Promise<void> {
        if (!this.preferences.migratedFromChameleon() || !this.preferences.migratedKvantumSchemes()) {
            try {
                const { done, kvantum } = await this.worker.run({ command: 'migrate' });
                if (done.length > 0) {
                    this.logger.info(`Taken over from Chameleon: ${done.join(', ')}`);
                    Main.notify('Theme My GNOME', format(_('Taken over from Chameleon: %s.'), done.join(', ')));
                }
                if (kvantum.length > 0) {
                    this.logger.info(`Taken over from Kvantum: ${kvantum.join(', ')}`);
                    Main.notify('Theme My GNOME', format(_('Kvantum is no longer needed. Its colors are now Theme My GNOME schemes: %s.'), kvantum.join(', ')));
                }
            } catch (error) {
                this.logger.error("Could not take over Chameleon's profiles and settings or Kvantum's schemes", error);
            }
            this.profiles = null;
        }
        void this.summaries();
    }

    disable(): void {
        this.enabled = false;
        this.unbindShortcut();
        if (this.settingsChanged)
            this.settings.disconnect(this.settingsChanged);
        this.settingsChanged = 0;
        this.monitor?.cancel();
        this.monitor = null;
        this.popup?.destroy();
        this.popup = null;
        this.prompt.destroy();
        this.fade.destroy();
        this.shellStyles.clear();
    }

    /** Switches to the profile saved at this path, as the quick switcher would. */
    async switchTo(path: string): Promise<Applied | null> {
        const profile = (await this.summaries()).find(candidate => candidate.path === path);
        if (profile === undefined)
            throw new Error(`No profile is saved at ${path}.`);
        return this.apply(profile);
    }

    /**
     * Applies the preferences window's draft through the same flow as a saved profile.
     * The matching saved profile, if any, becomes current only after the apply.
     */
    async applyDraft(text: string): Promise<Applied | null> {
        const { profile } = await this.worker.run({ command: 'summarize', profile: text });
        return this.apply(profile, text);
    }

    async createBackup(): Promise<WorkerReplies['create-backup']> {
        if (this.busy)
            throw new Error('Another look is being applied.');
        this.busy = true;
        try {
            return await this.worker.run({ command: 'create-backup' });
        } finally {
            this.busy = false;
        }
    }

    async restoreBackup(identifier: string): Promise<WorkerReplies['restore-backup']> {
        if (this.busy)
            throw new Error('Another look is being applied.');
        this.busy = true;
        try {
            const layout = this.reopenApps.captureLayout();
            const relaunches = this.reopenApps.candidates(true, layout.windows);
            const { result: login } = await this.worker.run({ command: 'restore-login-screen', identifier });
            const reply = await this.transition(layout, relaunches, WALLPAPER_SETTLE_MILLISECONDS, async () => {
                const restored = await this.worker.run({ command: 'restore-backup', identifier, skipLoginScreen: login !== null });
                this.showStylesheet(restored.shellStylesheet);
                this.preferences.setCurrentProfile('');
                this.preferences.setAppliedLook('');
                return { ...restored, results: login && !login.succeeded ? [...restored.results, login] : restored.results };
            });
            const failures = reply.results.filter(result => !result.succeeded);
            if (failures.length > 0)
                Main.notifyError(_('Backup restored with problems'), failures.map(result => `${result.label}: ${result.message}`).join('\n'));
            return reply;
        } catch (error) {
            Main.notifyError('Theme My GNOME', error instanceof Error ? error.message : String(error));
            throw error;
        } finally {
            this.busy = false;
        }
    }

    private bindShortcut(): void {
        this.unbindShortcut();
        if (!this.preferences.quickSwitch().enabled)
            return;
        const action = Main.wm.addKeybinding(SHORTCUT_KEY, this.settings, Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW, () => this.showSwitcher());
        this.bound = action !== Meta.KeyBindingAction.NONE;
    }

    private unbindShortcut(): void {
        if (this.bound)
            Main.wm.removeKeybinding(SHORTCUT_KEY);
        this.bound = false;
    }

    private summaries(): Promise<ProfileSummary[]> {
        if (this.profiles !== null)
            return Promise.resolve(this.profiles);
        this.loading ??= this.worker.run({ command: 'describe' }).then(reply => {
            this.profiles = reply.profiles;
            const wallpapers = reply.profiles.map(profile => profile.wallpaper).filter(Boolean);
            this.wallpaperPreviews = wallpapers.length === 0 ? Promise.resolve({}) : this.worker.run({ command: 'wallpaper-previews', wallpapers })
                .then(reply => reply.previews).catch(error => {
                    this.logger.error('Could not prepare wallpaper previews', error);
                    return {};
                });
            return reply.profiles;
        }).catch(error => {
            this.logger.error('Could not read the profiles', error);
            return [];
        }).finally(() => {
            this.loading = null;
        });
        return this.loading;
    }

    /** Opens the same chooser from the shortcut and the panel menu. */
    showSwitcher(): void {
        this.open().catch(error => this.logger.error('Could not open the switcher', error));
    }

    private async open(): Promise<void> {
        if (!this.enabled || this.busy || this.popup !== null)
            return;
        const profiles = await this.summaries();
        // Multiple shortcut presses may share the profile load, and the extension can be disabled while it runs.
        if (!this.enabled || this.busy || this.popup !== null)
            return;
        if (profiles.length < 2) {
            Main.notify('Theme My GNOME', _('Save at least two profiles to switch between them.'));
            return;
        }
        const current = Math.max(0, profiles.findIndex(profile => profile.path === this.preferences.currentProfile()));
        const layout = this.reopenApps.captureLayout();
        const popup = new ProfileSwitcherPopup(profiles, current, {
            chosen: index => {
                this.popup = null;
                this.apply(profiles[index]!, null, layout).catch(error => this.logger.error('Switching profiles failed', error));
            },
            cancelled: () => {
                this.popup = null;
            },
        }, this.wallpaperPreviews);
        this.popup = popup;
        try {
            if (!popup.open())
                popup.destroy();
        } catch (error) {
            popup.destroy();
            throw error;
        }
    }

    /**
     * Whether open apps keep a look the new one changes: it is compared with what was applied last, which a saved
     * profile in use may no longer be (a changed look applied from the window is not one). Applying a saved profile
     * again always asks, to fix what did not take.
     */
    private lookChanges(profile: ProfileSummary, current: ProfileSummary | undefined): boolean {
        const applied = this.preferences.appliedLook();
        return !applied || current?.path === profile.path || applied !== profile.look;
    }

    private async apply(profile: ProfileSummary, draft: string | null = null, layout?: WindowLayout): Promise<Applied | null> {
        if (this.busy)
            throw new Error('Another look is being applied.');
        this.busy = true;
        try {
            return await this.switchProfile(profile, draft, layout ?? this.reopenApps.captureLayout());
        } finally {
            this.busy = false;
            this.profiles = null;
        }
    }

    private async switchProfile(profile: ProfileSummary, draft: string | null, layout: WindowLayout): Promise<Applied | null> {
        const current = (this.profiles ?? (await this.summaries())).find(candidate => candidate.path === this.preferences.currentProfile());
        this.logger.info(`${current?.path === profile.path ? 'Reapplying' : 'Switching to'} ${profile.name}`);
        const relaunches = this.lookChanges(profile, current)
            ? await this.prompt.choose(true, layout.windows)
            : this.reopenApps.chatGptCandidates(layout.windows);
        if (relaunches === null) {
            this.logger.info('Switching cancelled');
            return null;
        }
        const text = draft ?? this.fileSystem.readText(profile.path);
        if (text === null) {
            Main.notifyError('Theme My GNOME', format(_('Could not read the profile %s.'), profile.name));
            return null;
        }
        const backup = await this.worker.run({ command: 'prepare-apply', profile: text });
        const login = backup.skipLoginScreen ? null : await this.updateLoginScreenFirst(text);
        const skipping = backup.skipLoginScreen || login ? ['login_screen'] : [];
        const settle = current?.wallpaper !== profile.wallpaper ? WALLPAPER_SETTLE_MILLISECONDS : DESKTOP_SETTLE_MILLISECONDS;
        return this.transition(layout, relaunches, settle, async () => {
            const reply = await this.worker.run({ command: 'apply', profile: text, skipping, backupIdentifier: backup.identifier });
            const results = [...backup.results, ...reply.results, ...(login ? [login] : [])];
            const applied = { ...reply, results };
            this.finish(profile, applied);
            return applied;
        });
    }

    private async transition<Result>(
        layout: WindowLayout, relaunches: readonly AppRelaunch[], settle: number, operation: () => Promise<Result>,
    ): Promise<Result> {
        try {
            await this.fade.down(VEIL_IN_MILLISECONDS);
            let readyAt = this.clock.now() + MINIMUM_VEIL_MILLISECONDS;
            try {
                return await this.reopenApps.around(relaunches, async () => {
                    const reply = await operation();
                    readyAt = Math.max(readyAt, this.clock.now() + settle);
                    return reply;
                }, this.preparePreferences, () => this.clock.now() >= readyAt);
            } finally {
                const wait = readyAt - this.clock.now();
                if (wait > 0)
                    await this.clock.sleep(wait);
                if (relaunches.some(relaunch => relaunch.windows.length > 0))
                    layout.restore();
            }
        } finally {
            await this.fade.up(VEIL_OUT_MILLISECONDS);
        }
    }

    /**
     * The login screen needs the administrator password: it is updated on its own before the screen goes dark, so the
     * system's password dialog is in plain sight.
     */
    private async updateLoginScreenFirst(profile: string): Promise<WorkerReplies['update-login-screen']['result'] | null> {
        if (!(await this.worker.run({ command: 'login-screen-needs-password', profile })).needsPassword)
            return null;
        const { result } = await this.worker.run({ command: 'update-login-screen', profile });
        return result;
    }

    private showStylesheet(path: string | null): void {
        if (path === null)
            return;
        if (path)
            this.shellStyles.load(path);
        else
            this.shellStyles.clear();
        this.preferences.setShellStylesheet(path);
    }

    private finish(profile: ProfileSummary, reply: Applied): void {
        this.preferences.setAppliedLook(profile.look);
        this.preferences.setCurrentProfile(profile.path);
        this.showStylesheet(reply.shellStylesheet);
        this.preferences.setShellBlur(reply.shellBlur === null ? '' : JSON.stringify(reply.shellBlur));
        for (const failure of reply.results.filter(result => !result.succeeded))
            this.logger.warn(`${failure.label} failed: ${failure.message}`);
    }
}
