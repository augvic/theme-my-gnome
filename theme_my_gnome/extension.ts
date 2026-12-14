import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { ChromiumSession, FirefoxSession, ReopenApps } from './actions/index.js';
import { FirefoxProfiles } from './backends/firefox/index.js';
import { DesktopEntries } from './catalog/index.js';
import { Configuration } from './configuration/index.js';
import { AppProcesses, FileSystem, IniEditor, MainLoopClock, PortalWarmup, SessionBus, SystemProcessControl, WorkerClient } from './environment/index.js';
import { Logger } from './logger/index.js';
import type { OpenWindow } from './models/index.js';
import { EXTENSION_PREFERENCES_APP } from './models/open_window/index.js';
import { Preferences } from './preferences/index.js';
import { ShellBlurStyle } from './palette/index.js';
import { AppGridOrder, NativeDock, OverviewBackdrop, ShellBlur, ShellLauncher, ShellWindows, StartupOverview, StShellStyles, TopBar } from './shell_environment/index.js';
import { LANGUAGE_KEY, useLanguage } from './translation/index.js';
import { DBusService, PanelIndicator, ProfileSwitcher, ReopenPrompt, ScreenFade } from './ui/index.js';

/** Everything `enable()` builds, kept so `disable()` can take it apart in reverse. */
interface Runtime {
    readonly logger: Logger;
    readonly clock: MainLoopClock;
    readonly windows: ShellWindows;
    readonly switcher: ProfileSwitcher;
    readonly service: DBusService;
    readonly blur: ShellBlur;
    readonly dock: NativeDock;
    readonly appGridOrder: AppGridOrder;
    readonly topBar: TopBar;
    readonly startupOverview: StartupOverview;
    readonly backdrop: OverviewBackdrop;
    readonly indicator: PanelIndicator;
    readonly shellBaseStyles: StShellStyles;
    readonly settings: Gio.Settings;
    readonly languageId: number;
}

/**
 * Composition root of the shell runtime: the one place where every component is constructed and wired, in dependency
 * order. The heavy work runs in the worker, a separate process, so the Shell never stalls.
 */
export default class ThemeMyGnomeExtension extends Extension {
    private runtime: Runtime | null = null;
    private restorePreferences: (() => void) | null = null;

    override enable(): void {
        const logger = new Logger('theme-my-gnome');
        const settings = this.getSettings();
        // Texts in the language picked in the settings, or the system's.
        useLanguage(`${this.path}/locale`, settings.get_string(LANGUAGE_KEY));
        // Before GNOME's start-up animation, which opens the overview unless told otherwise.
        const startupOverview = new StartupOverview(settings);
        startupOverview.enable();
        const configuration = new Configuration(Object.fromEntries(GLib.listenv().map(key => [key, GLib.getenv(key) ?? ''])));
        const files = new FileSystem();
        const shellBaseStyles = new StShellStyles();
        shellBaseStyles.load(`${this.path}/stylesheet.css`);
        const preferences = new Preferences(settings);
        const clock = new MainLoopClock();
        const windows = new ShellWindows();
        const credentials = new Gio.Credentials();
        const processes = new AppProcesses(files, new SystemProcessControl(), clock, credentials.get_unix_user(), credentials.get_unix_pid());
        const ini = new IniEditor(files);
        const reopenApps = new ReopenApps(windows, new DesktopEntries(configuration, ini, files), processes, new ShellLauncher(), clock, files,
            [`${configuration.configHome}/autostart`, `${configuration.systemRoot.replace(/\/$/, '')}/etc/xdg/autostart`],
            new FirefoxSession(new FirefoxProfiles(configuration, ini, files), files),
            new ChromiumSession(`${configuration.applicationData}/chromium-theme`,
                () => files.isFile(`${configuration.applicationData}/chromium-theme/manifest.json`)),
            () => preferences.appRestartRules());
        const worker = new WorkerClient(`${this.path}/worker.js`, logger);
        const switcher = new ProfileSwitcher(
            settings, preferences, worker, reopenApps, new ReopenPrompt(reopenApps, preferences),
            new ScreenFade(), new StShellStyles(), clock, files, logger, configuration.profilesDirectory, window => this.preparePreferencesReopen(window));
        const service = new DBusService(switcher, logger);
        const indicator = new PanelIndicator(switcher, this.path, () => this.openPreferences());
        const backdrop = new OverviewBackdrop();
        const blur = new ShellBlur(settings, preferences, new ShellBlurStyle(), backdrop, logger);
        const dock = new NativeDock(settings);
        const appGridOrder = new AppGridOrder(settings, Main.overview, Main.queueDeferredWork);
        const topBar = new TopBar(settings);
        windows.enable();
        switcher.enable();
        service.enable();
        backdrop.enable();
        appGridOrder.enable();
        topBar.enable();
        blur.enable();
        indicator.enable();
        new PortalWarmup(configuration, new IniEditor(files), new SessionBus()).warm();
        // Qt may have been updated since the last login: its library is built again for it, in the worker.
        worker.run({ command: 'build-qt-theme' })
            .then(({ built }) => built && logger.info('rebuilt the Qt library for the installed Qt'))
            .catch(error => logger.error('The Qt library could not be built', error));
        // A new language shows at once in the top bar's menu; the switcher and prompts are built each time they show.
        const languageId = settings.connect(`changed::${LANGUAGE_KEY}`, () => {
            useLanguage(`${this.path}/locale`, settings.get_string(LANGUAGE_KEY));
            indicator.disable();
            indicator.enable();
        });
        this.trackPreferences(windows);
        this.runtime = { logger, clock, windows, switcher, service, blur, dock, appGridOrder, topBar, backdrop, indicator, shellBaseStyles, settings, languageId, startupOverview };
        logger.info('enabled');
    }

    /** Passes each Shell request to the window tracker so that custom dialog titles can be recognized. */
    private trackPreferences(windows: ShellWindows): void {
        const manager = Main.extensionManager;
        const original = manager.openExtensionPrefs;
        manager.openExtensionPrefs = (uuid, parentWindow, options) => {
            const requested = original.call(manager, uuid, parentWindow, options);
            if (requested)
                windows.expectPreferences(uuid);
            return requested;
        };
        this.restorePreferences = () => {
            manager.openExtensionPrefs = original;
        };
    }

    private preparePreferencesReopen(window: OpenWindow): (() => Promise<boolean>) | null {
        const manager = Main.extensionManager;
        const named = manager.getUuids().filter(uuid => {
            const extension = manager.lookup(uuid);
            return extension?.hasPrefs && extension.metadata['name'] === window.title;
        });
        const uuid = window.extensionUuid ?? (named.length === 1 ? named[0] : undefined);
        if (!uuid || !manager.lookup(uuid)?.hasPrefs)
            return null;
        return () => this.openPreferencesFor(uuid);
    }

    private async openPreferencesFor(uuid: string): Promise<boolean> {
        const cancelRequest = this.runtime?.windows.expectPreferences(uuid);
        try {
            // Wait for the service's reply so a rejected request cannot hold the fade waiting for a window.
            await Gio.DBus.session.call(EXTENSION_PREFERENCES_APP, '/org/gnome/Shell/Extensions', EXTENSION_PREFERENCES_APP,
                'OpenExtensionPrefs', new GLib.Variant('(ssa{sv})', [uuid, '', {}]), null, Gio.DBusCallFlags.NONE, 2000, null);
            return true;
        } catch (error) {
            cancelRequest?.();
            this.runtime?.logger.error(`Could not reopen the preferences of ${uuid}`, error);
            return false;
        }
    }

    override disable(): void {
        const runtime = this.runtime;
        if (runtime === null)
            return;
        this.restorePreferences?.();
        this.restorePreferences = null;
        runtime.settings.disconnect(runtime.languageId);
        runtime.startupOverview.disable();
        runtime.indicator.disable();
        runtime.dock.disable();
        runtime.appGridOrder.disable();
        runtime.shellBaseStyles.clear();
        runtime.blur.disable();
        runtime.topBar.disable();
        runtime.backdrop.disable();
        runtime.service.disable();
        runtime.switcher.disable();
        runtime.windows.disable();
        runtime.clock.cancelAll();
        runtime.logger.info('disabled');
        this.runtime = null;
    }
}
