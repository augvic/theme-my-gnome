import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

import type { SaveCustomScheme } from '../../../../actions/index.js';
import type { ColorSchemes } from '../../../../catalog/index.js';
import type { ColorSchemeEntry, CustomScheme, SchemeValues } from '../../../../models/index.js';
import { actionBar, colorButton } from '../../../page_kit/index.js';
import type { PageContext } from '../../../page_kit/index.js';
import { _, N_ } from '../../../../translation/index.js';

const COLOR_ROWS = [
    ['background', N_('Window background')],
    ['surface', N_('Content')],
    ['header', N_('Header bars')],
    ['text', N_('Text')],
] as const;

/** What the editor starts from: a scheme of the user's, one of the others to change, or a new one built on a scheme. */
export type SchemeSource =
    | { readonly kind: 'new'; readonly base: ColorSchemeEntry }
    | { readonly kind: 'custom'; readonly scheme: CustomScheme }
    | { readonly kind: 'copy'; readonly entry: ColorSchemeEntry };

/**
 * Designs a color scheme once for GTK and Qt: four colors, and how translucent windows are and how strongly the
 * desktop behind them is blurred. A new scheme starts from any other; any scheme can be changed, and goes back to
 * what it was made as. Save is at the bottom right, as Apply is in the main window.
 */
export function openSchemeEditor(context: PageContext, schemes: ColorSchemes, saveCustomScheme: SaveCustomScheme, source: SchemeSource, saved: (scheme: CustomScheme) => void): void {
    const editing = source.kind === 'custom' ? source.scheme : null;
    const startValues = (entry: ColorSchemeEntry): SchemeValues => entry.colors.values;
    // What reset goes back to; a new scheme has nothing to go back to until it is saved.
    const original: SchemeValues | null = source.kind === 'custom' ? source.scheme.original ?? source.scheme.values : source.kind === 'copy' ? startValues(source.entry) : null;
    const values = {
        name: source.kind === 'custom' ? source.scheme.name : source.kind === 'copy' ? source.entry.name : '',
        ...(source.kind === 'custom' ? source.scheme.values : source.kind === 'copy' ? startValues(source.entry) : startValues(source.base)),
    };
    const page = new Adw.PreferencesPage();
    const naming = new Adw.PreferencesGroup();
    const name = new Adw.EntryRow({ title: _('Name'), text: values.name });
    name.connect('changed', () => {
        values.name = name.text;
    });
    naming.add(name);
    page.add(naming);

    const controls = new Map<string, (hex: string) => void>();
    const spins = new Map<string, Adw.SpinRow>();
    /** Shows a set of values in every control, as the user starting over from them would. */
    const show = (shown: SchemeValues) => {
        for (const [key, set] of controls) {
            const color = shown[key as 'background'];
            values[key as 'background'] = color;
            set(color);
        }
        for (const [key, row] of spins)
            row.value = shown[key as 'opacity'];
    };

    if (source.kind === 'new') {
        const based = new Adw.PreferencesGroup();
        const entries = schemes.available();
        const model = Gtk.StringList.new(entries.map(entry => entry.name));
        const base = new Adw.ComboRow({ title: _('Based on'), model });
        base.selected = Math.max(0, entries.findIndex(entry => entry.identifier === source.base.identifier));
        base.connect('notify::selected', () => {
            const entry = entries[base.selected];
            if (entry !== undefined)
                show(startValues(entry));
        });
        based.add(base);
        page.add(based);
    }

    const colors = new Adw.PreferencesGroup({ title: _('Colors') });
    for (const [key, title] of COLOR_ROWS) {
        const row = new Adw.ActionRow({ title: _(title) });
        const picker = colorButton(values[key], _(title), color => {
            values[key] = color;
        });
        controls.set(key, picker.set);
        row.add_suffix(picker.button);
        row.set_activatable_widget(picker.button);
        colors.add(row);
    }
    page.add(colors);
    const glass = new Adw.PreferencesGroup({ title: _('Translucency') });
    for (const [key, title, minimum] of [['opacity', _('Opacity'), 30], ['blur', _('Blur'), 0]] as const) {
        const row = new Adw.SpinRow({ title, adjustment: new Gtk.Adjustment({ lower: minimum, upper: 100, step_increment: 5, page_increment: 10, value: values[key] }) });
        row.connect('notify::value', () => {
            values[key] = Math.round(row.value);
        });
        spins.set(key, row);
        glass.add(row);
    }
    page.add(glass);

    if (original !== null) {
        const reset = new Adw.PreferencesGroup();
        const button = new Adw.ButtonRow({ title: _('Reset to the Original Colors'), start_icon_name: 'edit-undo-symbolic' });
        button.connect('activated', () => show(original));
        reset.add(button);
        page.add(reset);
    }

    const dialog = new Adw.Dialog({ title: source.kind === 'new' ? _('New Color Scheme') : _('Edit Color Scheme'), content_width: 460, content_height: 680 });
    const header = new Adw.HeaderBar();
    const save = new Gtk.Button({ label: _('Save'), css_classes: ['suggested-action'] });
    save.connect('clicked', () => {
        const scheme = context.attempt(() => saveCustomScheme.execute({ ...values, ...(source.kind === 'copy' && original !== null ? { original } : {}) }, editing));
        if (scheme === undefined)
            return;
        dialog.close();
        saved(scheme);
    });
    const view = new Adw.ToolbarView({ content: page });
    view.add_top_bar(header);
    view.add_bottom_bar(actionBar(save));
    dialog.child = view;
    dialog.present(context.window);
}
