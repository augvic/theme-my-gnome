import type { InstalledExtensions, PackageInstaller, QtThemeBuilder } from '../../environment/index.js';
import type { AddOn } from '../../models/index.js';
import { N_ } from '../../translation/index.js';
import type { GtkThemes } from '../gtk_themes/index.js';

export const TILE_MY_GNOME = 'tile-my-gnome@augvic';

/**
 * The extensions made to go with Theme My GNOME, each released on GitHub: Tile My GNOME takes the window border
 * colors, Tray My GNOME keeps its gap between the top bar's islands and Grid My GNOME floats the dash it blurs.
 */
export const EXTENSION_ADD_ONS: readonly AddOn[] = [
    { key: TILE_MY_GNOME, name: 'Tile My GNOME', kind: 'release' },
    { key: 'tray-my-gnome@augvic', name: 'Tray My GNOME', kind: 'release' },
    { key: 'grid-my-gnome@augvic', name: 'Grid My GNOME', kind: 'release' },
];

/** Where an extension add-on's latest release is: its repository is named after it. */
export function releaseUrl(uuid: string): string {
    return `https://github.com/augvic/${uuid.slice(0, uuid.indexOf('@'))}/releases/latest/download/${uuid}.shell-extension.zip`;
}

/**
 * The add-ons missing that Theme My GNOME could do more with and can install: only those that matter and that the
 * distribution can provide. Blur and the Shell's colors need none; Qt apps need the tools to build its own Qt library,
 * and Qt's development files where they do not come with Qt.
 */
export class AddOns {
    constructor(
        private readonly packageInstaller: PackageInstaller,
        private readonly gtkThemes: GtkThemes,
        private readonly extensions: Pick<InstalledExtensions, 'isInstalled'>,
        private readonly qtThemeBuilder: Pick<QtThemeBuilder, 'installed' | 'missingDevelopment'>,
    ) {}

    missing(): AddOn[] {
        const qtApps = this.qtThemeBuilder.installed().size > 0;
        const qtDevelopment = this.qtThemeBuilder.missingDevelopment();
        const candidates: [AddOn, boolean][] = [
            [{ key: 'fontconfig', name: N_('Fontconfig'), kind: 'package' }, !this.packageInstaller.hasProgram('fc-cache') || !this.packageInstaller.hasProgram('fc-list')],
            [{ key: 'gtk-update-icon-cache', name: N_('GTK icon cache utility'), kind: 'package' }, !this.packageInstaller.hasProgram('gtk-update-icon-cache')],
            [{ key: 'cmake', name: N_('CMake'), kind: 'package' }, qtApps && !this.packageInstaller.hasProgram('cmake')],
            [{ key: 'cxx-compiler', name: N_('C++ compiler'), kind: 'package' }, qtApps && !this.packageInstaller.hasProgram('c++')],
            [{ key: 'qt6-dev', name: N_('Qt 6 development files'), kind: 'package' }, qtDevelopment.includes(6)],
            [{ key: 'qt5-dev', name: N_('Qt 5 development files'), kind: 'package' }, qtDevelopment.includes(5)],
            [{ key: 'adw-gtk3', name: 'adw-gtk3', kind: 'package' }, this.gtkThemes.find('adw-gtk3') === null],
            ...this.extensionStates().map(({ addOn, installed }): [AddOn, boolean] => [addOn, !installed]),
        ];
        return candidates.filter(([addOn, absent]) => absent && (addOn.kind !== 'package' || this.packageInstaller.canInstall(addOn.key))).map(([addOn]) => addOn);
    }

    /** Every extension made to go with Theme My GNOME, and whether it is installed. */
    extensionStates(): { addOn: AddOn; installed: boolean }[] {
        return EXTENSION_ADD_ONS.map(addOn => ({ addOn, installed: this.extensions.isInstalled(addOn.key) }));
    }
}
