import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

import type { Composition } from '../../../composition/index.js';
import type { IconFamily } from '../../../models/index.js';
import { draftPage, radioList } from '../../page_kit/index.js';
import type { PageContext } from '../../page_kit/index.js';
import { _ } from '../../../translation/index.js';

const THUMBNAIL_SIZE = 40;

/** A theme's own folder, as the theme draws it; a plain one when the theme has none. */
function folderOf(family: IconFamily): Gtk.Widget {
    const image = new Gtk.Image({ icon_name: 'folder', pixel_size: THUMBNAIL_SIZE });
    try {
        const theme = new Gtk.IconTheme();
        theme.theme_name = family.light;
        const icon = theme.lookup_icon('folder', null, THUMBNAIL_SIZE, 1, Gtk.TextDirection.NONE, 0);
        image.set_from_paintable(icon);
    } catch {
        // The plain folder stays.
    }
    return image;
}

/** The icon theme, chosen as a family: its light or dark member follows the color scheme. */
export function iconsPage(context: PageContext, root: Composition): Adw.PreferencesPage {
    const page = draftPage(context, _('Icons'), 'theme-my-gnome-icons-symbolic');
    const group = new Adw.PreferencesGroup({ title: _('Icon Theme') });
    const families = root.catalogs.iconFamilies.available();
    const list = radioList(families.map(family => ({ value: family.name, title: family.name, thumbnail: () => folderOf(family) })), context.draft.appearance.icons.theme, name => context.draft.edit(appearance => {
        appearance.icons.theme = name;
    }));
    list.rows.forEach(row => group.add(row));
    page.add(group);
    context.draft.connect('replaced', () => list.select(context.draft.appearance.icons.theme));
    return page;
}
