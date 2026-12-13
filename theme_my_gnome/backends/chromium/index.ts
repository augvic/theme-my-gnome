import type { Configuration } from '../../configuration/index.js';
import type { FileSystem } from '../../environment/index.js';
import type { Appearance, ToolkitChoices } from '../../models/index.js';
import type { ColorMath, CustomSchemeBuilder } from '../../palette/index.js';
import type { Backend } from '../backend/index.js';
import { ChromiumLauncher } from './chromium_launcher/index.js';

/** Generates an unpacked Chromium theme and a launcher that loads it whenever the browser starts. */
export class Chromium implements Backend {
    readonly key = 'chromium';
    readonly label = 'Chromium';
    readonly description = 'An unpacked Chromium theme and desktop launcher in the current color scheme.';
    readonly manifest: string;
    private readonly roots: string[];
    readonly launcher: ChromiumLauncher;

    constructor(configuration: Configuration, private readonly math: ColorMath,
        private readonly builder: CustomSchemeBuilder, private readonly files: FileSystem) {
        this.manifest = configuration.join(configuration.applicationData, 'chromium-theme', 'manifest.json');
        this.launcher = new ChromiumLauncher(configuration, files);
        this.roots = [configuration.join(configuration.configHome, 'chromium'),
            configuration.join(configuration.home, '.var', 'app', 'org.chromium.Chromium', 'config', 'chromium'),
            configuration.join(configuration.home, 'snap', 'chromium', 'common', 'chromium')];
    }

    isAvailable(): boolean { return this.roots.some(root => this.files.isDirectory(root)); }
    managedFiles(): string[] { return [this.manifest, ...this.launcher.managedFiles()]; }
    snapshotSettings(): Record<string, string> { return {}; }
    restoreSettings(): void {}

    apply(appearance: Appearance, toolkits: ToolkitChoices): void {
        const scheme = toolkits.palette;
        if (scheme === null || !this.isAvailable())
            return;
        const rgb = (color: string): number[] => [...this.math.toRgb(color)];
        const headerText = rgb(this.builder.headerText(scheme));
        const text = rgb(scheme.text);
        const header = rgb(scheme.header);
        const colors = {
            frame: header, frame_inactive: rgb(scheme.background),
            toolbar: header, toolbar_text: headerText, toolbar_button_icon: headerText,
            tab_text: headerText, tab_background_text: headerText, bookmark_text: headerText,
            omnibox_background: rgb(scheme.surface), omnibox_text: text,
            ntp_background: rgb(scheme.background), ntp_text: text, ntp_link: rgb(appearance.colors.accent),
        };
        this.files.writeText(this.manifest, `${JSON.stringify({ manifest_version: 3, name: 'Theme My GNOME', version: '1.0', theme: { colors } }, null, 2)}\n`);
        this.launcher.apply(this.manifest.slice(0, this.manifest.lastIndexOf('/')));
    }
}
