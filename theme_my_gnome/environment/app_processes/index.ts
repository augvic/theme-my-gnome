import GLib from 'gi://GLib';

import type { AppProcess } from '../../models/index.js';
import type { FileSystem } from '../file_system/index.js';

/**
 * How apps are placed in systemd units (the XDG convention GNOME and Flatpak follow), with the app id in them:
 * app[-<launcher>]-<app id>-<random>.scope or app[-<launcher>]-<app id>[@<random>].service, and
 * dbus-:<bus>-<app id>@<n>.service for apps D-Bus started. Escaped characters (\x2d for "-") are undone first.
 */
const APP_SCOPE = /^app-(.+?)(?:-\d+\.scope|@[^@]*\.service|\.service)$/;
const DBUS_SERVICE = /^dbus-:[0-9.]+-(.+?)(?:@[^@]*)?\.service$/;
/** A user service of its own an app runs as, in the apps' slice (gnome-software.service). */
const APP_SERVICE = /^([^@]+?)(?:@[^@]*)?\.service$/;
const APPS_SLICE = '/app.slice/';
const ESCAPE = /\\x([0-9a-fA-F]{2})/g;
/** Units of the desktop itself, never stopped even if an app process were found in one. */
const DESKTOP_UNITS = ['org.gnome.Shell', 'gnome-session', 'dbus', 'pipewire', 'wireplumber', 'xdg-', 'at-spi'];
/** How long ending waits for killed processes to be gone. */
const END_WAIT_MILLISECONDS = 1000;
const END_POLL_MILLISECONDS = 20;

/** Signals and unit changes, which only the real system can do. */
export interface ProcessControl {
    kill(pids: readonly number[]): void;
    terminate(pids: readonly number[]): void;
    /** Stops a user service without waiting for it, as `systemctl --user stop --no-block`. */
    stopUnit(unit: string): void;
    /** Starts a user service without waiting for it, as `systemctl --user start --no-block`. */
    startUnit(unit: string): void;
    /** Forgets a user service's failed restarts, as `systemctl --user reset-failed`. */
    resetFailedUnit(unit: string): void;
}

/** Time, made injectable so waiting can be tested. */
export interface Clock {
    now(): number;
    sleep(milliseconds: number): Promise<void>;
}

/**
 * The user's app processes, read from /proc, whether they show a window or run in the background, and a way to end
 * them at once. Ending is a kill: an app asked to quit can take seconds or ask questions, while a killed one is gone at
 * once and starts again cleanly.
 */
export class AppProcesses {
    constructor(
        private readonly fileSystem: FileSystem,
        private readonly control: ProcessControl,
        private readonly clock: Clock,
        private readonly user: number,
        private readonly own: number,
        private readonly processes = '/proc',
    ) {}

    running(): AppProcess[] {
        const found: AppProcess[] = [];
        for (const pid of this.pids()) {
            if (pid === this.own)
                continue;
            const path = this.cgroup(pid);
            const unit = this.unescape(path.slice(path.lastIndexOf('/') + 1));
            const command = new TextDecoder().decode(this.fileSystem.readBytes(`${this.processes}/${pid}/cmdline`) ?? new Uint8Array()).split('\0').filter(Boolean);
            if (command.length === 0)
                continue;
            const dbus = DBUS_SERVICE.exec(unit);
            const match = dbus ?? APP_SCOPE.exec(unit);
            if (match !== null) {
                found.push({ pid, app: match[1]!, command, dbusActivated: dbus !== null, service: '' });
                continue;
            }
            const service = APP_SERVICE.exec(unit);
            if (service !== null && path.includes(APPS_SLICE) && !DESKTOP_UNITS.some(prefix => unit.startsWith(prefix)))
                found.push({ pid, app: service[1]!, command, dbusActivated: false, service: path.slice(path.lastIndexOf('/') + 1) });
        }
        return found;
    }

    executable(pid: number): string {
        return this.fileSystem.linkTarget(`${this.processes}/${pid}/exe`) ?? '';
    }

    command(pid: number): string[] {
        return new TextDecoder().decode(this.fileSystem.readBytes(`${this.processes}/${pid}/cmdline`) ?? new Uint8Array()).split('\0').filter(Boolean);
    }

    /** The user's processes running any of these programs. */
    runningExecutables(executables: ReadonlySet<string>): number[] {
        return executables.size === 0 ? [] : this.pids().filter(pid => executables.has(this.executable(pid)));
    }

    /** User-owned processes whose executable matches, including apps outside a named systemd app scope. */
    runningExecutablesMatching(matches: (executable: string) => boolean): number[] {
        return this.pids().filter(pid => matches(this.executable(pid)));
    }

    /** Finds executables and scripts within the user's processes, including outside desktop scopes. */
    runningPaths(paths: ReadonlySet<string>, scripts: ReadonlySet<string>, isInterpreter: (executable: string) => boolean):
        { processes: Map<string, number[]>; launchers: Map<string, number[]> } {
        const processes = new Map<string, number[]>();
        const launchers = new Map<string, number[]>();
        if (paths.size === 0 && scripts.size === 0)
            return { processes, launchers };
        for (const pid of this.pids()) {
            if (pid === this.own)
                continue;
            const executable = this.executable(pid);
            if (paths.has(executable) && this.isRunning(pid))
                processes.set(executable, [...(processes.get(executable) ?? []), pid]);
            if (executable && isInterpreter(executable)) {
                const script = this.command(pid)[1];
                if (!script || script.startsWith('-'))
                    continue;
                const cwd = script.startsWith('/') ? '/' : this.fileSystem.linkTarget(`${this.processes}/${pid}/cwd`);
                if (cwd === null)
                    continue;
                const path = GLib.canonicalize_filename(script, cwd);
                if ((!paths.has(path) && !scripts.has(path)) || !this.isRunning(pid))
                    continue;
                if (paths.has(path) && path !== executable)
                    processes.set(path, [...(processes.get(path) ?? []), pid]);
                if (scripts.has(path))
                    launchers.set(path, [...(launchers.get(path) ?? []), pid]);
            }
        }
        return { processes, launchers };
    }

    /** Every process started under this one, its children's children included, by the name the kernel gives it. */
    descendants(pid: number): { pid: number; name: string; parent: number }[] {
        const all = this.pids().map(candidate => {
            const status = this.fileSystem.readText(`${this.processes}/${candidate}/stat`) ?? '';
            const close = status.lastIndexOf(')');
            const name = status.slice(status.indexOf('(') + 1, close);
            const parent = Number(status.slice(close + 1).trim().split(/\s+/)[1] ?? 0);
            return { pid: candidate, name, parent };
        });
        const found: { pid: number; name: string; parent: number }[] = [];
        const parents = new Set([pid]);
        for (let grew = true; grew;) {
            grew = false;
            for (const process of all) {
                if (parents.has(process.parent) && !parents.has(process.pid)) {
                    parents.add(process.pid);
                    found.push(process);
                    grew = true;
                }
            }
        }
        return found;
    }

    libraries(pid: number): string {
        return this.fileSystem.readText(`${this.processes}/${pid}/maps`) ?? '';
    }

    /**
     * Kills the processes and waits (a second at most) until they are gone. A process run by a systemd service (GNOME
     * Software is one) has its service stopped first: systemd restarts a service whose process was killed, at once and
     * in the old look, and after a few restarts refuses to start it at all for minutes. Stopping the service tells
     * systemd the end is wanted; the service starts again, by D-Bus, when the app reopens.
     */
    async end(pids: readonly number[]): Promise<void> {
        if (pids.length === 0)
            return;
        const services = [...new Set(pids.map(pid => this.service(pid)).filter(Boolean))].sort();
        for (const unit of services)
            this.control.stopUnit(unit);
        this.control.kill(pids);
        const deadline = this.clock.now() + END_WAIT_MILLISECONDS;
        while (pids.some(pid => this.isRunning(pid)) && this.clock.now() < deadline)
            await this.clock.sleep(END_POLL_MILLISECONDS);
        for (const unit of services)
            // Restarts counted earlier would keep the service from starting again for minutes.
            this.control.resetFailedUnit(unit);
    }

    /** Let apps save before restarting; never force an unresponsive app to quit. */
    async endGracefully(pids: readonly number[]): Promise<void> {
        if (pids.length === 0)
            return;
        this.control.terminate(pids);
        const deadline = this.clock.now() + 10_000;
        while (pids.some(pid => this.isRunning(pid)) && this.clock.now() < deadline)
            await this.clock.sleep(END_POLL_MILLISECONDS);
    }

    /** Starts a user service again, without waiting for it. */
    startService(unit: string): void {
        this.control.startUnit(unit);
    }

    /** The systemd service running the process, or '' for a scope (an app started from a menu) or none. */
    service(pid: number): string {
        const unit = this.unit(pid);
        const unescaped = this.unescape(unit);
        return unit.endsWith('.service') && !DESKTOP_UNITS.some(prefix => unescaped.startsWith(prefix)) ? unit : '';
    }

    /** A process that ended but was never reaped counts as gone. */
    isRunning(pid: number): boolean {
        const status = this.fileSystem.readText(`${this.processes}/${pid}/stat`);
        if (status === null)
            return false;
        const state = status.slice(status.lastIndexOf(')') + 1).trim().split(/\s+/)[0] ?? '';
        return state !== 'Z' && state !== 'X';
    }

    private pids(): number[] {
        return [...this.fileSystem.list(this.processes)].filter(name => /^\d+$/.test(name)).map(Number)
            .filter(pid => this.fileSystem.owner(`${this.processes}/${pid}`) === this.user).sort((a, b) => a - b);
    }

    private unit(pid: number): string {
        const path = this.cgroup(pid);
        return path.slice(path.lastIndexOf('/') + 1);
    }

    private cgroup(pid: number): string {
        const lines = (this.fileSystem.readText(`${this.processes}/${pid}/cgroup`) ?? '').trim().split('\n');
        return lines[lines.length - 1] ?? '';
    }

    private unescape(unit: string): string {
        return unit.replace(ESCAPE, (_match, code: string) => String.fromCharCode(Number.parseInt(code, 16)));
    }
}
