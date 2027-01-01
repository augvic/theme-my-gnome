import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import type { Composition } from '../../../composition/index.js';
import { WALLPAPER_FITS } from '../../../models/index.js';
import type { WallpaperFit } from '../../../models/index.js';
import { choiceRow, draftPage, showChoice } from '../../page_kit/index.js';
import type { PageContext } from '../../page_kit/index.js';
import type { Thumbnails } from '../../thumbnails/index.js';
import { _, N_ } from '../../../translation/index.js';

export const THUMBNAIL_WIDTH = 200;
export const THUMBNAIL_HEIGHT = 150;
const FIT_LABELS: Record<WallpaperFit, string> = { zoom: N_('Fill the screen'), scaled: N_('Fit inside'), stretched: N_('Stretch'), centered: N_('Center'), wallpaper: N_('Tile'), spanned: N_('Span all screens') };

/** The desktop's picture and the lock screen's, from the pictures installed and the user's own. */
export function wallpaperPage(context: PageContext, root: Composition, thumbnails: Thumbnails): Adw.PreferencesPage {
    const page = draftPage(context, _('Wallpaper'), 'theme-my-gnome-wallpaper-symbolic');
    const gallery = new Adw.PreferencesGroup({ title: _('Desktop') });
    const add = new Gtk.Button({ icon_name: 'list-add-symbolic', tooltip_text: _('Add a picture'), css_classes: ['flat'], valign: Gtk.Align.CENTER });
    gallery.header_suffix = add;
    const flow = new Gtk.FlowBox({ selection_mode: Gtk.SelectionMode.SINGLE, max_children_per_line: 4, min_children_per_line: 2, column_spacing: 8, row_spacing: 8, homogeneous: true });
    gallery.add(flow);
    let paths: string[] = [];

    const choose = (path: string) => context.draft.edit(appearance => {
        appearance.wallpaper.desktop = path;
    });
    flow.connect('child-activated', (_flow, child) => {
        const path = paths[child.get_index()];
        if (path !== undefined && path !== context.draft.appearance.wallpaper.desktop)
            choose(path);
    });
    // Pictures are only decoded once the page is first shown, so the window opens at once.
    let shown = false;
    const fill = () => {
        thumbnails.cancel();
        flow.remove_all();
        paths = root.catalogs.wallpapers.available();
        const current = context.draft.appearance.wallpaper.desktop;
        if (current && !paths.includes(current))
            paths.unshift(current);
        paths.forEach((path, index) => {
            const picture = new Gtk.Picture({ content_fit: Gtk.ContentFit.COVER, width_request: THUMBNAIL_WIDTH, height_request: THUMBNAIL_HEIGHT, tooltip_text: GLib.path_get_basename(path), css_classes: ['card'] });
            flow.append(picture);
            if (path === current)
                flow.select_child(flow.get_child_at_index(index)!);
            thumbnails.request(path, texture => {
                if (texture !== null)
                    picture.paintable = texture;
                else
                    picture.alternative_text = GLib.path_get_basename(path);
            });
        });
    };
    const refill = () => {
        if (shown)
            fill();
    };
    add.connect('clicked', () => {
        const filter = new Gtk.FileFilter({ name: _('Pictures') });
        filter.add_pixbuf_formats();
        const filters = new Gio.ListStore({ item_type: Gtk.FileFilter.$gtype });
        filters.append(filter);
        new Gtk.FileDialog({ title: _('Add a Picture'), filters }).open(context.window, null, (dialog, result) => {
            let file: Gio.File | null = null;
            try {
                file = dialog!.open_finish(result);
            } catch {
                return;
            }
            const stored = file?.get_path() ? context.attempt(() => root.actions.storeWallpaper.execute(file!.get_path()!)) : undefined;
            if (stored !== undefined) {
                choose(stored);
                refill();
            }
        });
    });

    const options = new Adw.PreferencesGroup({ title: _('Picture options') });
    const fitRow = choiceRow(_('Picture fit'), WALLPAPER_FITS.map(fit => [fit, _(FIT_LABELS[fit])] as const), context.draft.appearance.wallpaper.fit, fit => context.draft.edit(appearance => {
        appearance.wallpaper.fit = fit as WallpaperFit;
    }));
    options.add(fitRow);
    const same = new Adw.SwitchRow({ title: _('Lock screen uses the same picture'), active: !context.draft.appearance.wallpaper.lockScreen });
    /** The row's title, with the chosen picture's file name once there is one. */
    const lockTitle = () => {
        const picture = context.draft.appearance.wallpaper.lockScreen;
        return picture ? `${_('Lock screen picture')} · ${GLib.path_get_basename(picture)}` : _('Lock screen picture');
    };
    const lock = new Adw.ActionRow({ title: lockTitle() });
    const pick = new Gtk.Button({ label: _('Choose…'), valign: Gtk.Align.CENTER });
    lock.add_suffix(pick);
    lock.visible = !same.active;
    same.connect('notify::active', () => {
        lock.visible = !same.active;
        if (same.active)
            context.draft.edit(appearance => {
                appearance.wallpaper.lockScreen = '';
            });
    });
    pick.connect('clicked', () => {
        new Gtk.FileDialog({ title: _('Lock Screen Picture') }).open(context.window, null, (dialog, result) => {
            try {
                const path = dialog!.open_finish(result)?.get_path();
                const stored = path ? context.attempt(() => root.actions.storeWallpaper.execute(path)) : undefined;
                if (stored !== undefined) {
                    context.draft.edit(appearance => {
                        appearance.wallpaper.lockScreen = stored;
                    });
                    lock.title = lockTitle();
                }
            } catch {
                // Cancelled.
            }
        });
    });
    options.add(same);
    options.add(lock);
    page.add(options);
    page.add(gallery);
    context.draft.connect('replaced', () => {
        refill();
        showChoice(fitRow, context.draft.appearance.wallpaper.fit);
        same.active = !context.draft.appearance.wallpaper.lockScreen;
        lock.title = lockTitle();
    });
    page.connect('map', () => {
        if (shown)
            return;
        shown = true;
        fill();
    });
    return page;
}
