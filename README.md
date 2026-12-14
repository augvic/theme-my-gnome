<div align="center">

<img src="icon.png" width="160" alt="Theme My GNOME icon — a paintbrush over a gradient ring, in front of an app window" />

# Theme My GNOME

**One place to make GNOME and every app on it look the way you want.**

[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![GNOME Shell](https://img.shields.io/badge/GNOME%20Shell-51-4A86CF?logo=gnome&logoColor=white)](#-supported-desktop)
[![Architecture](https://img.shields.io/badge/Architecture-FCA-8A2BE2)](fractal-component-architecture)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

</div>

---

## 🦎 What is Theme My GNOME?

Theming a Linux desktop means GNOME settings, GTK 2, 3 and 4, libadwaita, Qt 5 and 6, KDE color schemes,
cursors, fonts, portals and the login screen, each with its own files. Theme My GNOME, a GNOME Shell extension,
centralizes all of it behind a few simple choices: **one color scheme**, **one accent color**, your wallpaper, icons,
cursor and fonts. It works out everything behind them and writes it to every place each toolkit reads, so GNOME
itself, GTK apps, Qt and KDE apps and terminals all match.

The backup list starts empty. Applying any appearance change or profile takes one automatic backup of the
current settings. The ten newest backups are available to restore. The upgrade removes old manual backups
and the separate original backup. Restoring fades out the desktop and reopens apps that need to restart.
Backups also record the GDM login appearance, which uses the same administrator authorization as applying
a profile. Backups made before GDM support lack the saved login appearance.

Theme My GNOME grew out of Chameleon, an AppImage app. On its first start it takes over Chameleon's profiles,
color schemes and settings.

## ✨ Features

| | Feature | What it does |
| --- | --- | --- |
| 🌗 | **Color schemes** | One scheme for the whole desktop: it dresses GTK (2/3/4, libadwaita **and GNOME Shell's overview**) and Qt alike, and its background decides light or dark. Any installed KDE color scheme can be chosen, and Kvantum's themes are taken over as schemes of your own. |
| 🧪 | **Custom schemes** | Design your own from four colors (background, content, header bars, text), with **opacity** and **blur**: backgrounds become translucent while text stays solid: windows, menus, dropdowns and tooltips in GTK and Qt apps, and the top bar, menus, dock, popups and app grid in GNOME Shell. |
| 🎨 | **Accent color** | GNOME's own accents or any color, used everywhere: GTK CSS, libadwaita, GSettings, Qt palettes and KDE color schemes. |
| 🖼️ | **Wallpaper** | The desktop and lock screen pictures, from installed backgrounds or your own, kept safe with the extension. |
| 🔐 | **Login screen** | Gives GDM your color scheme, interface font, icons, cursor and accent, with the administrator password, or once and for all. |
| 📁 | **Folder colors** | Folders take the accent color in any SVG icon theme, through a small derived theme. |
| 🦊 | **Firefox** | The scheme and the accent in Firefox's tabs, toolbars, address bar, menus and sidebar, and in its own pages (settings, add-ons, new tab), in every profile, Flatpak and Snap included. In a translucent scheme its header bar, sidebar and menus let the desktop show through; web pages keep their own colors. Firefox is reopened with every window and tab it had, if you allow it. |
| 🌐 | **Chromium** | A generated browser theme colors the frame, toolbar, tabs, address bar and new tab page. The native Chromium launcher loads the current theme, including when the browser was closed during a scheme change. If open, it is reopened with its normal windows and tabs when app reopening is enabled. Chromium cannot restore private windows. |
| 🎥 | **OBS Studio** | A Yami variant applies the scheme and accent to OBS's interface. Once selected, colors reload when the scheme changes; OBS must be closed or reopened for the initial selection and to switch between light and dark icons. |
| 💻 | **Visual Studio Code** | Applies the scheme and accent to the workbench, editor, terminal and syntax highlighting live, keeping the selected theme and existing color overrides. |
| 💎 | **Obsidian** | A CSS snippet applies the scheme and accent to registered vaults while keeping their selected themes and other snippets. Enabled snippets update when the scheme changes. |
| 🤖 | **ChatGPT Desktop** | The light or dark scheme sets its surface and text colors; the accent follows your desktop. The app reloads to show the new look. |
| 🖱️ | **Icons and cursors** | One icon theme (its light or dark member follows the scheme) and one cursor for every app, Qt and Flatpak included. |
| 🔤 | **Fonts** | Interface, document, monospace and title fonts, scaling, smoothing, hinting, and terminal fonts for **kitty**, **foot** and **Ghostty**. |
| 💬 | **Dialogs** | Whether GNOME or KDE draws file dialogs for apps that ask the desktop for them. |
| 🪟 | **Window borders** | Border colors and gradients for [Tile My GNOME](https://github.com/augvic/tile-my-gnome). |
| ▔ | **Top bar** | GNOME's top bar floating clear of the screen's edges, with rounded corners and your own height, or as floating islands: a background only behind Activities, the clock and the status icons, blurred like the rest. |
| 🌫️ | **Blur** | Its own blur, in place of Blur my Shell: wherever a translucent scheme lets the desktop show through (app windows and their menus, dropdowns and tooltips, the top bar, menus, docks, dialogs, popups and app grid), smooth at any strength and redrawn whole as what is behind it moves. Dialogs libadwaita draws inside their window, where nothing can be blurred, stay solid. |
| ⚡ | **Quick switch** | A shortcut (Super+Alt+P by default) shows your profiles like Alt+Tab. Switching fades the screen to black, applies, reopens the apps that need it where they were, and fades back onto the finished look. |
| 💾 | **Profiles and backups** | Save, load, import and export complete looks; restore any backup. |
| 🌍 | **Translations** | English, Portuguese (Brazil and Portugal), Spanish, French, Italian and Russian, following the system or picked in the settings. |

## 🧠 How it stays coherent

You make the simple choices; Theme My GNOME makes the technical ones:

- **GTK** keeps Adwaita and only changes its colors (through adw-gtk3 for GTK 3 apps when installed), so no third-party theme can break apps.
- **Qt** gets Theme My GNOME's own Qt library, built for the Qt 5 and 6 installed: a platform theme with the scheme's palette, fonts and icons, a flat style drawn as GNOME's own apps are (see-through in translucent schemes), and a GNOME-like title bar on Wayland. Open Qt apps change with the look; Kvantum, qt5ct and qt6ct are not needed.
- **KDE color schemes** are rebuilt complete, so nothing renders white on white, with your accent on top.
- **Apps that only show a new look when they start again** (libadwaita, GTK 4 and Qt apps, and Firefox, which restores its session) are reopened where they were, if you allow it; GNOME Software and apps in the background come back as they ran.
- **The heavy work** (files, caches, the administrator password) runs in a separate worker process, so GNOME Shell never stalls.

### Reopen an app with a custom launcher

Go to **Settings → App restart rules** and add a rule. Enter the app's desktop ID (such as `chatgpt.desktop`), the absolute path of its running executable or script, or both. Enter the command that should reopen it after the theme is applied. Use quotes around paths or arguments with spaces. If the app already has an automatic restart, the rule supplies its launch command.

A rule only runs when it finds the app's window or process. For apps and scripts that should also come back without a window, enable **Restart when running without a window** and use a command that starts them in the background.

For a ChatGPT Desktop wrapper such as Gepeto Model Picker, enter `chatgpt.desktop` as the app ID and the absolute path to `run-model-picker.sh` as the launch command. The wrapper replaces itself with Node.js, so to also stop the old picker when relaunching, enter the absolute path to `gepeto-model-picker/index.mjs` as the process path. Leave the background option off if the wrapper opens a window.

## 🖥️ Supported desktop

GNOME Shell 51, on Wayland or X11, with GDM as the login screen.

<details>
<summary><b>Everything Theme My GNOME writes</b></summary>

| Target | Files and settings |
| --- | --- |
| GSettings | `org.gnome.desktop.interface` (color scheme, accent, icons, cursor, fonts, scaling), wallpaper and lock screen |
| GTK 2 | `~/.gtkrc-2.0` |
| GTK 3 | `~/.config/gtk-3.0/settings.ini`, `gtk.css` |
| GTK 4 / libadwaita | `~/.config/gtk-4.0/settings.ini`, `gtk.css`, `gtk-dark.css` |
| Qt 5 / Qt 6 | `~/.config/theme-my-gnome/qt.conf`, read by Theme My GNOME's Qt library, built into `~/.local/share/theme-my-gnome/qt/` |
| KDE apps | `~/.config/kdeglobals`, a generated `~/.local/share/color-schemes/ThemeMyGnome-*.colors` |
| Cursor fallback | `~/.icons/default/index.theme` |
| Session | `~/.config/environment.d/90-theme-my-gnome.conf` |
| Fonts | `~/.config/fontconfig/conf.d/50-theme-my-gnome.conf` |
| Portals | `~/.config/xdg-desktop-portal/portals.conf` |
| Terminals | a marked block in kitty, foot and Ghostty configs |
| Firefox | a marked block in each profile's `chrome/userChrome.css`, `chrome/userContent.css` and `user.js` |
| Chromium | a generated unpacked theme and launcher in `~/.local/share/theme-my-gnome/`, and a user desktop entry in `~/.local/share/applications/` |
| OBS Studio | a generated variant and appearance settings in each native or Flatpak OBS configuration |
| Visual Studio Code | marked blocks in workbench, syntax and semantic color customizations in user and profile settings |
| Obsidian | a marked CSS snippet and `appearance.json` in each registered vault's configuration folder |
| ChatGPT Desktop | its appearance settings, written through the bundled Codex app-server |
| GNOME Shell | a stylesheet laid over the Shell's own theme, and its blur |
| Window borders | Tile My GNOME's settings |
| Login screen | through `theme-my-gnome-login-screen` and `pkexec`: `/etc/dconf/db/gdm.d/90-theme-my-gnome`, GNOME Shell's theme rebuilt in the scheme's colors, user-only icons, cursors and fonts copied where GDM reads them |

</details>

## 📦 Install

Download `theme-my-gnome@augvic.shell-extension.zip` from the [releases page](../../releases) and install it:

```bash
gnome-extensions install --force theme-my-gnome@augvic.shell-extension.zip
```

Log out and back in, enable it in **Extensions**, and open its preferences. On first start it offers the add-ons it
can do more with (adw-gtk3, Tile My GNOME) that your distribution provides. Kvantum's color schemes become
your own the first time it starts, so Kvantum, qt5ct and qt6ct can be removed.

## 🛠️ Build from source

You need Node.js (for TypeScript), `gjs`, `glib-compile-schemas`, `gettext` and `zip`. The extension builds its Qt
library itself, when it applies a look and again after a Qt update: that needs CMake, a C++ compiler and Qt's
development files (on Arch they come with `qt6-base` and `qt5-base`).

```bash
make install    # build and install into ~/.local/share/gnome-shell/extensions
make test       # build and run the tests with gjs
make pack       # dist/theme-my-gnome@augvic.shell-extension.zip
make po         # refresh the translations from the sources
```

## 🏗️ Architecture

Theme My GNOME is built with **[Fractal Component Architecture](fractal-component-architecture)** (included as a
submodule): the directory tree *is* the component tree. Every component is a folder whose `index.ts` holds it, branches
only re-export their children, and three composition roots build and wire everything.

```
theme_my_gnome/
├── extension.ts         composition root inside GNOME Shell
├── prefs.ts             composition root of the preferences window
├── worker.ts            composition root of the worker, a gjs process for the heavy work
├── composition/         what the worker and the preferences window build alike
├── models/              appearances, schemes, profiles, backups, reports
├── palette/             color math, schemes for GTK, Qt and KDE, accents, blur
├── serialization/       profile and color scheme files
├── catalog/             what is installed: themes, icons, cursors, schemes, fonts, wallpapers, portals, add-ons
├── synchronization/     from the simple choices to every toolkit's settings
├── backends/            one target each: GNOME settings, GTK, Qt, KDE, fonts, portals, Shell, login screen…
├── actions/             apply, back up and restore, profiles, schemes, reopen apps, migration, add-ons
├── environment/         files, settings, processes, D-Bus, the worker
├── shell_environment/   what only exists in GNOME Shell: windows, launching apps, styles, blur
├── ui/                  inside GNOME Shell: quick switcher, dark transition, reopen prompt, D-Bus service
├── preferences_window/  the preferences window and its pages
├── translation/         gettext, for every runtime
├── qt_theme/            the Qt library (C++): platform theme, flat style, Wayland title bar
└── schemas/ po/ icons/
```

## 🧪 Development

`tests/run.js` runs with plain gjs against a fake system in `tests/fixtures/system/`. Many results are compared with
`tests/fixtures/parity.json`, the output of Chameleon's original implementation, frozen when the port was made.

## 🚀 Releases

Pushing a tag `vX.Y.Z` that matches `version-name` in `theme_my_gnome/metadata.json` builds, tests and publishes the
packed extension ([`.github/workflows/release.yml`](.github/workflows/release.yml)).

## 📄 License

Theme My GNOME is released under the [MIT License](LICENSE). The [Fractal Component Architecture](fractal-component-architecture)
guide included as a submodule has its own license (CC BY 4.0).
