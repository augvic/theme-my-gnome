import GLib from 'gi://GLib';

import { CommandFailedError, SafeError } from '../../errors/index.js';
import type { CommandRunner } from '../command_runner/index.js';
import type { FileSystem } from '../file_system/index.js';

export const INSTALLED_PATH = '/usr/local/libexec/theme-my-gnome-login-screen';
export const RULE_PATH = '/etc/polkit-1/rules.d/50-theme-my-gnome-login-screen.rules';
/** The same helper and rule under Chameleon's name: removed whenever the permission is given or taken back. */
const LEGACY_PATHS = ['/usr/local/libexec/chameleon-login-screen', '/etc/polkit-1/rules.d/50-chameleon-login-screen.rules'];
const VERSION_LINE = /^HELPER_VERSION=(\d+)$/m;
const USER_NAME = /^[a-z_][a-z0-9_.-]{0,31}\$?$/;
const PKEXEC_DISMISSED = 126;
const PKEXEC_NOT_AUTHORIZED = 127;

/** Quotes one word for sh, as Python's shlex.quote does. */
function quote(word: string): string {
    return /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", `'"'"'`)}'`;
}

/**
 * Runs theme-my-gnome-login-screen, the small root program that writes the login screen's settings. Without the
 * user's standing permission it runs with the administrator password each time. With it, it is installed in a
 * root-owned folder together with a polkit rule that lets this user, in an active local session, run that one program
 * without a password; it checks everything it is given, so the permission cannot be bent into anything else.
 */
export class LoginScreenHelper {
    private readonly installed: string;
    private readonly rule: string;

    constructor(
        private readonly commandRunner: CommandRunner,
        private readonly fileSystem: FileSystem,
        private readonly systemRoot: string,
        private readonly scriptPath: string,
        private readonly userName: string = GLib.get_user_name(),
    ) {
        this.installed = this.inRoot(INSTALLED_PATH);
        this.rule = this.inRoot(RULE_PATH);
    }

    script(): string {
        return this.fileSystem.readText(this.scriptPath) ?? '';
    }

    version(text: string): string {
        return VERSION_LINE.exec(text)?.[1] ?? '';
    }

    /** Whether the installed helper is this version; an older one is reinstalled when allowed. */
    isInstalled(): boolean {
        const installed = this.fileSystem.readText(this.installed);
        return installed !== null && this.version(installed) === this.version(this.script());
    }

    /**
     * Runs `apply` with the arguments: through the installed helper when allowed to (no password), after installing it
     * when allowed but missing (one password), or with the password otherwise.
     */
    apply(argumentsList: readonly string[], unattended: boolean): void {
        this.change(['apply', ...argumentsList], unattended);
    }

    restore(argumentsList: readonly string[], unattended: boolean): void {
        this.change(['restore', '--manager', 'gdm', ...argumentsList], unattended);
    }

    private change(command: readonly string[], unattended: boolean): void {
        if (unattended && this.isInstalled())
            this.run(['pkexec', this.installed, ...command]);
        else if (unattended)
            this.run(['pkexec', '/bin/sh', '-c', `${this.installScript()}\n${[this.installed, ...command].map(quote).join(' ')}`]);
        else
            this.run(['pkexec', '/bin/sh', '-c', this.script(), 'theme-my-gnome-login-screen', ...command]);
    }

    authorize(): void {
        this.run(['pkexec', '/bin/sh', '-c', this.installScript()]);
    }

    revoke(): void {
        const leftovers = [this.installed, this.rule, ...LEGACY_PATHS.map(path => this.inRoot(path))];
        if (this.isInstalled())
            this.run(['pkexec', this.installed, 'uninstall']);
        else if (leftovers.some(path => this.fileSystem.exists(path)))
            this.run(['pkexec', '/bin/sh', '-c', ['rm', '-f', ...leftovers].map(quote).join(' ')]);
    }

    /**
     * A shell script that installs the helper and the polkit rule, and takes Chameleon's away. Their text travels
     * inside the command itself, so nothing can swap a file between the password prompt and the install.
     */
    installScript(): string {
        if (!USER_NAME.test(this.userName))
            throw new SafeError(`The user name ${this.userName} cannot be used in a polkit rule.`);
        const helper = quote(this.installed);
        const rule = quote(this.rule);
        return [
            'set -e',
            `mkdir -p ${quote(GLib.path_get_dirname(this.installed))} ${quote(GLib.path_get_dirname(this.rule))}`,
            `cat >${helper}.new <<'THEME_MY_GNOME_HELPER_END'`,
            this.script().replace(/\n+$/, ''),
            'THEME_MY_GNOME_HELPER_END',
            `chmod 755 ${helper}.new`,
            `mv -f ${helper}.new ${helper}`,
            `cat >${rule}.new <<'THEME_MY_GNOME_RULE_END'`,
            this.ruleText(),
            'THEME_MY_GNOME_RULE_END',
            `chmod 644 ${rule}.new`,
            `mv -f ${rule}.new ${rule}`,
            `rm -f ${LEGACY_PATHS.map(path => quote(this.inRoot(path))).join(' ')}`,
        ].join('\n');
    }

    ruleText(): string {
        return [
            `// Written by Theme My GNOME: lets ${this.userName} update the login screen without a password, and nothing else.`,
            'polkit.addRule(function (action, subject) {',
            '    if (action.id == "org.freedesktop.policykit.exec" &&',
            `        action.lookup("program") == "${INSTALLED_PATH}" &&`,
            `        subject.user == "${this.userName}" && subject.local && subject.active) {`,
            '        return polkit.Result.YES;',
            '    }',
            '});',
        ].join('\n');
    }

    run(argv: readonly string[]): void {
        if (!this.commandRunner.exists('pkexec'))
            throw new CommandFailedError('Changing the login screen needs pkexec (polkit), which is not installed.');
        const result = this.commandRunner.run(argv);
        if (result.exitCode === PKEXEC_DISMISSED || result.exitCode === PKEXEC_NOT_AUTHORIZED)
            throw new CommandFailedError('The login screen was not changed because the administrator password was not given.');
        if (!result.succeeded)
            throw new CommandFailedError(`Could not update the login screen: ${result.stderr.trim() || 'unknown error'}`);
    }

    private inRoot(path: string): string {
        return GLib.build_filenamev([this.systemRoot, path]);
    }
}
