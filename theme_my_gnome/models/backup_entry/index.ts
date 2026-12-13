/** A saved copy of the configuration, restorable as a whole. */
export class BackupEntry {
    constructor(readonly identifier: string, readonly createdAt: string, readonly label: string, readonly path: string) {}
}
