import Adw from 'gi://Adw';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import type { Composition } from '../../../composition/index.js';
import type { BackupEntry } from '../../../models/index.js';
import { draftPage, refill } from '../../page_kit/index.js';
import type { PageContext } from '../../page_kit/index.js';
import { ShellClient } from '../../shell_client/index.js';
import { _ } from '../../../translation/index.js';

/** Lets the user restore a snapshot taken before applying a look. */
export function backupsPage(context: PageContext, root: Composition): { page: Adw.PreferencesPage; refresh: () => void } {
    const page = draftPage(context, _('Backups'), 'theme-my-gnome-backups-symbolic');
    const { actions } = root;
    const shell = new ShellClient();
    let restoring = false;
    const group = new Adw.PreferencesGroup({
        title: _('Backups'),
        description: _('A backup is taken before each apply. The 10 newest backups are kept.'),
    });
    page.add(group);
    let rows: Gtk.Widget[] = [];
    const when = (createdAt: string) => GLib.DateTime.new_from_iso8601(createdAt, GLib.TimeZone.new_local())?.format('%x %X') ?? createdAt;
    const row = (backup: BackupEntry): Adw.ActionRow => {
        const action = new Adw.ActionRow({ title: backup.label, subtitle: when(backup.createdAt) });
        const restore = new Gtk.Button({ label: _('Restore'), valign: Gtk.Align.CENTER });
        restore.connect('clicked', () => {
            const dialog = new Adw.AlertDialog({ heading: _('Restore this backup?'), body: _('The desktop will fade out while the saved settings are restored. Apps that need to restart will reopen. Save any unsaved work before continuing.') });
            dialog.add_response('cancel', _('Cancel'));
            dialog.add_response('restore', _('Restore'));
            dialog.set_response_appearance('restore', Adw.ResponseAppearance.SUGGESTED);
            dialog.connect('response', (_dialog, response) => {
                if (response !== 'restore' || restoring)
                    return;
                restoring = true;
                group.sensitive = false;
                shell.restoreBackup(backup.identifier).then(reply => {
                    const captured = context.attempt(() => actions.captureAppearance.execute());
                    if (captured !== undefined)
                        context.draft.replace(captured, true);
                    if (reply.results.length === 0) {
                        context.toast(_('Backup restored'));
                        return;
                    }
                    const problems = new Adw.AlertDialog({
                        heading: _('Backup restored with problems'),
                        body: reply.results.map(result => `${result.label}: ${result.message}`).join('\n\n'),
                    });
                    problems.add_response('close', _('Close'));
                    problems.present(context.window);
                }).catch(error => {
                    context.toast(error instanceof Error ? error.message : String(error));
                }).finally(() => {
                    restoring = false;
                    group.sensitive = true;
                });
            });
            dialog.present(context.window);
        });
        action.add_suffix(restore);
        return action;
    };
    const refresh = () => {
        const backups = actions.backupHistory.list();
        rows = refill(group, backups.length > 0 ? backups.map(row) : [new Adw.ActionRow({ title: _('No backups yet'), sensitive: false })], rows);
    };
    refresh();
    return { page, refresh };
}
