import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

import type { Composition } from '../../../composition/index.js';
import type { ColorSchemeEntry, CustomScheme } from '../../../models/index.js';
import { draftPage, keepScroll, refill, swatch } from '../../page_kit/index.js';
import type { PageContext } from '../../page_kit/index.js';
import { openSchemeEditor } from './scheme_editor/index.js';
import type { SchemeSource } from './scheme_editor/index.js';
import { _ } from '../../../translation/index.js';

/** One color scheme for the whole desktop: it dresses GTK and Qt apps alike and decides light or dark. */
export function colorSchemesPage(context: PageContext, root: Composition): Adw.PreferencesPage {
    const page = draftPage(context, _('Color Schemes'), 'theme-my-gnome-schemes-symbolic');
    const group = new Adw.PreferencesGroup({ title: _('Color Scheme') });
    const create = new Gtk.Button({ icon_name: 'list-add-symbolic', tooltip_text: _('New color scheme'), css_classes: ['flat'], valign: Gtk.Align.CENTER });
    const schemes = root.catalogs.colorSchemes;
    const current = () => schemes.find(context.draft.appearance.themes.colorScheme);
    create.connect('clicked', () => edit({ kind: 'new', base: current() }));
    group.header_suffix = create;
    page.add(group);
    let rows: Gtk.Widget[] = [];
    const checks = new Map<string, Gtk.CheckButton>();

    const edit = (source: SchemeSource) => openSchemeEditor(context, schemes, root.actions.saveCustomScheme, source, scheme => {
        choose(scheme.identifier);
        rebuild();
    });
    /** Changes the draft's scheme; the rows stay as they are, so the page does not move. */
    const choose = (identifier: string) => {
        context.draft.edit(appearance => {
            appearance.themes.colorScheme = identifier;
        });
    };
    /** Shows the draft's scheme as the chosen one, without changing anything. */
    const showChosen = () => {
        const chosen = checks.get(current().identifier);
        if (chosen !== undefined && !chosen.active)
            chosen.active = true;
    };
    const row = (entry: ColorSchemeEntry, leader: Gtk.CheckButton | null): [Adw.ActionRow, Gtk.CheckButton] => {
        const action = new Adw.ActionRow({ title: `${entry.name} · ${entry.dark ? _('Dark') : _('Light')}` });
        const check = new Gtk.CheckButton({ valign: Gtk.Align.CENTER });
        if (leader !== null)
            check.set_group(leader);
        check.connect('toggled', () => {
            if (check.active && entry.identifier !== current().identifier)
                choose(entry.identifier);
        });
        action.add_prefix(check);
        action.activatable_widget = check;
        const swatches = new Gtk.Box({ spacing: 4, valign: Gtk.Align.CENTER });
        for (const color of [entry.colors.background, entry.colors.surface, entry.colors.header, entry.colors.text])
            swatches.append(swatch(color, 16));
        action.add_suffix(swatches);
        const custom: CustomScheme | null = entry.isCustom ? root.catalogs.customSchemes.find(entry.identifier) : null;
        const editButton = new Gtk.Button({ icon_name: 'document-edit-symbolic', tooltip_text: _('Edit'), css_classes: ['flat'], valign: Gtk.Align.CENTER });
        editButton.connect('clicked', () => edit(custom !== null ? { kind: 'custom', scheme: custom } : { kind: 'copy', entry }));
        action.add_suffix(editButton);
        if (custom !== null) {
            const remove = new Gtk.Button({ icon_name: 'user-trash-symbolic', tooltip_text: _('Delete'), css_classes: ['flat'], valign: Gtk.Align.CENTER });
            remove.connect('clicked', () => {
                context.attempt(() => root.actions.deleteCustomScheme.execute(custom));
                rebuild();
            });
            action.add_suffix(remove);
        }
        return [action, check];
    };
    /** The list again, from the schemes there are now, where the user had scrolled to. */
    const rebuild = () => keepScroll(page, () => {
        let leader: Gtk.CheckButton | null = null;
        const built: Gtk.Widget[] = [];
        checks.clear();
        for (const entry of schemes.available()) {
            const [action, check] = row(entry, leader);
            leader ??= check;
            checks.set(entry.identifier, check);
            built.push(action);
        }
        rows = refill(group, built, rows);
        showChosen();
    });
    context.draft.connect('replaced', showChosen);
    rebuild();
    return page;
}
