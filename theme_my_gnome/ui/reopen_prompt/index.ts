import Clutter from 'gi://Clutter';
import St from 'gi://St';

import { CheckBox } from 'resource:///org/gnome/shell/ui/checkBox.js';
import * as Dialog from 'resource:///org/gnome/shell/ui/dialog.js';
import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';

import type { ReopenApps } from '../../actions/index.js';
import type { AppRelaunch, OpenWindow } from '../../models/index.js';
import type { Preferences } from '../../preferences/index.js';
import { _ } from '../../translation/index.js';

/**
 * Asks before a new look ends and reopens the apps that only show it once they start again, unless the user already
 * chose to always or never do it. Apps running in the background, with nothing open, are restarted without asking
 * (unless the user chose never to). Cancelling the question (its Cancel button or Escape) cancels the change.
 */
export class ReopenPrompt {
    private dialog: ModalDialog.ModalDialog | null = null;

    constructor(private readonly reopenApps: ReopenApps, private readonly preferences: Preferences) {}

    /** The apps to end and reopen, or null when the user cancelled the change. */
    async choose(includePreferences = false, windows?: readonly OpenWindow[], customOnly = false): Promise<AppRelaunch[] | null> {
        const choice = this.preferences.reopenApps();
        const relaunches = this.reopenApps.candidates(includePreferences, windows, customOnly);
        const required = relaunches.filter(relaunch => relaunch.app === 'chatgpt.desktop');
        const optional = relaunches.filter(relaunch => relaunch.app !== 'chatgpt.desktop');
        if (choice === 'never')
            return required;
        const shown = optional.filter(relaunch => !relaunch.background);
        if (shown.length === 0 || choice === 'always')
            return relaunches;
        const answer = await this.ask(shown);
        if (answer.choice === 'cancel')
            return null;
        if (answer.remember)
            this.preferences.setReopenApps(answer.choice === 'reopen' ? 'always' : 'never');
        return answer.choice === 'reopen' ? relaunches : [...required, ...optional.filter(relaunch => relaunch.background)];
    }

    destroy(): void {
        this.dialog?.close();
        this.dialog = null;
    }

    private ask(relaunches: readonly AppRelaunch[]): Promise<{ choice: 'reopen' | 'not-now' | 'cancel'; remember: boolean }> {
        return new Promise(resolve => {
            const dialog = new ModalDialog.ModalDialog({ styleClass: 'theme-my-gnome-reopen' });
            const names = [...new Set(relaunches.map(relaunch => relaunch.name))].sort((a, b) => a.localeCompare(b));
            dialog.contentLayout.add_child(new Dialog.MessageDialogContent({
                title: _('Reopen apps'),
                description: _('These open apps show the new look only once they start again. Theme My GNOME can close them and open them again where they were:'),
            }));
            dialog.contentLayout.add_child(new St.Label({ text: names.map(name => `•  ${name}`).join('\n'), style_class: 'theme-my-gnome-reopen-apps' }));
            dialog.contentLayout.add_child(new St.Label({
                text: _('They are closed at once, so save any unsaved work in them first. Apps that do not restore what they showed open on their start page.'),
                style_class: 'theme-my-gnome-reopen-note',
            }));
            if (relaunches.some(relaunch => relaunch.command.includes('--restore-last-session')))
                dialog.contentLayout.add_child(new St.Label({
                    text: _('Chromium cannot restore private windows or their tabs.'),
                    style_class: 'theme-my-gnome-reopen-note',
                }));
            const remember = new CheckBox(_("Don't ask again"));
            dialog.contentLayout.add_child(remember);
            let answered = false;
            const finish = (choice: 'reopen' | 'not-now' | 'cancel') => {
                if (answered)
                    return;
                answered = true;
                const remembered = choice !== 'cancel' && remember.checked;
                dialog.close();
                resolve({ choice, remember: remembered });
            };
            dialog.setButtons([
                { label: _('Cancel'), action: () => finish('cancel'), key: Clutter.KEY_Escape },
                { label: _('Not now'), action: () => finish('not-now') },
                { label: _('Reopen apps'), action: () => finish('reopen'), default: true },
            ]);
            // @ts-expect-error ModalDialog's own 'closed' signal is missing from its type declarations.
            dialog.connect('closed', () => {
                this.dialog = null;
                finish('cancel');
            });
            this.dialog = dialog;
            if (!dialog.open())
                finish('cancel');
        });
    }
}
