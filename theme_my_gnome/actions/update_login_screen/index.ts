import type { LoginScreen } from '../../backends/index.js';
import { SafeError } from '../../errors/index.js';
import type { Logger } from '../../logger/index.js';
import { BackendResult } from '../../models/index.js';
import type { Appearance } from '../../models/index.js';
import type { Synchronization } from '../../synchronization/index.js';

/**
 * The login screen on its own, for the quick switcher: when it needs the administrator password, the switcher asks
 * for it before fading the screen, and applies the rest of the look afterwards.
 */
export class UpdateLoginScreen {
    constructor(private readonly loginScreen: LoginScreen, private readonly synchronization: Synchronization, private readonly logger: Logger) {}

    needsPassword(appearance: Appearance): boolean {
        try {
            return this.loginScreen.hasChanges(appearance, this.synchronization.toolkits(appearance)) && this.loginScreen.needsPassword();
        } catch (error) {
            // Applying will report it; nothing to ask a password for.
            if (error instanceof SafeError)
                return false;
            throw error;
        }
    }

    restoreNeedsPassword(values: Readonly<Record<string, string>>): boolean {
        return this.loginScreen.needsRestore(values) && this.loginScreen.needsPassword();
    }

    restore(values: Readonly<Record<string, string>>): BackendResult {
        return this.change(() => this.loginScreen.restoreSettings(values));
    }

    execute(appearance: Appearance): BackendResult {
        return this.change(() => this.loginScreen.update(appearance, this.synchronization.toolkits(appearance)));
    }

    private change(operation: () => void): BackendResult {
        try {
            operation();
        } catch (error) {
            if (error instanceof SafeError)
                return new BackendResult(this.loginScreen.key, this.loginScreen.label, false, error.message);
            this.logger.error('Updating the login screen failed', error);
            return new BackendResult(this.loginScreen.key, this.loginScreen.label, false, 'Unexpected error. Details were written to the log.');
        }
        return new BackendResult(this.loginScreen.key, this.loginScreen.label, true);
    }
}
