import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

import type { Composition } from '../../../composition/index.js';
import { MAX_WINDOW_RADIUS } from '../../../models/index.js';
import { MAX_BORDER_COLORS } from '../../../palette/index.js';
import { colorButton, draftPage } from '../../page_kit/index.js';
import type { PageContext } from '../../page_kit/index.js';
import { _ } from '../../../translation/index.js';

type Field = 'focused' | 'unfocused';

/** The borders Tile My GNOME draws around windows: one color, or a gradient of several. */
export function windowBordersPage(context: PageContext, root: Composition): Adw.PreferencesPage {
    const page = draftPage(context, _('Window Borders'), 'theme-my-gnome-borders-symbolic');
    const corners = new Adw.PreferencesGroup({ title: _('Window Corners') });
    const radius = new Adw.SpinRow({
        title: _('Window rounding'),
        digits: 0,
        adjustment: new Gtk.Adjustment({ lower: 0, upper: MAX_WINDOW_RADIUS, step_increment: 1, page_increment: 5, value: context.draft.appearance.windowBorders.radius }),
    });
    corners.add(radius);
    page.add(corners);
    let replacing = false;
    radius.connect('notify::value', () => {
        if (!replacing)
            context.draft.edit(appearance => {
                appearance.windowBorders.radius = Math.round(radius.value);
            });
    });
    const refreshRadius = () => {
        replacing = true;
        radius.value = context.draft.appearance.windowBorders.radius;
        replacing = false;
    };
    context.draft.connect('replaced', refreshRadius);

    if (!root.tileSettings.isAvailable())
        return page;
    const sections = ([['focused', _('Focused window')], ['unfocused', _('Other windows')]] as const)
        .map(([field, title]) => section(context, field, title));
    for (const group of sections)
        page.add(group.group);
    context.draft.connect('replaced', () => sections.forEach(group => group.refresh()));
    return page;
}

function section(context: PageContext, field: Field, title: string) {
    const group = new Adw.PreferencesGroup({ title });
    const accent = new Gtk.Button({ label: _('Use the accent color'), css_classes: ['flat'], valign: Gtk.Align.CENTER });
    group.header_suffix = accent;
    const row = new Adw.ActionRow({ title: _('Colors') });
    const box = new Gtk.Box({ spacing: 6, valign: Gtk.Align.CENTER });
    row.add_suffix(box);
    group.add(row);
    const set = (colors: string[]) => {
        context.draft.edit(appearance => {
            appearance.windowBorders[field] = colors;
        });
        refresh();
    };
    accent.connect('clicked', () => set([context.draft.appearance.colors.accent]));
    const refresh = () => {
        for (let child = box.get_first_child(); child !== null; child = box.get_first_child())
            box.remove(child);
        const colors = [...context.draft.appearance.windowBorders[field]];
        colors.forEach((color, index) => box.append(colorButton(color, _('Border color'), picked => {
            colors[index] = picked;
            context.draft.edit(appearance => {
                appearance.windowBorders[field] = [...colors];
            });
        }).button));
        if (colors.length > 0) {
            const remove = new Gtk.Button({ icon_name: 'list-remove-symbolic', tooltip_text: _('Remove the last color'), css_classes: ['flat'] });
            remove.connect('clicked', () => set(colors.slice(0, -1)));
            box.append(remove);
        }
        if (colors.length < MAX_BORDER_COLORS) {
            const add = new Gtk.Button({ icon_name: 'list-add-symbolic', tooltip_text: _('Add a color'), css_classes: ['flat'] });
            add.connect('clicked', () => set([...colors, colors[colors.length - 1] ?? context.draft.appearance.colors.accent]));
            box.append(add);
        }
    };
    refresh();
    return { group, refresh };
}
