import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

import type { PageContext } from '../../page_kit/index.js';
import { MAX_TOP_BAR_HEIGHT, MAX_TOP_BAR_RADIUS, MIN_TOP_BAR_HEIGHT } from '../../../models/index.js';
import { draftPage } from '../../page_kit/index.js';
import { _ } from '../../../translation/index.js';

/** GNOME Shell's top bar: floating clear of the screen's edges, its corners, its height, and floating islands. */
export function topBarPage(context: PageContext): Adw.PreferencesPage {
    const page = draftPage(context, _('Top Bar'), 'theme-my-gnome-top-bar-symbolic');
    const group = new Adw.PreferencesGroup({ title: _('Top Bar') });
    const topBar = () => context.draft.appearance.topBar;
    const floating = new Adw.SwitchRow({
        title: _('Floating'),
        active: topBar().floating,
    });
    floating.connect('notify::active', () => context.draft.edit(appearance => {
        appearance.topBar.floating = floating.active;
    }));
    const islands = new Adw.SwitchRow({
        title: _('Floating islands'),
        active: topBar().islands,
    });
    islands.connect('notify::active', () => context.draft.edit(appearance => {
        appearance.topBar.islands = islands.active;
    }));
    const radius = new Adw.SpinRow({
        title: _('Corner radius'),
        adjustment: new Gtk.Adjustment({ lower: 0, upper: MAX_TOP_BAR_RADIUS, step_increment: 1, page_increment: 4, value: topBar().radius }),
        digits: 0,
    });
    radius.connect('notify::value', () => context.draft.edit(appearance => {
        appearance.topBar.radius = Math.round(radius.value);
    }));
    const height = new Adw.SpinRow({
        title: _('Height'),
        adjustment: new Gtk.Adjustment({ lower: MIN_TOP_BAR_HEIGHT, upper: MAX_TOP_BAR_HEIGHT, step_increment: 1, page_increment: 4, value: topBar().height }),
        digits: 0,
    });
    height.connect('notify::value', () => context.draft.edit(appearance => {
        appearance.topBar.height = Math.round(height.value);
    }));
    const setSensitivity = () => {
        radius.sensitive = floating.active || islands.active;
    };
    floating.connect('notify::active', setSensitivity);
    islands.connect('notify::active', setSensitivity);
    for (const row of [floating, islands, radius, height])
        group.add(row);
    page.add(group);
    context.draft.connect('changed', () => {
        floating.active = topBar().floating;
        islands.active = topBar().islands;
        radius.value = topBar().radius;
        height.value = topBar().height;
        setSensitivity();
    });
    setSensitivity();
    return page;
}
