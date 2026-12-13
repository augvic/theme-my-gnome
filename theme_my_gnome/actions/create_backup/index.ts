import GLib from 'gi://GLib';

import type { Backend } from '../../backends/index.js';
import type { Configuration } from '../../configuration/index.js';
import type { FileSystem } from '../../environment/index.js';
import { BackupEntry } from '../../models/index.js';

export const ORIGINAL_IDENTIFIER = 'original';
const AUTOMATIC_BACKUPS_KEPT = 15;

interface FileRecord {
    path: string;
    existed: boolean;
    stored: string;
}

/**
 * Keeps a copy of every file and setting the targets change, in the same layout Chameleon used, so its backups can
 * be restored too. Automatic backups (one before each apply) are pruned to the newest ones.
 */
export class CreateBackup {
    constructor(private readonly configuration: Configuration, private readonly backends: readonly Backend[], private readonly fileSystem: FileSystem) {}

    execute(label: string, isOriginal = false, automatic = false, extraSettings: Record<string, Record<string, string>> = {}): BackupEntry {
        const identifier = isOriginal ? ORIGINAL_IDENTIFIER : this.newIdentifier();
        const directory = `${this.configuration.backupsDirectory}/${identifier}`;
        if (this.fileSystem.exists(directory))
            this.fileSystem.removeTree(directory);
        this.fileSystem.makeDirectories(`${directory}/files`);
        const createdAt = GLib.DateTime.new_now_local().format('%Y-%m-%dT%H:%M:%S') ?? '';
        const manifest = {
            identifier,
            created_at: createdAt,
            label,
            is_original: isOriginal,
            automatic,
            files: this.copyFiles(`${directory}/files`),
            settings: {
                ...Object.fromEntries(this.backends.filter(backend => backend.isAvailable()).map(backend => [backend.key, backend.snapshotSettings()])),
                ...extraSettings,
            },
        };
        this.fileSystem.writeText(`${directory}/manifest.json`, JSON.stringify(manifest, null, 2));
        if (automatic)
            this.pruneAutomatic();
        return new BackupEntry(identifier, createdAt, label, isOriginal, directory);
    }

    newIdentifier(): string {
        const now = GLib.DateTime.new_now_local();
        return `${now.format('%Y%m%d-%H%M%S-')}${String(GLib.get_monotonic_time() % 1_000_000).padStart(6, '0')}`;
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

    pruneAutomatic(): void {
        const directory = this.configuration.backupsDirectory;
        const automatic = [...this.fileSystem.list(directory)].sort().filter(name => {
            if (name === ORIGINAL_IDENTIFIER)
                return false;
            try {
                const manifest = JSON.parse(this.fileSystem.readText(`${directory}/${name}/manifest.json`) ?? 'null');
                return manifest?.automatic === true && manifest.is_original !== true;
            } catch {
                return false;
            }
        });
        for (const name of automatic.slice(0, Math.max(0, automatic.length - AUTOMATIC_BACKUPS_KEPT)))
            this.fileSystem.removeTree(`${directory}/${name}`);
    }
}
