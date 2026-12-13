import GLib from 'gi://GLib';

import type { Backend } from '../../backends/index.js';
import type { Configuration } from '../../configuration/index.js';
import type { FileSystem } from '../../environment/index.js';
import { BackupEntry } from '../../models/index.js';
import type { BackupHistory } from '../backup_history/index.js';

interface FileRecord {
    path: string;
    existed: boolean;
    stored: string;
}

/** Takes an automatic snapshot before a look is applied. */
export class CreateBackup {
    constructor(
        private readonly configuration: Configuration,
        private readonly backends: readonly Backend[],
        private readonly fileSystem: FileSystem,
        private readonly history: BackupHistory,
    ) {}

    execute(label: string, extraSettings: Record<string, Record<string, string>> = {}): BackupEntry {
        const now = GLib.DateTime.new_now_local();
        const timestamp = now.format('%Y%m%d-%H%M%S-%f');
        const createdAt = now.format_iso8601();
        if (timestamp === null || createdAt === null)
            throw new Error('Could not format the backup date.');
        const base = `${this.configuration.backupsDirectory}/`;
        let identifier = timestamp;
        while (this.fileSystem.exists(base + identifier))
            identifier = `${timestamp}-${GLib.uuid_string_random()}`;
        const directory = base + identifier;
        this.fileSystem.makeDirectories(`${directory}/files`);
        try {
            const manifest = {
                identifier,
                created_at: createdAt,
                label,
                automatic: true,
                files: this.copyFiles(`${directory}/files`),
                settings: {
                    ...Object.fromEntries(this.backends.filter(backend => backend.isAvailable()).map(backend => [backend.key, backend.snapshotSettings()])),
                    ...extraSettings,
                },
            };
            this.fileSystem.writeText(`${directory}/manifest.json`, JSON.stringify(manifest, null, 2));
        } catch (error) {
            this.fileSystem.removeTree(directory);
            throw error;
        }
        this.history.prune(identifier);
        return new BackupEntry(identifier, createdAt, label, directory);
    }

    copyFiles(destination: string): FileRecord[] {
        const records: FileRecord[] = [];
        const seen = new Set<string>();
        for (const backend of this.backends) {
            for (const path of backend.managedFiles()) {
                if (seen.has(path))
                    continue;
                seen.add(path);
                const stored = String(records.length).padStart(4, '0');
                const existed = this.fileSystem.isFile(path);
                if (existed)
                    this.fileSystem.copy(path, `${destination}/${stored}`);
                records.push({ path, existed, stored });
            }
        }
        return records;
    }
}
