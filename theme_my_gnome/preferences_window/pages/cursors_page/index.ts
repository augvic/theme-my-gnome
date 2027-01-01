import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import type { Composition } from '../../../composition/index.js';
import { choiceRow, draftPage, radioList } from '../../page_kit/index.js';
import type { PageContext } from '../../page_kit/index.js';
import { _ } from '../../../translation/index.js';

const THUMBNAIL_SIZE = 32;

/** A theme's pointer, as the theme draws it; a plain mouse when the theme has none. */
function pointerOf(root: Composition, theme: string): Gtk.Widget {
    const image = new Gtk.Image({ icon_name: 'input-mouse-symbolic', pixel_size: THUMBNAIL_SIZE });
    try {
        const picture = root.catalogs.cursorThemes.pointer(theme, THUMBNAIL_SIZE);
        if (picture !== null) {
            // Xcursor pixels are premultiplied ARGB words, little-endian: bytes in the order blue, green, red, alpha.
            const bytes = GLib.Bytes.new(picture.argbPixels);
            image.set_from_paintable(Gdk.MemoryTexture.new(picture.width, picture.height, Gdk.MemoryFormat.B8G8R8A8_PREMULTIPLIED, bytes, picture.width * 4));
        }
    } catch {
        // The plain mouse stays.
    }
    return image;
}

/** The cursor theme and its size, used by GNOME, GTK, Qt and apps alike. */
export function cursorsPage(context: PageContext, root: Composition): Adw.PreferencesPage {
    const page = draftPage(context, _('Cursors'), 'theme-my-gnome-cursors-symbolic');
    const group = new Adw.PreferencesGroup({ title: _('Cursor') });
    const sizeGroup = new Adw.PreferencesGroup({ title: _('Size') });
    let sizeRow: Adw.ComboRow | null = null;
    const showSizes = () => {
        if (sizeRow !== null)
            sizeGroup.remove(sizeRow);
        const cursors = context.draft.appearance.cursors;
        const sizes = [...new Set([...root.catalogs.cursorThemes.sizes(cursors.theme), cursors.size])].sort((a, b) => a - b).map(size => [String(size), `${size} px`] as const);
        sizeRow = choiceRow(_('Size'), sizes, String(cursors.size), value => context.draft.edit(appearance => {
            appearance.cursors.size = Number(value);
        }));
        sizeGroup.add(sizeRow);
    };
    const themes = root.catalogs.cursorThemes.available();
    const list = radioList(themes.map(theme => ({ value: theme.name, title: theme.name, thumbnail: () => pointerOf(root, theme.name) })), context.draft.appearance.cursors.theme, name => {
        context.draft.edit(appearance => {
            appearance.cursors.theme = name;
        });
        showSizes();
    });
    list.rows.forEach(row => group.add(row));
    showSizes();
    page.add(sizeGroup);
    page.add(group);
    context.draft.connect('replaced', () => {
        list.select(context.draft.appearance.cursors.theme);
        showSizes();
    });
    return page;
}
