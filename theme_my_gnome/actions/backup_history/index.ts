import GLib from 'gi://GLib';

import type { Configuration } from '../../configuration/index.js';
import type { FileSystem } from '../../environment/index.js';
import { BackupEntry } from '../../models/index.js';

const BACKUPS_KEPT = 10;

export interface BackupManifest {
    readonly files?: { path: string; existed: boolean; stored: string }[];
    readonly settings?: Record<string, Record<string, string>>;
}

interface StoredBackup {
    readonly entry: BackupEntry;
    readonly manifest: BackupManifest;
    readonly automatic: boolean;
    readonly createdAtMicros: number;
}

/** The newest automatic snapshots, with the same retention rules for listing and restoring. */
export class BackupHistory {
    constructor(private readonly configuration: Configuration, private readonly files: FileSystem) {}

    list(): BackupEntry[] {
        return this.current().map(({ entry }) => entry);
    }

    find(identifier: string): BackupManifest | undefined {
        return this.current().find(({ entry }) => entry.identifier === identifier)?.manifest;
    }

    prune(justCreated?: string): void {
        const backups = this.scan();
        // Keep the snapshot taken for the current apply even if the clock moved backwards.
        const newest = backups.find(({ entry, automatic }) => automatic && entry.identifier === justCreated);
        const automatic = backups.filter(backup => backup.automatic && backup !== newest);
        const kept = new Set(newest ? [newest, ...automatic.slice(0, BACKUPS_KEPT - 1)] : automatic.slice(0, BACKUPS_KEPT));
        for (const backup of backups)
            if (!kept.has(backup))
                this.files.removeTree(backup.entry.path);
    }

    private current(): StoredBackup[] {
        return this.scan().filter(backup => backup.automatic).slice(0, BACKUPS_KEPT);
    }

    private scan(): StoredBackup[] {
        const directory = this.configuration.backupsDirectory;
        const backups: StoredBackup[] = [];
        for (const identifier of this.files.list(directory)) {
            const path = `${directory}/${identifier}`;
            let manifest: (BackupManifest & Record<string, unknown>) | null;
            try {
                manifest = JSON.parse(this.files.readText(`${path}/manifest.json`) ?? 'null');
            } catch {
                continue;
            }
            if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest))
                continue;
            const original = identifier === 'original' || manifest['is_original'] === true;
            // Leave unrecognized directories and incomplete copies alone.
            if (!original && !Array.isArray(manifest.files))
                continue;
            const automatic = !original && manifest['automatic'] === true && Array.isArray(manifest.files);
            const createdAt = String(manifest['created_at'] ?? '');
            const date = GLib.DateTime.new_from_iso8601(createdAt, GLib.TimeZone.new_local());
            const createdAtMicros = date ? date.to_unix() * 1_000_000 + date.get_microsecond() : 0;
            const entry = new BackupEntry(identifier, createdAt, String(manifest['label'] ?? ''), path);
            backups.push({ entry, manifest, automatic, createdAtMicros });
        }
        return backups.sort((a, b) => b.createdAtMicros - a.createdAtMicros || b.entry.identifier.localeCompare(a.entry.identifier));
    }
}
