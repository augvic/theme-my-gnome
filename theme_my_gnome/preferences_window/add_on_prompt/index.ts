import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

import type { Composition } from '../../composition/index.js';
import type { PageContext } from '../page_kit/index.js';
import { _, format } from '../../translation/index.js';

/**
 * When the window opens, offers the add-ons Theme My GNOME could do more with and can install, unless the user asked
 * not to be asked about them again. Packages ask for the administrator password once.
 */
export function offerAddOns(context: PageContext, root: Composition): void {
    const declined = root.preferences.declinedAddOns();
    const offered = root.catalogs.addOns.missing().filter(addOn => !declined.has(addOn.key));
    if (offered.length === 0)
        return;
    const group = new Adw.PreferencesGroup();
    const switches = offered.map(addOn => {
        const row = new Adw.SwitchRow({ title: _(addOn.name), active: true });
        group.add(row);
        return row;
    });
    const remember = new Gtk.CheckButton({ label: _("Don't ask again"), margin_top: 12 });
    const content = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL });
    content.append(group);
    content.append(remember);
    const dialog = new Adw.AlertDialog({
        heading: _('Components and add-ons'),
        body: _('These missing components enable more Theme My GNOME features. Choose what to install; your system may ask for the administrator password.'),
        extra_child: content,
    });
    dialog.add_response('later', _('Not now'));
    dialog.add_response('install', _('Install'));
    dialog.set_response_appearance('install', Adw.ResponseAppearance.SUGGESTED);
    dialog.set_default_response('install');
    dialog.connect('response', (_dialog, response) => {
        const chosen = offered.filter((_addOn, index) => response === 'install' && switches[index]!.active);
        if (remember.active)
            root.preferences.declineAddOns(offered.filter(addOn => !chosen.includes(addOn)).map(addOn => addOn.key));
        if (chosen.length === 0)
            return;
        context.toast(format(_('Installing %s…'), chosen.map(addOn => _(addOn.name)).join(', ')));
        root.actions.installAddOns.execute(chosen).then(results => {
            const failures = results.filter(result => !result.succeeded);
            if (failures.length === 0) {
                context.toast(_('Add-ons installed. Extensions start at the next login.'));
                return;
            }
            const report = new Adw.AlertDialog({ heading: _('Some add-ons were not installed'), body: failures.map(failure => `${_(failure.label)}: ${failure.message}`).join('\n\n') });
            report.add_response('close', _('Close'));
            report.present(context.window);
        }).catch(error => context.toast(error instanceof Error ? error.message : String(error)));
    });
    dialog.present(context.window);
}
