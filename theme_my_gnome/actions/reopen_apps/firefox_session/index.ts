import type { FirefoxProfiles } from '../../../backends/firefox/index.js';
import type { FileSystem } from '../../../environment/index.js';

/** Firefox's own program, wherever it is installed from: the package, Flatpak's /app or Snap. */
const PROGRAMS: ReadonlySet<string> = new Set(['firefox', 'firefox-bin', 'firefox-esr']);
/** What Firefox's own restart sets: the next start restores the session, then Firefox turns it off again. */
const RESUME_ONCE = 'user_pref("browser.sessionstore.resume_session_once", true);';

/**
 * Brings Firefox back as it was. Firefox reads its stylesheets only when it starts, and an ended Firefox counts as
 * crashed: it restores a crashed session by itself only once in a row, and offers a page to restore it after that.
 * Telling it to restore the session once, as its own restart does, brings every window and tab back each time.
 */
export class FirefoxSession {
    constructor(private readonly profiles: Pick<FirefoxProfiles, 'directories'>, private readonly fileSystem: FileSystem) {}

    /** A process's executable (an updated one is shown as deleted) is Firefox's. */
    isFirefox(executable: string): boolean {
        const program = executable.replace(/ \(deleted\)$/, '');
        return PROGRAMS.has(program.slice(program.lastIndexOf('/') + 1));
    }

    /** The profiles a Firefox has open: each holds a lock while it runs. */
    open(): string[] {
        return this.profiles.directories().filter(profile => this.fileSystem.isSymlink(`${profile}/lock`));
    }

    /**
     * Written once Firefox has ended, which writes prefs.js as it quits; the last value in the file counts, and
     * Firefox writes the file again without the line.
     */
    resumeOnce(profiles: readonly string[]): void {
        for (const profile of profiles) {
            const path = `${profile}/prefs.js`;
            const text = this.fileSystem.readText(path) ?? '';
            this.fileSystem.writeText(path, `${text}${text && !text.endsWith('\n') ? '\n' : ''}${RESUME_ONCE}\n`);
        }
    }
}
