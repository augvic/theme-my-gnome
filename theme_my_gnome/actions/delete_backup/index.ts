import type { Configuration } from '../../configuration/index.js';
import type { FileSystem } from '../../environment/index.js';
import { BackupNotFoundError } from '../../errors/index.js';
import { ORIGINAL_IDENTIFIER } from '../create_backup/index.js';

export class DeleteBackup {
    constructor(private readonly configuration: Configuration, private readonly fileSystem: FileSystem) {}

    execute(identifier: string): void {
        if (!identifier || identifier === '.' || identifier === '..' || identifier.includes('/'))
            throw new BackupNotFoundError('Invalid backup identifier.');
        const directory = `${this.configuration.backupsDirectory}/${identifier}`;
        if (!this.fileSystem.isFile(`${directory}/manifest.json`))
            throw new BackupNotFoundError(`Backup '${identifier}' does not exist.`);
        if (identifier === ORIGINAL_IDENTIFIER)
            this.fileSystem.writeText(`${this.configuration.backupsDirectory}/.original-deleted`, 'deleted\n');
        this.fileSystem.removeTree(directory);
    }
}
