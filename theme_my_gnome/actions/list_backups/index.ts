import type { Configuration } from '../../configuration/index.js';
import type { FileSystem } from '../../environment/index.js';
import { BackupEntry } from '../../models/index.js';

/** The backups kept, the original first, then from the oldest. */
export class ListBackups {
    constructor(private readonly configuration: Configuration, private readonly fileSystem: FileSystem) {}

    execute(): BackupEntry[] {
        const directory = this.configuration.backupsDirectory;
        const entries: BackupEntry[] = [];
        for (const name of this.fileSystem.list(directory)) {
            let manifest: unknown;
            try {
                manifest = JSON.parse(this.fileSystem.readText(`${directory}/${name}/manifest.json`) ?? '');
            } catch {
                continue;
            }
            if (typeof manifest !== 'object' || manifest === null || Array.isArray(manifest))
                continue;
            const data = manifest as Record<string, unknown>;
            entries.push(new BackupEntry(name, String(data['created_at'] ?? ''), String(data['label'] ?? ''), data['is_original'] === true, `${directory}/${name}`));
        }
        return entries.sort((a, b) => Number(!a.isOriginal) - Number(!b.isOriginal) || (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
    }

    hasRecordedOriginal(): boolean {
        return this.fileSystem.isFile(`${this.configuration.backupsDirectory}/.original-deleted`)
            || this.execute().some(entry => entry.isOriginal);
    }
}
