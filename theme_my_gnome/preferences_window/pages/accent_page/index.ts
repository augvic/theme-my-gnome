import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

import { colorPicker } from '../../color_picker/index.js';
import { draftPage } from '../../page_kit/index.js';
import type { PageContext } from '../../page_kit/index.js';
import { _ } from '../../../translation/index.js';

/** The accent color, applied directly to GNOME Shell and to GTK, Qt and generated folder icons. */
export function accentPage(context: PageContext): Adw.PreferencesPage {
    const page = draftPage(context, _('Accent Color'), 'theme-my-gnome-accent-symbolic');
    const group = new Adw.PreferencesGroup({ title: _('Accent Color') });
    const choose = (color: string) => context.draft.edit(appearance => {
        appearance.colors.accent = color;
    });
    const picker = colorPicker.inline(context.draft.appearance.colors.accent, _('Any color'), choose);
    picker.swatch.halign = Gtk.Align.CENTER;
    group.add(picker.swatch);
    picker.content.halign = Gtk.Align.CENTER;
    group.add(picker.content);
    page.add(group);
    context.draft.connect('replaced', () => picker.set(context.draft.appearance.colors.accent));
    return page;
}
