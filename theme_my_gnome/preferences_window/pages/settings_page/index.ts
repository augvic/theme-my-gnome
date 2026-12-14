import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

import type { Composition } from '../../../composition/index.js';
import type { AddOn } from '../../../models/index.js';
import { restartCommand } from '../../../preferences/index.js';
import type { AppRestartRule, Preferences } from '../../../preferences/index.js';
import { choiceRow, draftPage } from '../../page_kit/index.js';
import type { PageContext } from '../../page_kit/index.js';
import { _, format, N_ } from '../../../translation/index.js';

/** Each interface language named in itself, so everyone finds theirs; the system's first. */
const LANGUAGE_CHOICES = [
    ['', N_('System default')], ['en', 'English'], ['pt_BR', 'Português (Brasil)'], ['pt', 'Português (Portugal)'],
    ['es', 'Español'], ['fr', 'Français'], ['it', 'Italiano'], ['ru', 'Русский'],
] as const;
const REOPEN_CHOICES = [['ask', N_('Ask each time')], ['always', N_('Always')], ['never', N_('Never')]] as const;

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

/**
 * One add-on: what it does, and either that it is installed or a button that installs it. Installing asks for the
 * administrator password for a package; an extension starts at the next login.
 */
function addOnRow(context: PageContext, root: Composition, addOn: AddOn, installed: boolean): Adw.ActionRow {
    const row = new Adw.ActionRow({ title: _(addOn.name), subtitle: _(addOn.description) });
    const done = new Gtk.Label({ label: _('Installed'), css_classes: ['dim-label'], valign: Gtk.Align.CENTER });
    const install = new Gtk.Button({ label: _('Install'), valign: Gtk.Align.CENTER });
    row.add_suffix(installed ? done : install);
    install.connect('clicked', () => {
        install.sensitive = false;
        context.toast(format(_('Installing %s…'), _(addOn.name)));
        root.actions.installAddOns.execute([addOn]).then(results => {
            const failure = results.find(result => !result.succeeded);
            if (failure) {
                install.sensitive = true;
                context.toast(`${_(failure.label)}: ${failure.message}`);
                return;
            }
            row.remove(install);
            row.add_suffix(done);
            context.toast(_('Add-ons installed. Extensions start at the next login.'));
        }).catch(error => {
            install.sensitive = true;
            context.toast(error instanceof Error ? error.message : String(error));
        });
    });
    return row;
}

/** How Theme My GNOME itself behaves: the quick switcher's shortcut, what switching may do, and the login screen. */
export function settingsPage(context: PageContext, root: Composition): Adw.PreferencesPage {
    const page = draftPage(context, _('Settings'), 'theme-my-gnome-settings-symbolic');
    const { actions, preferences } = root;

    const language = new Adw.PreferencesGroup({ title: _('Language') });
    language.add(choiceRow(_('Interface language'), LANGUAGE_CHOICES.map(([value, label]) => [value, value === '' ? _(label) : label] as const), preferences.language(),
        code => preferences.setLanguage(code), _('Applies right away, here and in the top bar menu')));
    page.add(language);

    const switching = new Adw.PreferencesGroup({ title: _('Quick Switch'), description: _('Press the shortcut to switch profiles, like Alt+Tab; press it again to move on.') });
    const quick = preferences.quickSwitch();
    const enabled = new Adw.SwitchRow({ title: _('Switch with a shortcut'), active: quick.enabled });
    const shortcut = new Adw.EntryRow({ title: _('Shortcut'), text: quick.shortcut, show_apply_button: true, sensitive: quick.enabled });
    const saveShortcut = () => {
        const [valid] = Gtk.accelerator_parse(shortcut.text);
        if (!valid && shortcut.text) {
            context.toast(_('That is not a shortcut GNOME understands, such as <Super><Alt>p.'));
            return;
        }
        preferences.setQuickSwitch(enabled.active, shortcut.text);
        shortcut.sensitive = enabled.active;
    };
    enabled.connect('notify::active', saveShortcut);
    shortcut.connect('apply', saveShortcut);
    switching.add(enabled);
    switching.add(shortcut);
    switching.add(choiceRow(_('Reopen apps'), REOPEN_CHOICES.map(([value, label]) => [value, _(label)] as const), preferences.reopenApps(), choice => preferences.setReopenApps(choice as 'ask' | 'always' | 'never'),
        _('Apps that only show a new look once they start again')));
    page.add(switching);
    page.add(restartRulesGroup(context, preferences));

    if (root.displayManager.supportsAppearance) {
        const login = new Adw.PreferencesGroup({ title: _('Login Screen'), description: _('The login screen takes the look too, which needs the administrator password.') });
        const unattended = new Adw.SwitchRow({ title: _('Update without asking for the password'), subtitle: _('Asks for it once, to allow this'), active: preferences.loginScreenUnattended() });
        unattended.connect('notify::active', () => {
            if (unattended.active === preferences.loginScreenUnattended())
                return;
            if (context.attempt(() => actions.allowUnattendedLoginScreen.execute(unattended.active)) === undefined)
                unattended.active = preferences.loginScreenUnattended();
        });
        login.add(unattended);
        page.add(login);
    }

    const addOns = new Adw.PreferencesGroup({ title: _('Add-ons'), description: _('Extensions made to go with Theme My GNOME, and components it can do more with.') });
    for (const { addOn, installed } of root.catalogs.addOns.extensionStates())
        addOns.add(addOnRow(context, root, addOn, installed));
    for (const addOn of root.catalogs.addOns.missing().filter(candidate => candidate.kind === 'package'))
        addOns.add(addOnRow(context, root, addOn, false));
    page.add(addOns);

    return page;
}
