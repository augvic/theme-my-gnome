/** Chromium restores normal windows on request and reloads unpacked themes passed on startup. */
export class ChromiumSession {
    constructor(readonly themeDirectory: string) {}

    isChromium(executable: string): boolean {
        const path = executable.replace(/ \(deleted\)$/, '');
        if (path.startsWith('/app/') || path.startsWith('/snap/'))
            return false;
        const name = path.split('/').at(-1);
        return name === 'chromium' || name === 'chromium-browser';
    }

    command(desktopCommand: readonly string[], runningCommand: readonly string[]): string[] {
        const command: string[] = [];
        const extensionPaths: string[] = [];
        for (let i = 0; i < desktopCommand.length; i++) {
            const argument = desktopCommand[i]!;
            if (argument.startsWith('--load-extension='))
                extensionPaths.push(...argument.slice('--load-extension='.length).split(',').filter(Boolean));
            else if (argument === '--load-extension' && desktopCommand[i + 1])
                extensionPaths.push(...desktopCommand[++i]!.split(',').filter(Boolean));
            else
                command.push(argument);
        }
        for (let i = 0; i < runningCommand.length; i++) {
            const argument = runningCommand[i] ?? '';
            if (argument.startsWith('--user-data-dir='))
                command.push(argument);
            else if (argument === '--user-data-dir' && runningCommand[i + 1])
                command.push(argument, runningCommand[++i]!);
            else if (argument.startsWith('--load-extension='))
                extensionPaths.push(...argument.slice('--load-extension='.length).split(',').filter(Boolean));
            else if (argument === '--load-extension' && runningCommand[i + 1])
                extensionPaths.push(...runningCommand[++i]!.split(',').filter(Boolean));
        }
        extensionPaths.push(this.themeDirectory);
        command.push('--restore-last-session', `--load-extension=${[...new Set(extensionPaths)].join(',')}`);
        return command;
    }
}
