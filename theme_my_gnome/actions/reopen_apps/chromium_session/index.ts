/** Chromium restores normal windows on request and reloads unpacked themes passed on startup. */
export class ChromiumSession {
    constructor(readonly themeDirectory: string, private readonly hasTheme: () => boolean = () => true) {}

    /** The backup can remove the launcher and theme while Chromium is stopped. */
    forLaunch(command: readonly string[]): readonly string[] {
        if (this.hasTheme())
            return command;
        return command.flatMap(argument => {
            if (!argument.startsWith('--load-extension='))
                return [argument];
            const paths = argument.slice('--load-extension='.length).split(',').filter(path => path !== this.themeDirectory);
            return paths.length > 0 ? [`--load-extension=${paths.join(',')}`] : [];
        });
    }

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
        const launcher = `${this.themeDirectory.slice(0, this.themeDirectory.lastIndexOf('/'))}/chromium-theme-launch.sh`;
        const first = desktopCommand[0] === '/bin/sh' && desktopCommand[1] === launcher ? 2 : 0;
        for (let i = first; i < desktopCommand.length; i++) {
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
