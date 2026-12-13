import Gettext from 'gettext';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

import { compose, extensionSettings } from './composition/index.js';
import type { Composition } from './composition/index.js';
import { applyChatGptAppearance, captureChatGptAppearance, restoreChatGptAppearance } from './environment/chatgpt_appearance/index.js';
import type { ProfileSummary, WorkerReplies, WorkerRequest } from './environment/index.js';
import { Logger } from './logger/index.js';
import { _, LANGUAGE_KEY, useLanguage } from './translation/index.js';
import type { Appearance, BackendResult } from './models/index.js';

const outcome = (result: BackendResult) => ({ target: result.target, label: result.label, succeeded: result.succeeded, message: result.message });

function summary(root: Composition, path: string, name: string, appearance: Appearance): ProfileSummary {
    const toolkits = root.synchronization.toolkits(appearance);
    return {
        path, name, wallpaper: appearance.wallpaper.desktop, accent: appearance.colors.accent,
        scheme: toolkits.palette?.name ?? toolkits.kdeColorScheme, dark: toolkits.gtkDark,
        look: JSON.stringify([appearance.themes.colorScheme, appearance.icons.theme, appearance.colors.accent.toLowerCase(), toolkits.gtkSchemeTheme,
            appearance.applications.alphabeticalMenu, appearance.applications.dashToDock, appearance.applications.dockPosition,
            appearance.applications.dockAutoHide, appearance.applications.dockIconSize, appearance.applications.dockRadius, appearance.applications.startInOverview,
            appearance.topBar.floating, appearance.topBar.radius, appearance.topBar.height, appearance.topBar.islands]),
    };
}

/** Decode the wallpaper in the worker, at twice the size of a Quick Switch card. */
function wallpaperPreviews(cacheHome: string, wallpapers: readonly string[]): Record<string, string> {
    const directory = GLib.build_filenamev([cacheHome, 'theme-my-gnome', 'switcher-previews']);
    GLib.mkdir_with_parents(directory, 0o700);
    const previews = Object.create(null) as Record<string, string>;
    for (const path of new Set(wallpapers)) {
        if (!GLib.path_is_absolute(path))
            continue;
        try {
            const source = Gio.File.new_for_path(path);
            const info = source.query_info('time::modified,time::modified-usec', Gio.FileQueryInfoFlags.NONE, null);
            const version = JSON.stringify([source.get_uri(), info.get_attribute_uint64('time::modified'), info.get_attribute_uint32('time::modified-usec')]);
            const name = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, version, -1);
            const preview = Gio.File.new_for_path(GLib.build_filenamev([directory, `${name}.png`]));
            if (!preview.query_exists(null)) {
                const pixbuf = GdkPixbuf.Pixbuf.new_from_file_at_scale(path, 384, 216, true);
                const [saved, bytes] = (pixbuf.apply_embedded_orientation() ?? pixbuf).save_to_bufferv('png', ['compression'], ['1']);
                if (!saved)
                    continue;
                preview.replace_contents(bytes, null, false, Gio.FileCreateFlags.PRIVATE, null);
            }
            previews[path] = preview.get_uri();
        } catch {
            // A missing or unsupported wallpaper still has a color swatch in the switcher.
        }
    }
    return previews;
}

async function answer(root: Composition, request: WorkerRequest): Promise<WorkerReplies[WorkerRequest['command']]> {
    switch (request.command) {
    case 'describe':
        return {
            profiles: root.actions.listProfiles.execute().flatMap(entry => {
                try {
                    return [summary(root, entry.path, entry.name, root.actions.loadProfile.execute(entry))];
                } catch (error) {
                    printerr(`Skipping unreadable profile ${entry.path}: ${error instanceof Error ? error.message : String(error)}`);
                    return [];
                }
            }),
        };
    case 'wallpaper-previews':
        return { previews: wallpaperPreviews(root.configuration.cacheHome, request.wallpapers) };
    case 'migrate':
        // Chameleon's first: its profiles may name Kvantum schemes too.
        return { done: root.actions.migrateFromChameleon.execute(), kvantum: root.actions.migrateKvantumSchemes.execute() };
    case 'summarize': {
        const appearance = root.codec.loads(request.profile);
        const comparable = { ...appearance, name: '' };
        const matching = root.actions.listProfiles.execute().find(entry => {
            try {
                const saved = root.actions.loadProfile.execute(entry);
                return root.appearances.equal(comparable, { ...saved, name: '' });
            } catch {
                return false;
            }
        });
        return { profile: summary(root, matching?.path ?? '', appearance.name, appearance) };
    }
    case 'create-backup': {
        const chatgpt = await captureChatGptAppearance();
        const backup = root.actions.createBackup.execute(_('Saved by hand'), false, false, chatgpt ? { chatgpt } : {});
        return { identifier: backup.identifier };
    }
    case 'restore-login-screen': {
        const values = root.actions.restoreBackup.read(request.identifier).settings?.['login_screen'] ?? {};
        const login = root.actions.updateLoginScreen;
        return { result: login.restoreNeedsPassword(values) ? outcome(login.restore(values)) : null };
    }
    case 'restore-backup': {
        const skipping = request.skipLoginScreen ? new Set(['login_screen']) : new Set<string>();
        const { failures, settings } = root.actions.restoreBackup.execute(request.identifier, skipping);
        const results = failures.map(outcome);
        if (root.displayManager.key === 'gdm' && !request.skipLoginScreen && !settings['login_screen'])
            results.push(outcome(root.actions.updateLoginScreen.restore({})));
        if (settings['chatgpt']) {
            try {
                await restoreChatGptAppearance(settings['chatgpt']);
            } catch (error) {
                printerr(String(error));
                results.push({ target: 'chatgpt', label: 'ChatGPT Desktop', succeeded: false, message: String(error) });
            }
        }
        return { results, shellStylesheet: root.shellStyles.requested };
    }
    case 'prepare-apply': {
        const appearance = root.codec.loads(request.profile);
        let chatgpt: Record<string, string> | null = null;
        const results: ReturnType<typeof outcome>[] = [];
        try {
            chatgpt = await captureChatGptAppearance();
        } catch (error) {
            printerr(String(error));
            results.push({ target: 'chatgpt', label: 'ChatGPT Desktop', succeeded: false, message: _('Could not back up the ChatGPT theme') });
        }
        const identifier = root.actions.applyAppearance.backup(appearance, chatgpt ? { chatgpt } : {});
        const loginIssue = root.actions.restoreBackup.read(identifier).settings?.['login_screen']?.['unavailable'];
        if (loginIssue)
            results.push({ target: 'login_screen', label: 'Login screen', succeeded: false, message: loginIssue });
        return { identifier, skipLoginScreen: Boolean(loginIssue), results };
    }
    case 'apply': {
        const appearance = root.codec.loads(request.profile);
        const chatgpt = root.actions.restoreBackup.read(request.backupIdentifier).settings?.['chatgpt'];
        const report = root.actions.applyAppearance.execute(appearance, new Set(request.skipping), request.backupIdentifier);
        const results = report.results.map(outcome);
        try {
            const scheme = root.catalogs.colorSchemes.find(appearance.themes.colorScheme);
            if (chatgpt && await applyChatGptAppearance(scheme, appearance.colors.accent, root.math))
                results.push({ target: 'chatgpt', label: 'ChatGPT Desktop', succeeded: true, message: '' });
        } catch (error) {
            printerr(`Could not apply the ChatGPT theme: ${error instanceof Error ? error.message : String(error)}`);
            results.push({ target: 'chatgpt', label: 'ChatGPT Desktop', succeeded: false, message: _('Could not save the ChatGPT theme') });
        }
        return {
            results, backupIdentifier: report.backupIdentifier, shellStylesheet: root.shellStyles.requested,
            shellBlur: root.blurStyle.look(root.synchronization.toolkits(appearance).palette),
        };
    }
    case 'login-screen-needs-password':
        return { needsPassword: root.actions.updateLoginScreen.needsPassword(root.codec.loads(request.profile)) };
    case 'update-login-screen':
        return { result: outcome(root.actions.updateLoginScreen.execute(root.codec.loads(request.profile))) };
    case 'build-qt-theme': {
        // After a Qt update the library is built again, so Qt apps keep their look without a look being applied.
        const builder = root.qtThemeBuilder;
        if (!builder.canBuild() || builder.isUpToDate() || builder.pluginPaths().length === 0)
            return { built: false };
        builder.ensure();
        return { built: true };
    }
    }
}

/**
 * Composition root of the worker: a separate gjs process GNOME Shell starts for each request, building every target
 * once and answering with one line of JSON on stdout.
 */
try {
    const directory = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
    // What the worker reports is shown to the user, so it speaks their language too.
    Gettext.bindtextdomain('theme-my-gnome', `${directory}/locale`);
    const settings = extensionSettings(directory);
    useLanguage(`${directory}/locale`, settings.get_string(LANGUAGE_KEY));
    const request = JSON.parse(System.programArgs[0] ?? '') as WorkerRequest;
    const root = compose(directory, settings, new Logger('theme-my-gnome-worker'));
    const value = await answer(root, request);
    Gio.Settings.sync();
    print(JSON.stringify({ ok: true, value }));
} catch (error) {
    printerr(error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error));
    print(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }));
}
