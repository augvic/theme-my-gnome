import type { DesktopEntries } from '../../catalog/index.js';
import type { AppProcesses, Clock, FileSystem } from '../../environment/index.js';
import type { AppProcess, AppRelaunch, DesktopEntry, OpenWindow } from '../../models/index.js';
import { EXTENSION_PREFERENCES_APP, isExtensionPreferencesApp } from '../../models/open_window/index.js';
import { restartCommand } from '../../preferences/index.js';
import type { AppRestartRule } from '../../preferences/index.js';
import type { FirefoxSession } from './firefox_session/index.js';
import type { ChromiumSession } from './chromium_session/index.js';

/**
 * Apps that only show a new look when they start again: libadwaita and GTK 4 apps read the scheme once, and Qt apps
 * keep parts of the old palette and icons. GTK 3 apps restyle live through the generated theme, and Electron apps
 * draw their own colors, so they are left open. Firefox reads its stylesheets once too (see FirefoxSession).
 */
const RESTART_LIBRARIES = ['libadwaita-1', 'libgtk-4.so', 'libQt6Widgets', 'libQt5Widgets'];
const CHATGPT_DESKTOP = 'chatgpt.desktop';
/** Terminals end what runs in them: one comes back only when it runs nothing but its shells, waiting for a command. */
const TERMINAL_CATEGORY = 'TerminalEmulator';
const SHELLS = new Set(['bash', 'zsh', 'fish', 'sh', 'dash', 'ksh', 'mksh', 'tcsh', 'csh', 'nu', 'elvish', 'ion', 'oksh', 'yash']);
/** What a terminal runs its shells through (Ptyxis's agent): nothing of the user's, as long as it runs only shells. */
const TERMINAL_HELPERS = new Set(['ptyxis-agent', 'kgx', 'gnome-terminal-', 'kioworker']);
/** Words in a command line that start an app with no window, to wait in the background (GNOME Software, EasyEffects). */
const BACKGROUND_OPTIONS = new Set(['--gapplication-service', '--service-mode', '--hide-window', '--background', '--hidden', '--minimized', '--tray', '--daemon']);
/** Programs that run other programs: a process of one says nothing of which app it is. */
const INTERPRETER = /^(python[0-9.]*|perl[0-9.]*|ruby[0-9.]*|node|nodejs|java|gjs(-console)?|sh|bash|dash|zsh|env|bwrap|flatpak.*|electron[0-9]*|qemu.*|wine.*|mono)$/;
/** Background processes can be retried after the windows have returned. */
const BACKGROUND_EXIT_MILLISECONDS = 60_000;
const LATE_POLL_MILLISECONDS = 200;
/**
 * Reopening waits for the apps' windows to be back before the change counts as done, so the screen is shown again only
 * once they are: for this long at most, so an app that never opens a window cannot hold the dark screen.
 */
const WINDOWS_WAIT_MILLISECONDS = 8000;
const WINDOWS_POLL_MILLISECONDS = 50;
/** Allow compositor and client geometry updates to settle once every window has arrived. */
const WINDOWS_SETTLE_MILLISECONDS = 100;

/** The windows before a switch, with a way to restore their stacking order and focus once they are back. */
export interface WindowLayout {
    readonly windows: readonly OpenWindow[];
    restore(): void;
}

/** The windows GNOME Shell manages. */
export interface OpenWindows {
    windows(): OpenWindow[];
    captureLayout(): WindowLayout;
    /** Closes the apps' windows, as their close buttons would. */
    close(apps: readonly string[]): void;
    /** Puts each window that opens next for one of these apps where the matching one was. */
    place(plan: readonly OpenWindow[]): { placed(): boolean; cancel(): void };
}

type WindowPlacement = ReturnType<OpenWindows['place']>;

/** Starts apps the way the desktop does, so each gets its own systemd scope. */
export interface AppLauncher {
    open(entry: { desktopFile: string; command: readonly string[] }): void;
    startInBackground(command: readonly string[]): void;
}

/**
 * Ends the apps that only show a new color scheme or icon theme once they start again, and starts them again: apps
 * with windows open where their windows were, and apps running in the background (GNOME Software, apps in the tray)
 * the way they were started, so none keeps the old look until the next login.
 *
 * Most apps are killed rather than asked to close, so the user is told up front that unsaved work is lost. Chromium
 * and OBS are asked to terminate and given time to save their state; they are never killed if they do not exit.
 * Terminals end what runs in them: one is ended only while it runs nothing but its shells, waiting for a command
 * (bash saves its history as it ends), and never when a command, a remote session or a program runs in one.
 */
export class ReopenApps {
    constructor(
        private readonly openWindows: OpenWindows,
        private readonly desktopEntries: DesktopEntries,
        private readonly appProcesses: AppProcesses,
        private readonly launcher: AppLauncher,
        private readonly clock: Clock,
        private readonly fileSystem: FileSystem,
        private readonly autostart: readonly string[],
        private readonly firefox: FirefoxSession | null = null,
        private readonly chromium: ChromiumSession | null = null,
        private readonly restartRules: () => readonly AppRestartRule[] = () => [],
    ) {}

    captureLayout(): WindowLayout {
        return this.openWindows.captureLayout();
    }

    /** Apps with windows first, then apps running in the background; the preferences app only if asked for. */
    candidates(includePreferences = false, windows: readonly OpenWindow[] = this.openWindows.windows(), customOnly = false): AppRelaunch[] {
        const running = this.appProcesses.running();
        const chatgpt = this.chatGptCandidate(windows);
        const custom = this.customCandidates(windows, running, chatgpt);
        const claimedPids = new Set(custom.flatMap(relaunch => relaunch.pids));
        const explicit = chatgpt && !custom.some(relaunch => relaunch.app === CHATGPT_DESKTOP)
            ? [...custom, chatgpt] : custom;
        if (customOnly)
            return explicit;
        const grouped = new Map<string, OpenWindow[]>();
        for (const window of windows)
            grouped.set(window.app, [...(grouped.get(window.app) ?? []), window]);
        const relaunches: AppRelaunch[] = [];
        const chromiumHandled = new Set<number>();
        const customApps = new Set(custom.map(relaunch => relaunch.app));
        const shown = new Set(customApps);
        const kept = new Set(includePreferences ? [] : [...running, ...windows].filter(entry => isExtensionPreferencesApp(entry.app)).map(entry => entry.pid));
        for (const [app, appWindows] of grouped) {
            if (isExtensionPreferencesApp(app)) {
                shown.add(`${EXTENSION_PREFERENCES_APP}.desktop`);
                if (includePreferences) {
                    const pids = [...new Set(appWindows.map(window => window.pid).filter(pid => pid > 0))];
                    const name = appWindows.at(-1)?.title || this.desktopEntries.find(app)?.name || app;
                    relaunches.push({ app, name, desktopFile: '', command: [], windows: appWindows, pids, background: false });
                }
                continue;
            }
            const entry = this.desktopEntries.find(app);
            const alreadyHandled = entry !== null && customApps.has(entry.identifier);
            if (entry !== null)
                shown.add(entry.identifier);
            if (appWindows.some(window => kept.has(window.pid) || claimedPids.has(window.pid)))
                continue;
            if (entry === null || entry.identifier === CHATGPT_DESKTOP || alreadyHandled || !this.canRestart(entry))
                continue;
            const pids = [...new Set(appWindows.map(window => window.pid).filter(pid => pid > 0))].sort((a, b) => a - b);
            if (!appWindows.some(window => this.needsRestart(window.pid)))
                continue;
            if (this.isTerminal(entry) && (pids.length === 0 || !pids.every(pid => this.isIdleTerminal(pid))))
                continue;
            if (pids.some(pid => this.isChromium(pid)) && this.chromium !== null) {
                const chromiumPids = pids.filter(pid => this.isChromium(pid));
                for (const pid of chromiumPids) {
                    if (chromiumHandled.has(pid))
                        continue;
                    chromiumHandled.add(pid);
                    const browserWindows = windows.filter(window => window.pid === pid);
                    const browserEntry = this.desktopEntries.find('chromium.desktop') ?? this.desktopEntries.find('chromium-browser.desktop') ?? entry;
                    relaunches.push({ app, name: browserEntry.name, desktopFile: '', command: this.chromium.command(browserEntry.command, this.appProcesses.command(pid)), windows: browserWindows, pids: [pid], background: false });
                }
                continue;
            }
            relaunches.push({ app, name: entry.name, desktopFile: entry.path, command: entry.command, windows: appWindows, pids, background: false });
        }
        return [...relaunches, ...explicit, ...this.background(shown, new Set([...claimedPids, ...windows.map(window => window.pid)]), includePreferences, running)];
    }

    /** ChatGPT must reload its theme on every apply, including when it has no Shell-visible window. */
    private chatGptCandidate(windows: readonly OpenWindow[]): AppRelaunch | null {
        const entry = this.desktopEntries.find(CHATGPT_DESKTOP);
        const pids = this.chatGptPids();
        if (entry === null || !this.canRestart(entry))
            return null;
        const appWindows = windows.filter(window => this.isChatGptWindow(window));
        if (pids.length === 0 && appWindows.length === 0)
            return null;
        return {
            app: CHATGPT_DESKTOP, name: entry.name, desktopFile: entry.path, command: appWindows.length > 0 ? entry.command : [],
            windows: appWindows, pids: [...new Set([...pids, ...appWindows.map(window => window.pid).filter(pid => pid > 0)])].sort((a, b) => a - b),
            // With no window to restore, stop the resident process and leave it stopped. Its next normal launch reads
            // the new theme, and this avoids flashing a window open just to close it again.
            background: appWindows.length === 0,
        };
    }

    private customCandidates(windows: readonly OpenWindow[], running: readonly AppProcess[], chatgpt: AppRelaunch | null): AppRelaunch[] {
        const rules = this.restartRules().filter(rule => !isExtensionPreferencesApp(rule.app))
            .map(rule => ({ rule, command: restartCommand(rule.command) }))
            .filter(({ command }) => command.length > 0);
        const matches = this.appProcesses.runningPaths(
            new Set(rules.map(({ rule }) => rule.process).filter(path => path.startsWith('/'))),
            new Set(rules.map(({ command }) => command[0]!).filter(path => path.startsWith('/'))),
            executable => this.isInterpreter(executable));
        const results: AppRelaunch[] = [];
        const claimedPids = new Set<number>();
        const claimedWindows = new Set<OpenWindow>();
        const claimedApps = new Set<string>();
        for (const { rule, command } of rules) {
            const entry = rule.app ? this.desktopEntries.find(rule.app) : null;
            if (entry?.terminal)
                continue;
            const app = entry?.identifier ?? rule.app;
            const stem = app.replace(/\.desktop$/, '');
            const pids = new Set(matches.processes.get(rule.process));
            for (const pid of matches.launchers.get(command[0]!) ?? []) {
                const args = this.appProcesses.command(pid).slice(2);
                if (args.length === command.length - 1 && args.every((arg, index) => arg === command[index + 1]))
                    pids.add(pid);
            }
            const byApp = (name: string) => Boolean(app) && (name.replace(/\.desktop$/, '').toLowerCase() === stem.toLowerCase()
                || (entry !== null && this.desktopEntries.find(name)?.identifier === entry.identifier));
            const appWindows = windows.filter(window => !isExtensionPreferencesApp(window.app) && (pids.has(window.pid) || byApp(window.app)));
            if (stem && appWindows.length === 0) {
                for (const process of running) {
                    const scope = process.app.slice(process.app.indexOf('-') + 1);
                    if (process.app === stem || scope === stem)
                        pids.add(process.pid);
                }
            }
            for (const window of appWindows) {
                if (window.pid > 0)
                    pids.add(window.pid);
            }
            const builtIn = chatgpt && (app === CHATGPT_DESKTOP || chatgpt.windows.some(window => appWindows.includes(window))
                || chatgpt.pids.some(pid => pids.has(pid))) ? chatgpt : null;
            const identity = builtIn?.app ?? (app || rule.process);
            const restore = builtIn ? [...new Set([...builtIn.windows, ...appWindows])] : appWindows;
            for (const pid of builtIn?.pids ?? [])
                pids.add(pid);
            if ((pids.size === 0 && restore.length === 0) || claimedApps.has(identity)
                || restore.some(window => claimedWindows.has(window)) || [...pids].some(pid => claimedPids.has(pid)))
                continue;
            if (entry && this.isTerminal(entry) && (pids.size === 0 || ![...pids].every(pid => this.isIdleTerminal(pid))))
                continue;
            const background = restore.length === 0;
            if (background && !rule.background && !builtIn)
                continue;
            results.push({
                app: identity, name: builtIn?.name ?? entry?.name ?? (app || rule.process.split('/').at(-1) || command[0]!),
                desktopFile: '', command: !background || rule.background ? command : [], windows: restore,
                pids: [...pids].sort((a, b) => a - b), background, custom: true,
            });
            claimedApps.add(identity);
            for (const pid of pids)
                claimedPids.add(pid);
            for (const window of restore)
                claimedWindows.add(window);
        }
        return results;
    }

    private chatGptPids(): number[] {
        return this.appProcesses.runningExecutablesMatching(executable => /\/chatgpt\/ChatGPT$/.test(executable));
    }

    /**
     * Apps whose processes show no window. Only an app that was started in the background (at login, or as a service)
     * is started that way again; others are opened anew the next time the user opens them. An app is known by its
     * unit, or else by its program: a unit made for a bare command (app-gnome-'/usr/bin/easyeffects'-1.scope, as a
     * command started without its desktop entry gets) names no app.
     */
    background(shown: ReadonlySet<string>, windowPids: ReadonlySet<number>, includePreferences = false, running = this.appProcesses.running()): AppRelaunch[] {
        const grouped = new Map<string, AppProcess[]>();
        for (const process of running)
            grouped.set(process.app, [...(grouped.get(process.app) ?? []), process]);
        const relaunches: AppRelaunch[] = [];
        for (const [app, processes] of grouped) {
            if ((isExtensionPreferencesApp(app) && !includePreferences) || processes.some(process => windowPids.has(process.pid)))
                continue;
            if (processes.some(process => this.isChatGpt(process.pid)))
                continue;
            const restarting = processes.filter(process => !this.isChromium(process.pid) && (this.isChatGpt(process.pid) || this.needsRestart(process.pid)));
            if (restarting.length === 0)
                continue;
            const main = restarting[0]!;
            // D-Bus names the app it started; a program it started under another name is a desktop service (goa-daemon).
            const entry = this.isChatGpt(main.pid) ? this.desktopEntries.find(CHATGPT_DESKTOP)
                : this.backgroundEntry(app) ?? (main.dbusActivated ? null : this.programEntry(main));
            // A terminal without a window may still run commands in the background: it is left alone.
            if (entry === null || shown.has(entry.identifier) || !this.canRestart(entry) || this.isTerminal(entry))
                continue;
            // A service of its own is started again by systemd, as at login.
            const command = !main.dbusActivated && !main.service ? this.backgroundCommand(entry, main) : [];
            relaunches.push({
                app, name: entry.name, desktopFile: entry.path, command, windows: [], pids: restarting.map(process => process.pid), background: true,
                ...(main.service ? { service: main.service } : {}),
            });
        }
        return relaunches;
    }

    /**
     * A unit names the app after the launcher that started it, when there is one (app-gnome-org.gnome.Software,
     * app-flatpak-org.keepassxc.KeePassXC): a first word with no dot is tried as a launcher first.
     */
    backgroundEntry(app: string): DesktopEntry | null {
        const dash = app.indexOf('-');
        const launcher = dash < 0 ? app : app.slice(0, dash);
        const rest = dash < 0 ? '' : app.slice(dash + 1);
        const names = rest && !launcher.includes('.') ? [rest, app] : [app];
        for (const name of names) {
            const entry = this.desktopEntries.find(name);
            if (entry !== null)
                return entry;
        }
        return null;
    }

    /** Apps run inside a terminal (Terminal=true) end with it; a terminal itself only when idle (isIdleTerminal). */
    canRestart(entry: DesktopEntry): boolean {
        return !entry.terminal;
    }

    isTerminal(entry: DesktopEntry): boolean {
        return entry.categories.includes(TERMINAL_CATEGORY);
    }

    /** The terminal runs only shells waiting for a command, and what it runs them through: ending it ends nothing. */
    isIdleTerminal(pid: number): boolean {
        const descendants = this.appProcesses.descendants(pid);
        return descendants.every(process => {
            if (SHELLS.has(process.name))
                return !descendants.some(child => child.parent === process.pid);
            return TERMINAL_HELPERS.has(process.name);
        });
    }

    /** The entry of the program a process runs, unless the program runs other programs (isInterpreter). */
    programEntry(process: AppProcess): DesktopEntry | null {
        const program = process.command[0] ?? '';
        return program && !this.isInterpreter(program) ? this.desktopEntries.findByProgram(program) : null;
    }

    /**
     * How an app with no window starts again in the background: as it starts at login, when it does, since the
     * command it runs now may be the one its menu entry opens a window with (EasyEffects started from the menu and
     * closed to the background); or as it was started, with an option that keeps its window away. Empty when it was
     * started neither way.
     */
    backgroundCommand(entry: DesktopEntry, process: AppProcess): string[] {
        const atLogin = this.autostartEntry(entry);
        if (atLogin !== null)
            return [...atLogin.command];
        return process.command.some(word => BACKGROUND_OPTIONS.has(word)) ? [...process.command] : [];
    }

    /**
     * The app's own entry in the autostart folders, the user's first: one the user turned off (Hidden, or GNOME's
     * X-GNOME-Autostart-enabled) also turns off the system's.
     */
    autostartEntry(entry: DesktopEntry): DesktopEntry | null {
        for (const folder of this.autostart) {
            const path = `${folder}/${entry.identifier}`;
            if (!this.fileSystem.isFile(path))
                continue;
            const section = this.desktopEntries.section(path);
            const off = (section['Hidden'] ?? '').trim().toLowerCase() === 'true' || (section['X-GNOME-Autostart-enabled'] ?? '').trim().toLowerCase() === 'false';
            return off ? null : this.desktopEntries.read(path);
        }
        return null;
    }

    /** Runs the operation with those apps ended, and starts them again after it. */
    async around<Result>(
        relaunches: readonly AppRelaunch[],
        operation: () => Promise<Result>,
        preparePreferences?: (window: OpenWindow) => (() => Promise<boolean>) | null,
        desktopReady?: () => boolean,
    ): Promise<Result> {
        const preferences = relaunches.find(relaunch => isExtensionPreferencesApp(relaunch.app) && relaunch.windows.length > 0);
        const saved = preferences?.windows.at(-1);
        const open = saved ? preparePreferences?.(saved) ?? undefined : undefined;
        const restarting = preferences && !open ? relaunches.filter(relaunch => relaunch !== preferences) : relaunches;
        if (restarting.length === 0)
            return operation();
        const ended = new Set(restarting.flatMap(relaunch => relaunch.pids));
        const executablePids = restarting.flatMap(relaunch => relaunch.custom ? relaunch.pids.filter(pid => this.isChatGpt(pid)) : relaunch.pids);
        const executables = new Set(executablePids
            .filter(pid => !this.isChromium(pid) && !this.isObs(pid)).map(pid => this.appProcesses.executable(pid))
            .filter(executable => executable && !this.isInterpreter(executable)));
        const firefoxProfiles = this.firefox !== null && [...ended].some(pid => this.isFirefox(pid)) ? this.firefox.open() : [];
        await this.close(restarting);
        this.firefox?.resumeOnce(firefoxProfiles);
        try {
            return await operation();
        } finally {
            // Something may have started one of these apps again meanwhile (the Shell's search asks Software and Files
            // over D-Bus): it holds the old look, and opening the app would only show its window.
            const restarted = this.appProcesses.runningExecutables(executables).filter(pid => !ended.has(pid));
            await this.appProcesses.end(restarted);
            await this.reopen(restarting, open, desktopReady);
        }
    }

    async close(relaunches: readonly AppRelaunch[]): Promise<void> {
        const unknown = new Set(relaunches.filter(relaunch => relaunch.pids.length === 0)
            .flatMap(relaunch => relaunch.windows.map(window => window.app)));
        if (unknown.size > 0)
            // A window whose process the desktop does not know can only be closed, as its close button would.
            this.openWindows.close([...unknown]);
        const pids = relaunches.flatMap(relaunch => relaunch.pids);
        await Promise.all([this.appProcesses.end(pids.filter(pid => !this.isChromium(pid) && !this.isObs(pid))),
            this.appProcesses.endGracefully(pids.filter(pid => this.isChromium(pid) || this.isObs(pid)))]);
    }

    /** Programs that run many unrelated things (scripts, sandboxes): a new process of one is not the same app. */
    isInterpreter(executable: string): boolean {
        return INTERPRETER.test(executable.slice(executable.lastIndexOf('/') + 1));
    }

    /** Keeps app and extension windows in the same watch until every replacement is in place. */
    async reopen(relaunches: readonly AppRelaunch[], openPreferences?: () => Promise<boolean>, desktopReady = () => true): Promise<void> {
        const pending = new Set(relaunches.filter(relaunch => !relaunch.background && (openPreferences || !isExtensionPreferencesApp(relaunch.app))));
        const background = relaunches.filter(relaunch => relaunch.background && !isExtensionPreferencesApp(relaunch.app));
        if (background.length > 0)
            void this.startBackgroundWhenEnded(background);
        const placements: WindowPlacement[] = [];
        const deadline = this.clock.now() + WINDOWS_WAIT_MILLISECONDS;
        let readyAt: number | null = null;
        try {
            while (this.clock.now() < deadline) {
                for (const relaunch of pending) {
                    if (this.isRunning(relaunch))
                        continue;
                    pending.delete(relaunch);
                    const placement = this.startWindowApp(relaunch, openPreferences);
                    if (placement)
                        placements.push(placement);
                }
                const placed = placements.map(placement => placement.placed());
                if (pending.size === 0 && placed.every(Boolean)) {
                    readyAt ??= this.clock.now();
                    if (placed.length === 0 || (desktopReady() && this.clock.now() - readyAt >= WINDOWS_SETTLE_MILLISECONDS))
                        return;
                } else {
                    readyAt = null;
                }
                await this.clock.sleep(WINDOWS_POLL_MILLISECONDS);
            }
        } finally {
            for (const placement of placements)
                placement.cancel();
        }
    }

    private startWindowApp(relaunch: AppRelaunch, openPreferences?: () => Promise<boolean>): WindowPlacement | undefined {
        if (!isExtensionPreferencesApp(relaunch.app)) {
            const placement = relaunch.windows.length > 0 ? this.openWindows.place(relaunch.windows) : undefined;
            const command = !relaunch.custom && this.chromium && relaunch.command.includes('--restore-last-session')
                ? this.chromium.forLaunch(relaunch.command) : relaunch.command;
            this.launcher.open({ ...relaunch, command });
            return placement;
        }
        if (!openPreferences || relaunch.windows.length === 0)
            return undefined;
        const placement = this.openWindows.place(relaunch.windows.slice(-1));
        let rejected = false;
        void openPreferences().catch(() => false).then(opened => {
            if (!opened) {
                rejected = true;
                placement.cancel();
            }
        });
        return { placed: () => rejected || placement.placed(), cancel: () => placement.cancel() };
    }

    private async startBackgroundWhenEnded(relaunches: readonly AppRelaunch[]): Promise<void> {
        const deadline = this.clock.now() + BACKGROUND_EXIT_MILLISECONDS;
        const waiting = new Set(relaunches);
        while (waiting.size > 0 && this.clock.now() < deadline) {
            for (const relaunch of waiting) {
                if (this.isRunning(relaunch))
                    continue;
                waiting.delete(relaunch);
                if (relaunch.service)
                    this.appProcesses.startService(relaunch.service);
                else if (relaunch.command.length > 0)
                    this.launcher.startInBackground(relaunch.command);
            }
            if (waiting.size > 0)
                await this.clock.sleep(LATE_POLL_MILLISECONDS);
        }
    }

    isRunning(relaunch: AppRelaunch): boolean {
        return relaunch.pids.some(pid => this.appProcesses.isRunning(pid));
    }

    needsRestart(pid: number): boolean {
        const maps = pid > 0 ? this.appProcesses.libraries(pid) : '';
        return RESTART_LIBRARIES.some(library => maps.includes(library)) || this.isFirefox(pid) || this.isChromium(pid);
    }

    isFirefox(pid: number): boolean {
        return pid > 0 && this.firefox !== null && this.firefox.isFirefox(this.appProcesses.executable(pid));
    }

    isChromium(pid: number): boolean {
        return pid > 0 && this.chromium !== null && this.chromium.isChromium(this.appProcesses.executable(pid));
    }

    /** OBS must save its state and clear its crash marker before it is started again. */
    isObs(pid: number): boolean {
        return pid > 0 && /(?:^|\/)obs(?: \(deleted\))?$/.test(this.appProcesses.executable(pid));
    }

    /** The packaged Electron executable, including instances started outside a named desktop scope. */
    private isChatGpt(pid: number): boolean {
        return pid > 0 && /\/chatgpt\/ChatGPT$/.test(this.appProcesses.executable(pid));
    }

    private isChatGptWindow(window: OpenWindow): boolean {
        return this.desktopEntries.find(window.app)?.identifier === CHATGPT_DESKTOP || this.isChatGpt(window.pid);
    }
}

export { FirefoxSession } from './firefox_session/index.js';
export { ChromiumSession } from './chromium_session/index.js';
