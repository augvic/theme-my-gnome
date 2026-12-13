import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import * as actions from '../actions/index.js';
import * as backends from '../backends/index.js';
import type { Backend, ShellStyles } from '../backends/index.js';
import * as catalogs from '../catalog/index.js';
import { Configuration } from '../configuration/index.js';
import * as environment from '../environment/index.js';
import { FontFormatter } from '../formatting/index.js';
import type { Logger } from '../logger/index.js';
import { Appearances } from '../models/index.js';
import { AccentStylesheet, BorderGradient, ColorMath, CustomSchemeBuilder, QtPaletteBuilder, ShellBlurStyle, SvgRecolorer } from '../palette/index.js';
import { Preferences } from '../preferences/index.js';
import { AppearanceCodec, CustomSchemeCodec } from '../serialization/index.js';
import { Synchronization } from '../synchronization/index.js';

/** Where the Shell is told to load the stylesheet: outside GNOME Shell its theme cannot be reached. */
export class RecordedShellStyles implements ShellStyles {
    requested: string | null = null;

    constructor(private readonly shown: () => string) {}

    current(): string {
        return this.shown();
    }

    load(path: string): void {
        this.requested = path;
    }

    clear(): void {
        this.requested = '';
    }
}

/**
 * Builds every catalog, target and action once, in dependency order: what the worker and the preferences window
 * (both outside GNOME Shell) work with. `directory` is the extension's own folder, `settings` its settings.
 */
export function compose(directory: string, settings: Gio.Settings, logger: Logger) {
    const configuration = new Configuration(Object.fromEntries(GLib.listenv().map(key => [key, GLib.getenv(key) ?? ''])));
    const files = new environment.FileSystem();
    const ini = new environment.IniEditor(files);
    const block = new environment.ManagedBlock(files);
    const runner = new environment.SubprocessRunner();
    const bus = new environment.SessionBus();
    const gsettings = new environment.GSettings();
    const preferences = new Preferences(settings);
    const tileSettings = new environment.ExtensionSettings([configuration.dataHome, ...configuration.dataDirs], 'tile-my-gnome@augvic', 'org.gnome.shell.extensions.tile-my-gnome', files);
    const ownExtensionSettings: environment.ExtensionSettingsStore = {
        isAvailable: () => true,
        get: key => settings.settings_schema.has_key(key) ? settings.get_value(key).print(false) : null,
        getString: key => settings.settings_schema.has_key(key) ? settings.get_string(key) : null,
        setRaw: (key, text) => {
            if (!settings.settings_schema.has_key(key))
                return false;
            try {
                const value = GLib.Variant.parse(settings.settings_schema.get_key(key).get_value_type(), text, null, null);
                return settings.get_value(key).equal(value) || settings.set_value(key, value);
            } catch {
                return false;
            }
        },
        setString: (key, value) => settings.settings_schema.has_key(key) && settings.set_string(key, value),
    };

    const math = new ColorMath();
    const gradient = new BorderGradient();
    const appearances = new Appearances();
    const codec = new AppearanceCodec(math, gradient, appearances);
    const schemeCodec = new CustomSchemeCodec(math);
    const schemeBuilder = new CustomSchemeBuilder(math);
    const accents = new AccentStylesheet(math);
    const fonts = new FontFormatter();

    const sorting = new catalogs.Sorting();
    const directories = new catalogs.ThemeDirectories(configuration, files);
    const iconThemes = new catalogs.IconThemes(directories, files, ini, sorting);
    const iconFamilies = new catalogs.IconFamilies(iconThemes, directories, files, sorting);
    const gtkThemes = new catalogs.GtkThemes(directories, files, sorting);
    const kdeSchemes = new catalogs.KdeColorSchemes(configuration, files, sorting);
    const customSchemes = new catalogs.CustomSchemes(configuration, files, schemeCodec, sorting);
    const colorSchemes = new catalogs.ColorSchemes(kdeSchemes, customSchemes, math, schemeBuilder);
    const wallpapers = new catalogs.Wallpapers(configuration, files, sorting);
    const portalBackends = new catalogs.PortalBackends(configuration, files, sorting);
    const qtThemeBuilder = new environment.QtThemeBuilder(`${directory}/qt_theme`, configuration.join(configuration.applicationData, 'qt'),
        configuration.join(configuration.cacheHome, 'theme-my-gnome', 'qt-build'), runner, files, configuration.systemRoot);
    const synchronization = new Synchronization(colorSchemes, schemeBuilder, iconFamilies, gtkThemes, qtThemeBuilder);
    const asyncRunner = new environment.AsyncRunner();
    const packageInstaller = new environment.PackageInstaller(asyncRunner, files, configuration.systemRoot);

    const shellStyles = new RecordedShellStyles(() => preferences.shellStylesheet());
    const loginHelper = new environment.LoginScreenHelper(runner, files, configuration.systemRoot, `${directory}/environment/login_screen_helper/theme-my-gnome-login-screen.sh`);
    const displayManager = new environment.DisplayManagerDetector(configuration.systemRoot, files).detect();
    const loginScreen = new backends.LoginScreen(configuration, displayManager, loginHelper, preferences, iconThemes, math, fonts, runner, files);
    const all: Backend[] = [
        new backends.GtkSchemeTheme(configuration, gtkThemes, schemeBuilder, accents, files),
        new backends.Applications(gsettings, ownExtensionSettings),
        new backends.TopBar(ownExtensionSettings),
        new backends.GnomeSettings(gsettings, fonts, math),
        new backends.GnomeShellTheme(configuration, `${directory}/backends/gnome_shell_theme/overview.css.in`, `${directory}/backends/gnome_shell_theme/shell.css.in`, math, files, shellStyles, preferences),
        new backends.Gtk2(configuration, gtkThemes, fonts, files),
        new backends.Gtk3(configuration, ini, block, fonts, accents, schemeBuilder),
        new backends.Gtk4(configuration, gtkThemes, ini, block, fonts, accents, schemeBuilder, files),
        // After GTK 4's stylesheet, which the title bars of X11 apps read when their process starts.
        new backends.X11Frames(new environment.ProcessLauncher(), new Gio.Credentials().get_unix_user()),
        // Before the session's variables, which point Qt apps at the library once it is built.
        new backends.KdeApplications(configuration, ini, fonts, new backends.KdeSchemeWriter(configuration, kdeSchemes, ini, math, files, schemeBuilder), bus, files),
        new backends.QtTheme(configuration, qtThemeBuilder, new QtPaletteBuilder(math), math, fonts, files, gsettings),
        new backends.Flatpak(configuration, ini, files),
        new backends.CursorFallback(configuration, ini),
        new backends.SessionEnvironment(configuration, files, bus, qtThemeBuilder),
        new backends.Fontconfig(configuration, fonts, files, new environment.ProcessLauncher()),
        new backends.XdgPortal(configuration, portalBackends, files, bus),
        new backends.Wallpaper(gsettings),
        new backends.AppFonts(configuration, block, fonts),
        new backends.Firefox(configuration, ini, block, math, schemeBuilder, files),
        new backends.Chromium(configuration, math, schemeBuilder, files),
        new backends.Obs(configuration, ini, math, schemeBuilder, files),
        new backends.VsCode(configuration, files, new environment.JsoncEditor(), math, schemeBuilder),
        new backends.Obsidian(configuration, files, new environment.JsoncEditor(), new environment.ManagedBlock(files, 'theme-my-gnome', []), math, schemeBuilder),
        new backends.TileMyGnome(tileSettings, gradient),
        loginScreen,
    ];
    const createBackup = new actions.CreateBackup(configuration, all, files);
    const listBackups = new actions.ListBackups(configuration, files);
    const saveProfile = new actions.SaveProfile(configuration, codec, files);
    return {
        configuration, files, preferences, appearances, codec, math, gradient, synchronization, shellStyles, displayManager, tileSettings, qtThemeBuilder,
        blurStyle: new ShellBlurStyle(),
        catalogs: {
            colorSchemes, customSchemes, iconFamilies, wallpapers, portalBackends,
            cursorThemes: new catalogs.CursorThemes(iconThemes, new environment.XcursorReader(files), files),
            fontFamilies: new catalogs.FontFamilies(sorting),
            addOns: new catalogs.AddOns(packageInstaller, gtkThemes, new environment.InstalledExtensions([configuration.dataHome, ...configuration.dataDirs], files), qtThemeBuilder),
        },
        actions: {
            applyAppearance: new actions.ApplyAppearance(all, synchronization,
                new actions.FolderThemeBuilder(configuration, iconThemes, new SvgRecolorer(math), runner, files), createBackup, listBackups, appearances, logger),
            updateLoginScreen: new actions.UpdateLoginScreen(loginScreen, synchronization, logger),
            allowUnattendedLoginScreen: new actions.AllowUnattendedLoginScreen(loginHelper, preferences),
            captureAppearance: new actions.CaptureAppearance(configuration, gsettings, ownExtensionSettings, tileSettings, ini, iconThemes, iconFamilies, fonts, gradient, appearances, files),
            createBackup, listBackups,
            restoreBackup: new actions.RestoreBackup(configuration, all, files, logger),
            deleteBackup: new actions.DeleteBackup(configuration, files),
            saveProfile,
            loadProfile: new actions.LoadProfile(codec, files),
            listProfiles: new actions.ListProfiles(configuration, files),
            deleteProfile: new actions.DeleteProfile(files),
            importProfile: new actions.ImportProfile(codec, saveProfile, files),
            exportProfile: new actions.ExportProfile(codec, files),
            saveCustomScheme: new actions.SaveCustomScheme(configuration, customSchemes, schemeCodec, schemeBuilder, math, files),
            deleteCustomScheme: new actions.DeleteCustomScheme(configuration, customSchemes, files),
            storeWallpaper: new actions.StoreWallpaper(configuration, wallpapers, files),
            installAddOns: new actions.InstallAddOns(packageInstaller,
                new environment.ExtensionInstaller(asyncRunner, files, configuration.join(configuration.cacheHome, 'theme-my-gnome', 'downloads'))),
            migrateFromChameleon: new actions.MigrateFromChameleon(configuration, preferences, gsettings, files),
            migrateKvantumSchemes: new actions.MigrateKvantumSchemes(configuration, preferences, ini, schemeCodec, math, files),
        },
    };
}

export type Composition = ReturnType<typeof compose>;

/** The extension's settings, read from its own schema folder, as a process outside GNOME Shell must. */
export function extensionSettings(directory: string): Gio.Settings {
    const source = Gio.SettingsSchemaSource.new_from_directory(`${directory}/schemas`, Gio.SettingsSchemaSource.get_default(), false);
    return new Gio.Settings({ settings_schema: source.lookup('org.gnome.shell.extensions.theme-my-gnome', false)! });
}
