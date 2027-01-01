import Adw from 'gi://Adw';

import type { Composition } from '../../../composition/index.js';
import { draftPage, radioList } from '../../page_kit/index.js';
import type { PageContext } from '../../page_kit/index.js';
import { _ } from '../../../translation/index.js';

/** Which toolkit draws the open and save dialogs apps ask the desktop for. */
export function dialogsPage(context: PageContext, root: Composition): Adw.PreferencesPage {
    const page = draftPage(context, _('Dialogs'), 'theme-my-gnome-dialogs-symbolic');
    const group = new Adw.PreferencesGroup({ title: _('File Dialogs') });
    const backends = root.catalogs.portalBackends;
    const choices = backends.dialogProviders().map(backend => ({ value: backend.name, title: backends.label(backend.name) }));
    const list = radioList(choices, context.draft.appearance.portals.default, name => context.draft.edit(appearance => {
        appearance.portals.default = name;
    }));
    list.rows.forEach(row => group.add(row));
    page.add(group);
    context.draft.connect('replaced', () => list.select(context.draft.appearance.portals.default));
    return page;
}
