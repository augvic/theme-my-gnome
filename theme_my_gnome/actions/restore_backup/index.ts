import type { Backend } from '../../backends/index.js';
import type { Configuration } from '../../configuration/index.js';
import type { FileSystem } from '../../environment/index.js';
import { BackupNotFoundError } from '../../errors/index.js';
import { BackendResult } from '../../models/index.js';
import type { Logger } from '../../logger/index.js';

interface BackupManifest {
    readonly files?: { path: string; existed: boolean; stored: string }[];
    readonly settings?: Record<string, Record<string, string>>;
}

/** Puts back every file and setting a backup kept; files that did not exist then are removed. */
export class RestoreBackup {
    constructor(
        private readonly configuration: Configuration,
        private readonly backends: readonly Backend[],
        private readonly fileSystem: FileSystem,
        private readonly logger: Logger,
    ) {}

    read(identifier: string): BackupManifest {
        if (!identifier || identifier === '.' || identifier === '..' || identifier.includes('/'))
            throw new BackupNotFoundError('Invalid backup identifier.');
        const directory = `${this.configuration.backupsDirectory}/${identifier}`;
        const text = this.fileSystem.readText(`${directory}/manifest.json`);
        if (text === null)
            throw new BackupNotFoundError(`Backup '${identifier}' does not exist.`);
        return JSON.parse(text) as BackupManifest;
    }

    execute(identifier: string, skipping: ReadonlySet<string> = new Set()): { failures: BackendResult[]; settings: Record<string, Record<string, string>> } {
        const manifest = this.read(identifier);
        const directory = `${this.configuration.backupsDirectory}/${identifier}`;
        const failures: BackendResult[] = [];
        for (const record of manifest.files ?? []) {
            try {
                if (record.existed === true)
                    this.fileSystem.copy(`${directory}/files/${record.stored}`, record.path);
                else if (this.fileSystem.isFile(record.path))
                    this.fileSystem.removeTree(record.path);
            } catch (error) {
                this.logger.error(`Could not restore ${record.path}`, error);
                failures.push(new BackendResult('file', record.path, false, String(error)));
            }
        }
        const settings = manifest.settings ?? {};
        for (const backend of this.backends) {
            if (skipping.has(backend.key))
                continue;
            const savedKey = [backend.key, ...backend.legacyKeys ?? []].find(key => key in settings);
            if (savedKey === undefined)
                continue;
            if (!backend.isAvailable()) {
                if (Object.keys(settings[savedKey]!).length > 0)
                    failures.push(new BackendResult(backend.key, backend.label, false, 'Settings are unavailable.'));
                continue;
            }
            try {
                backend.restoreSettings(settings[savedKey]!);
            } catch (error) {
                this.logger.error(`Could not restore the settings of ${backend.key}`, error);
                failures.push(new BackendResult(backend.key, backend.label, false, String(error)));
            }
        }
        return { failures, settings };
    }
}
