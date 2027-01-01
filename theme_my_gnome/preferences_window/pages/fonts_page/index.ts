import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import Pango from 'gi://Pango';

import { ANTIALIASING, HINTING } from '../../../models/index.js';
import type { Antialiasing, Appearance, FontSpec, Hinting } from '../../../models/index.js';
import { choiceRow, draftPage } from '../../page_kit/index.js';
import type { PageContext } from '../../page_kit/index.js';
import { _, N_ } from '../../../translation/index.js';

type SystemFont = 'interface' | 'document' | 'monospace' | 'windowTitle';
const SYSTEM_FONTS: readonly (readonly [SystemFont, string, boolean])[] = [
    ['interface', N_('Interface'), false], ['document', N_('Documents'), false], ['monospace', N_('Monospace'), true], ['windowTitle', N_('Window titles'), false],
];
const TERMINALS = [['kitty', 'kitty'], ['foot', 'foot'], ['ghostty', 'Ghostty']] as const;
const ANTIALIASING_LABELS: Record<Antialiasing, string> = { none: N_('None'), grayscale: N_('Standard (grayscale)'), rgba: N_('Subpixel (for LCD screens)') };
const HINTING_LABELS: Record<Hinting, string> = { none: N_('None'), slight: N_('Slight'), medium: N_('Medium'), full: N_('Full') };

function fontButton(font: FontSpec, monospace: boolean, picked: (font: FontSpec) => void): Gtk.FontDialogButton {
    const dialog = new Gtk.FontDialog();
    if (monospace) {
        const filter = new Gtk.CustomFilter();
        filter.set_filter_func(item => (item as Pango.FontFamily).is_monospace ?? false);
        dialog.filter = filter;
    }
    const button = new Gtk.FontDialogButton({ dialog, level: Gtk.FontLevel.FONT, use_font: true, valign: Gtk.Align.CENTER });
    button.font_desc = Pango.FontDescription.from_string(`${font.family} ${font.size}`);
    button.connect('notify::font-desc', () => {
        const description = button.font_desc;
        if (description !== null)
            picked({ family: description.get_family() ?? font.family, size: Math.round(description.get_size() / Pango.SCALE * 10) / 10 || font.size });
    });
    return button;
}

/** The desktop's fonts, how they are drawn, and the fonts of terminals that keep their own. */
export function fontsPage(context: PageContext): Adw.PreferencesPage {
    const page = draftPage(context, _('Fonts'), 'theme-my-gnome-fonts-symbolic');
    const groups: Adw.PreferencesGroup[] = [];
    const edit = (change: (appearance: Appearance) => void) => context.draft.edit(change);
    const build = () => {
        for (const group of groups.splice(0))
            page.remove(group);
        const fonts = context.draft.appearance.fonts;
        const system = new Adw.PreferencesGroup({ title: _('Fonts') });
        for (const [field, title, monospace] of SYSTEM_FONTS) {
            const row = new Adw.ActionRow({ title: _(title) });
            row.add_suffix(fontButton(fonts[field], monospace, font => edit(appearance => {
                appearance.fonts[field] = font;
            })));
            system.add(row);
        }
        const scaling = new Adw.SpinRow({ title: _('Text scaling'), digits: 2, adjustment: new Gtk.Adjustment({ lower: 0.5, upper: 3, step_increment: 0.05, page_increment: 0.25, value: fonts.scaling }) });
        scaling.connect('notify::value', () => edit(appearance => {
            appearance.fonts.scaling = Math.round(scaling.value * 100) / 100;
        }));
        system.add(scaling);
        const rendering = new Adw.PreferencesGroup({ title: _('Rendering') });
        rendering.add(choiceRow(_('Smoothing'), ANTIALIASING.map(value => [value, _(ANTIALIASING_LABELS[value])] as const), fonts.antialiasing, value => edit(appearance => {
            appearance.fonts.antialiasing = value as Antialiasing;
        })));
        rendering.add(choiceRow(_('Hinting'), HINTING.map(value => [value, _(HINTING_LABELS[value])] as const), fonts.hinting, value => edit(appearance => {
            appearance.fonts.hinting = value as Hinting;
        })));
        const terminals = new Adw.PreferencesGroup({ title: _('Terminals') });
        for (const [application, title] of TERMINALS) {
            const current = fonts.appFonts.find(entry => entry.application === application);
            const row = new Adw.ExpanderRow({ title, show_enable_switch: true, enable_expansion: current !== undefined });
            const font = new Adw.ActionRow({ title: _('Font') });
            let chosen = current?.font ?? { ...fonts.monospace };
            const store = () => edit(appearance => {
                appearance.fonts.appFonts = appearance.fonts.appFonts.filter(entry => entry.application !== application);
                if (row.enable_expansion)
                    appearance.fonts.appFonts.push({ application, font: { ...chosen } });
            });
            font.add_suffix(fontButton(chosen, true, picked => {
                chosen = picked;
                store();
            }));
            row.add_row(font);
            row.connect('notify::enable-expansion', store);
            terminals.add(row);
        }
        for (const group of [system, rendering, terminals]) {
            page.add(group);
            groups.push(group);
        }
    };
    build();
    context.draft.connect('replaced', build);
    return page;
}
