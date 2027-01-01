import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

import type { Composition } from '../../../composition/index.js';
import type { ProfileEntry } from '../../../models/index.js';
import { draftPage, refill } from '../../page_kit/index.js';
import type { PageContext } from '../../page_kit/index.js';
import { _, format } from '../../../translation/index.js';

/** Saved looks to switch between. */
export function profilesPage(context: PageContext, root: Composition): Adw.PreferencesPage {
    const page = draftPage(context, _('Profiles'), 'theme-my-gnome-profiles-symbolic');
    const { actions, preferences } = root;

    const current = new Adw.PreferencesGroup({ title: _('This Look') });
    const name = new Adw.EntryRow({ title: _('Name'), text: context.draft.appearance.name, show_apply_button: true });
    name.connect('apply', () => context.draft.edit(appearance => {
        appearance.name = name.text.trim() || 'Untitled';
    }));
    const save = new Gtk.Button({ label: _('Save'), valign: Gtk.Align.CENTER, css_classes: ['suggested-action'] });
    save.connect('clicked', () => {
        context.draft.edit(appearance => {
            appearance.name = name.text.trim();
        });
        if (context.attempt(() => actions.saveProfile.execute(context.draft.appearance)) !== undefined) {
            context.toast(format(_('Saved “%s”'), context.draft.appearance.name));
            refresh();
        }
    });
    name.add_suffix(save);
    current.add(name);
    const read = new Adw.ButtonRow({ title: _('Read the Current System'), start_icon_name: 'view-refresh-symbolic' });
    read.connect('activated', () => {
        const captured = context.attempt(() => actions.captureAppearance.execute());
        if (captured !== undefined) {
            context.draft.replace(captured, true);
            context.toast(_('Loaded what the system uses now'));
        }
    });
    current.add(read);
    page.add(current);

    const saved = new Adw.PreferencesGroup({ title: _('Saved Profiles') });
    const importButton = new Gtk.Button({ icon_name: 'document-open-symbolic', tooltip_text: _('Import a profile'), css_classes: ['flat'], valign: Gtk.Align.CENTER });
    importButton.connect('clicked', () => new Gtk.FileDialog({ title: _('Import a Profile') }).open(context.window, null, (dialog, result) => {
        try {
            const path = dialog!.open_finish(result)?.get_path();
            if (path && context.attempt(() => actions.importProfile.execute(path)) !== undefined)
                refresh();
        } catch {
            // Cancelled.
        }
    }));
    saved.header_suffix = importButton;
    page.add(saved);
    let rows: Gtk.Widget[] = [];
    const row = (profile: ProfileEntry): Adw.ActionRow => {
        const action = new Adw.ActionRow({ title: profile.path === preferences.currentProfile() ? `${profile.name} · ${_('In use')}` : profile.name });
        const buttons: [string, string, () => void][] = [
            ['document-edit-symbolic', _('Load to edit or apply'), () => {
                const appearance = context.attempt(() => actions.loadProfile.execute(profile));
                if (appearance !== undefined)
                    context.draft.replace(appearance);
            }],
            ['document-save-as-symbolic', _('Export'), () => new Gtk.FileDialog({ title: _('Export the Profile'), initial_name: `${profile.name}.json` }).save(context.window, null, (dialog, result) => {
                try {
                    const path = dialog!.save_finish(result)?.get_path();
                    const appearance = context.attempt(() => actions.loadProfile.execute(profile));
                    if (path && appearance !== undefined && context.attempt(() => actions.exportProfile.execute(appearance, path)) !== undefined)
                        context.toast(format(_('Exported “%s”'), profile.name));
                } catch {
                    // Cancelled.
                }
            })],
            ['user-trash-symbolic', _('Delete'), () => {
                context.attempt(() => actions.deleteProfile.execute(profile));
                refresh();
            }],
        ];
        for (const [icon, tooltip, clicked] of buttons) {
            const button = new Gtk.Button({ icon_name: icon, tooltip_text: tooltip, css_classes: ['flat'], valign: Gtk.Align.CENTER });
            button.connect('clicked', clicked);
            action.add_suffix(button);
        }
        return action;
    };
    const refresh = () => {
        const profiles = actions.listProfiles.execute();
        rows = refill(saved, profiles.length > 0 ? profiles.map(row) : [new Adw.ActionRow({ title: _('No profiles saved yet'), sensitive: false })], rows);
    };
    refresh();

    context.draft.connect('replaced', () => {
        name.text = context.draft.appearance.name;
        refresh();
    });
    const profileChanged = preferences.connectCurrentProfile(refresh);
    context.onRebuild(() => preferences.disconnect(profileChanged));
    return page;
}
