import type { Backend } from '../../backends/index.js';
import { SafeError } from '../../errors/index.js';
import type { Logger } from '../../logger/index.js';
import { ApplyReport, BackendResult, ToolkitChoices } from '../../models/index.js';
import type { Appearance, Appearances } from '../../models/index.js';
import type { Synchronization } from '../../synchronization/index.js';
import type { CreateBackup } from '../create_backup/index.js';
import type { ListBackups } from '../list_backups/index.js';
import type { FolderThemeBuilder } from './folder_theme_builder/index.js';

/**
 * Applies a look with every available target: the original configuration is kept first (once), a backup is taken
 * before each apply, folders take the accent color, and each target's outcome is reported on its own.
 */
export class ApplyAppearance {
    constructor(
        private readonly backends: readonly Backend[],
        private readonly synchronization: Synchronization,
        private readonly folderThemeBuilder: FolderThemeBuilder,
        private readonly createBackup: CreateBackup,
        private readonly listBackups: ListBackups,
        private readonly appearances: Appearances,
        private readonly logger: Logger,
    ) {}

    backup(appearance: Appearance, extraSettings: Record<string, Record<string, string>> = {}): string {
        if (!this.listBackups.hasRecordedOriginal())
            this.createBackup.execute('Original configuration', true, false, extraSettings);
        return this.createBackup.execute(`Before applying “${appearance.name}”`, false, true, extraSettings).identifier;
    }

    /** Every available target but those whose keys are in skipping. */
    execute(appearance: Appearance, skipping: ReadonlySet<string> = new Set(), backupIdentifier?: string): ApplyReport {
        const report = new ApplyReport();
        report.backupIdentifier = backupIdentifier ?? this.backup(appearance);
        const toolkits = this.prepareFolderColors(appearance, this.synchronization.toolkits(appearance), report);
        const resolved = this.appearances.copy(appearance);
        if (toolkits.gtkIconTheme)
            resolved.icons.theme = toolkits.gtkIconTheme;
        for (const backend of this.backends)
            if (!skipping.has(backend.key) && backend.isAvailable())
                report.results.push(this.applyOne(backend, resolved, toolkits));
        return report;
    }

    /**
     * Folders take the accent color in any icon theme drawn with SVG, in the variant each toolkit uses; themes without
     * SVG folders keep their own.
     */
    prepareFolderColors(appearance: Appearance, toolkits: ToolkitChoices, report: ApplyReport): ToolkitChoices {
        const variants = [...new Set([toolkits.gtkIconTheme, toolkits.qtIconTheme])].filter(Boolean);
        if (variants.length === 0)
            return toolkits;
        const built = new Map<string, string>();
        let problem = '';
        for (const variant of variants) {
            try {
                built.set(variant, this.folderThemeBuilder.build(variant, appearance.colors.accent));
            } catch (error) {
                if (!(error instanceof SafeError))
                    throw error;
                built.set(variant, variant);
                problem = error.message;
            }
        }
        report.results.push(new BackendResult('folder_colors', 'Folder colors', true, problem));
        try {
            this.folderThemeBuilder.removeUnused(built.values());
        } catch (error) {
            this.logger.error('Could not remove the folder themes no longer used', error);
        }
        return new ToolkitChoices({
            ...toolkits,
            gtkIconTheme: built.get(toolkits.gtkIconTheme) ?? toolkits.gtkIconTheme,
            qtIconTheme: built.get(toolkits.qtIconTheme) ?? toolkits.qtIconTheme,
        });
    }

    applyOne(backend: Backend, resolved: Appearance, toolkits: ToolkitChoices): BackendResult {
        try {
            backend.apply(resolved, toolkits);
        } catch (error) {
            if (error instanceof SafeError)
                return new BackendResult(backend.key, backend.label, false, error.message);
            this.logger.error(`Applying ${backend.key} failed`, error);
            return new BackendResult(backend.key, backend.label, false, 'Unexpected error. Details were written to the log.');
        }
        return new BackendResult(backend.key, backend.label, true);
    }
}

export { FOLDER_THEME_PREFIX, FolderThemeBuilder } from './folder_theme_builder/index.js';
