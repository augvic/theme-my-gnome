import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

import type { Composition } from '../../../composition/index.js';
import { restartCommand } from '../../../preferences/index.js';
import type { AppRestartRule, Preferences } from '../../../preferences/index.js';
import { draftPage } from '../../page_kit/index.js';
import type { PageContext } from '../../page_kit/index.js';
import { _ } from '../../../translation/index.js';

function restartRulesGroup(context: PageContext, preferences: Preferences): Adw.PreferencesGroup {
    const group = new Adw.PreferencesGroup({
        title: _('App restart rules'),
        description: _('Choose which running apps or scripts to restart when applying a theme and how to start them again.'),
    });
    const add = new Gtk.Button({ icon_name: 'list-add-symbolic', tooltip_text: _('Add a restart rule'), valign: Gtk.Align.CENTER });
    group.set_header_suffix(add);
    let rules = preferences.appRestartRules();

    function addRule(saved: AppRestartRule | null): void {
        let current = saved;
        const title = () => current?.app || current?.process || _('New restart rule');
        const row = new Adw.ExpanderRow({ title: title(), use_markup: false, expanded: saved === null });
        const app = new Adw.EntryRow({ title: _('Application ID (for example, chatgpt.desktop)'), text: saved?.app ?? '' });
        const process = new Adw.EntryRow({ title: _('Absolute process or script path (optional with an app ID)'), text: saved?.process ?? '' });
        const command = new Adw.EntryRow({ title: _('Command to run after applying'), text: saved?.command ?? '' });
        const background = new Adw.SwitchRow({ title: _('Restart when running without a window'), active: saved?.background ?? false });
        for (const field of [app, process, command, background])
            row.add_row(field);

        const actions = new Adw.ActionRow();
        const remove = new Gtk.Button({ label: _('Remove'), valign: Gtk.Align.CENTER });
        const save = new Gtk.Button({ label: _('Save rule'), valign: Gtk.Align.CENTER, css_classes: ['suggested-action'] });
        actions.add_suffix(remove);
        actions.add_suffix(save);
        row.add_row(actions);
        group.add(row);

        save.connect('clicked', () => {
            const rule = { app: app.text.trim(), process: process.text.trim(), command: command.text.trim(), background: background.active };
            if ((!rule.app && !rule.process) || (rule.app && !/^[A-Za-z0-9_.-]+$/.test(rule.app))
                || (rule.process && !rule.process.startsWith('/'))) {
                context.toast(_('Enter an application ID or an absolute process or script path.'));
                return;
            }
            if (restartCommand(rule.command).length === 0) {
                context.toast(_('Enter a command that starts an executable program or script.'));
                return;
            }
            const appId = (id: string) => id.toLowerCase().replace(/\.desktop$/, '');
            if (rules.some(other => other !== current && ((rule.app && appId(other.app) === appId(rule.app))
                || (rule.process && other.process === rule.process)))) {
                context.toast(_('A rule already uses that application ID or process path.'));
                return;
            }
            rules = current ? rules.map(other => other === current ? rule : other) : [...rules, rule];
            preferences.setAppRestartRules(rules);
            current = rule;
            row.title = title();
            row.expanded = false;
        });
        remove.connect('clicked', () => {
            if (current) {
                rules = rules.filter(other => other !== current);
                preferences.setAppRestartRules(rules);
            }
            group.remove(row);
        });
    }

    for (const rule of rules)
        addRule(rule);
    add.connect('clicked', () => addRule(null));
    return group;
}

/** How GNOME behaves: the app grid's order, what a session starts in, and which apps restart with a theme. */
export function behaviorPage(context: PageContext, root: Composition): Adw.PreferencesPage {
    const page = draftPage(context, _('Behavior'), 'theme-my-gnome-behavior-symbolic');
    const group = new Adw.PreferencesGroup({ title: _('Applications'), description: _('Choose how GNOME shows your apps.') });
    const alphabetical = new Adw.SwitchRow({
        title: _('Menu in alphabetical order'),
        subtitle: _('Sort the app grid alphabetically and keep your previous arrangement to restore later.'),
        active: context.draft.appearance.applications.alphabeticalMenu,
    });
    alphabetical.connect('notify::active', () => context.draft.edit(appearance => {
        appearance.applications.alphabeticalMenu = alphabetical.active;
    }));
    const startInOverview = new Adw.SwitchRow({
        title: _('Start the session in the overview'),
        subtitle: _('Open the overview as you log in, as GNOME does. Off, the desktop shows first.'),
        active: context.draft.appearance.applications.startInOverview,
    });
    startInOverview.connect('notify::active', () => context.draft.edit(appearance => {
        appearance.applications.startInOverview = startInOverview.active;
    }));
    group.add(alphabetical);
    group.add(startInOverview);
    page.add(group);
    page.add(restartRulesGroup(context, root.preferences));
    context.draft.connect('changed', () => {
        alphabetical.active = context.draft.appearance.applications.alphabeticalMenu;
        startInOverview.active = context.draft.appearance.applications.startInOverview;
    });
    return page;
}
