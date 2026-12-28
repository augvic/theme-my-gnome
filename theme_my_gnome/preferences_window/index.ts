import Adw from 'gi://Adw';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import type { Composition } from '../composition/index.js';
import { SafeError } from '../errors/index.js';
import type { Logger } from '../logger/index.js';
import type { Appearance } from '../models/index.js';
import { offerAddOns } from './add_on_prompt/index.js';
import { Draft } from './draft/index.js';
import { actionBar, scrollToTop } from './page_kit/index.js';
import type { PageContext } from './page_kit/index.js';
import * as pages from './pages/index.js';
import { ShellClient } from './shell_client/index.js';
import { Thumbnails } from './thumbnails/index.js';
import { followUserStyle } from './user_style/index.js';
import { _, useLanguage } from '../translation/index.js';

const TAB_ICON_SIZE = 24;

/**
 * Theme My GNOME's window: one page per part of the look, all editing one draft that reaches the desktop only when
 * applied, through GNOME Shell, behind its dark screen. The pages are chosen by their icons, in the title bar, with
 * Apply at its left edge and the close button at its right.
 */
export function fillWindow(window: Adw.PreferencesWindow, root: Composition, logger: Logger, directory: string): void {
    // The pages' own icons, which no icon theme has.
    Gtk.IconTheme.get_for_display(window.get_display()).add_search_path(`${directory}/icons`);
    followUserStyle(window.get_display());
    const { actions, preferences, codec } = root;
    const shell = new ShellClient();
    const look = initialLook(root, logger);
    // A look that is not the profile in use puts no profile in use.
    if (look.name === _('Custom profile'))
        preferences.setCurrentProfile('');
    const draft = new Draft(root.appearances, look);
    let applying = false;
    let refreshBackups = () => {};
    const toasts = new Adw.ToastOverlay();
    const context: PageContext = {
        draft,
        window,
        toast: message => toasts.add_toast(new Adw.Toast({ title: message, timeout: 4 })),
        onRebuild: () => {},
        attempt: action => {
            try {
                return action();
            } catch (error) {
                if (!(error instanceof SafeError))
                    logger.error('An action failed', error);
                context.toast(error instanceof Error ? error.message : String(error));
                return undefined;
            }
        },
        apply: () => {
            if (applying)
                return;
            applying = true;
            const applied = root.appearances.copy(draft.appearance);
            shell.apply(codec.dumps(applied)).then(reply => {
                if ('cancelled' in reply) {
                    context.toast(_('Nothing was applied'));
                    return;
                }
                draft.markApplied();
                refreshBackups();
                const failures = reply.results.filter(result => !result.succeeded);
                if (failures.length === 0) {
                    context.toast(_('Applied. Apps not reopened show it once they start again.'));
                    return;
                }
                const dialog = new Adw.AlertDialog({
                    heading: _('Applied, with problems'),
                    body: failures.map(failure => `${failure.label}: ${failure.message}`).join('\n\n'),
                });
                dialog.add_response('close', _('Close'));
                dialog.present(window);
            }).catch(error => {
                logger.error('Applying failed', error);
                context.toast(error instanceof Error ? error.message : String(error));
            }).finally(() => {
                applying = false;
            });
        },
    };

    // GNOME's preferences app checks the window has a page, and shows its error page (retitling the window) if not.
    window.add(new Adw.PreferencesPage());
    const cleanups: (() => void)[] = [];
    context.onRebuild = cleanup => cleanups.push(cleanup);
    /** The pages, their tabs and Apply, in the interface language; the draft and its edits stay as they are. */
    const build = (shown: number) => {
        for (const cleanup of cleanups.splice(0))
            cleanup();
        draft.disconnectAll();
        const backups = pages.backupsPage(context, root);
        refreshBackups = backups.refresh;
        const all = [
            pages.colorSchemesPage(context, root), pages.accentPage(context), pages.dockPage(context), pages.topBarPage(context), pages.wallpaperPage(context, root, new Thumbnails(GLib.get_user_cache_dir(), pages.THUMBNAIL_WIDTH * 2, pages.THUMBNAIL_HEIGHT * 2)), pages.windowBordersPage(context, root),
            pages.iconsPage(context, root), pages.cursorsPage(context, root), pages.fontsPage(context), pages.dialogsPage(context, root),
            pages.profilesPage(context, root), backups.page, pages.behaviorPage(context, root), pages.settingsPage(context, root),
        ];
        const stack = new Adw.ViewStack({ vexpand: true });
        const tabs = new Gtk.Box({ spacing: 2 });
        let first: Gtk.ToggleButton | null = null;
        const buttons: Gtk.ToggleButton[] = [];
        for (const page of all) {
            stack.add(page);
            const button = new Gtk.ToggleButton({ child: new Gtk.Image({ icon_name: page.icon_name, pixel_size: TAB_ICON_SIZE }), tooltip_text: page.title, css_classes: ['flat'] });
            button.update_property([Gtk.AccessibleProperty.LABEL], [page.title]);
            if (first !== null)
                button.set_group(first);
            first ??= button;
            button.connect('toggled', () => {
                if (!button.active)
                    return;
                stack.visible_child = page;
                scrollToTop(page);
            });
            tabs.append(button);
            buttons.push(button);
        }
        (buttons[shown] ?? first!).active = true;

        // Apply sits at the bottom right, held well in from the window's rounded corner: whatever fills the corner
        // (window borders that square it off) is not drawn over it. Always in the accent color: applying again with
        // nothing changed fixes what did not take.
        const apply = new Gtk.Button({ label: _('Apply'), css_classes: ['suggested-action'] });
        apply.connect('clicked', () => context.apply());
        const showPending = () => {
            apply.tooltip_text = draft.pending ? _('Apply the changes') : _('Apply the look again, to fix what did not take');
        };
        showPending();
        draft.connect('changed', showPending);
        const header = new Adw.HeaderBar({ title_widget: tabs });
        const view = new Adw.ToolbarView();
        view.add_top_bar(header);
        view.add_bottom_bar(actionBar(apply));
        toasts.child = stack;
        view.content = toasts;
        window.set_content(view);
        return all.length - 1;
    };
    const settingsTab = build(0);
    // A new language shows at once: every page is built again in it, the settings page shown, the edits kept.
    const languageChanged = preferences.connectLanguage(() => {
        useLanguage(`${directory}/locale`, preferences.language());
        build(settingsTab);
    });
    window.connect('close-request', () => {
        preferences.disconnect(languageChanged);
        return false;
    });
    window.set_default_size(1040, 780);
    // Once the window is up, so the question is not lost behind it.
    const shown = window.connect('map', () => {
        window.disconnect(shown);
        offerAddOns(context, root);
    });

    // The quick switcher applied a profile: the window shows it, unless the user is in the middle of changes.
    preferences.connectCurrentProfile(() => {
        if (draft.pending)
            return;
        const profile = actions.listProfiles.execute().find(entry => entry.path === preferences.currentProfile());
        const appearance = profile && context.attempt(() => actions.loadProfile.execute(profile));
        if (appearance)
            draft.replace(appearance, true);
    });
}

/** What of a look a profile and the system can be told apart by, and read the same from both. */
function signature(look: Appearance): string {
    return JSON.stringify([
        look.themes.colorScheme, look.icons.theme, look.cursors.theme, look.cursors.size, look.colors.accent.toLowerCase(), look.wallpaper.desktop, look.wallpaper.fit, look.portals.default,
        look.applications.alphabeticalMenu, look.applications.dashToDock, look.applications.dockPosition,
        look.applications.dockAutoHide, look.applications.dockIconSize, look.applications.dockRadius, look.applications.startInOverview,
        look.topBar.floating, look.topBar.radius, look.topBar.height, look.topBar.islands,
    ]);
}

/**
 * The look to start from. With a profile in use that the system still wears (its color scheme, icons, cursor, accent,
 * wallpaper and file dialogs), it is that profile. With no profile in use, or anything outside the window having
 * changed one of those, it is what the system wears now, as a custom profile.
 */
function initialLook(root: Composition, logger: Logger): Appearance {
    const { actions, preferences } = root;
    const profile = actions.listProfiles.execute().find(entry => entry.path === preferences.currentProfile());
    let known: Appearance | null = null;
    try {
        if (profile !== undefined)
            known = actions.loadProfile.execute(profile);
    } catch (error) {
        logger.error('The profile in use cannot be read', error);
    }
    try {
        const system = actions.captureAppearance.execute();
        if (known !== null && signature(system) === signature(known))
            return known;
        system.name = _('Custom profile');
        if (known !== null) {
            system.fonts.appFonts = known.fonts.appFonts;
            system.wallpaper.loginScreen = known.wallpaper.loginScreen;
        }
        return system;
    } catch (error) {
        logger.error('The current look cannot be read', error);
        return known ?? root.appearances.create();
    }
}
