import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import type { WorkerReplies } from '../../environment/index.js';
import { _ } from '../../translation/index.js';

export type ApplyReply = WorkerReplies['apply'] | { cancelled: true };

/**
 * Asks GNOME Shell, where Theme My GNOME runs, to apply a look: the screen goes dark, apps reopen where they were, and
 * the report comes back once the screen is shown again.
 */
export class ShellClient {
    apply(profile: string): Promise<ApplyReply> {
        return this.request<ApplyReply>('ApplyAppearance', profile);
    }

    createBackup(): Promise<WorkerReplies['create-backup']> {
        return this.request<WorkerReplies['create-backup']>('CreateBackup');
    }

    restoreBackup(identifier: string): Promise<WorkerReplies['restore-backup']> {
        return this.request<WorkerReplies['restore-backup']>('RestoreBackup', identifier);
    }

    private request<Reply>(method: string, argument?: string): Promise<Reply> {
        return new Promise((resolve, reject) => {
            Gio.DBus.session.call('org.gnome.Shell', '/io/github/augvic/ThemeMyGnome', 'io.github.augvic.ThemeMyGnome', method,
                argument === undefined ? null : new GLib.Variant('(s)', [argument]), new GLib.VariantType('(s)'), Gio.DBusCallFlags.NONE, 10 * 60 * 1000, null, (connection, result) => {
                    try {
                        const [report] = connection!.call_finish(result).deepUnpack() as [string];
                        resolve(JSON.parse(report) as Reply);
                    } catch (error) {
                        reject(error instanceof Error && error.message.includes('UnknownMethod')
                            ? new Error(_('Theme My GNOME is not running in GNOME Shell. Log out and back in after installing it.'))
                            : error);
                    }
                });
        });
    }
}
