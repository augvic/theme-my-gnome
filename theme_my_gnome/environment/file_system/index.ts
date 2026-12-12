import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const decoder = new TextDecoder();
const encoder = new TextEncoder();

/** Files and folders through Gio: the one place that touches the disk, so the rest reads as plain logic. */
export class FileSystem {
    isDirectory(path: string): boolean {
        return GLib.file_test(path, GLib.FileTest.IS_DIR);
    }

    isFile(path: string): boolean {
        return GLib.file_test(path, GLib.FileTest.IS_REGULAR);
    }

    exists(path: string): boolean {
        return GLib.file_test(path, GLib.FileTest.EXISTS);
    }

    isSymlink(path: string): boolean {
        return GLib.file_test(path, GLib.FileTest.IS_SYMLINK);
    }

    /** The names in a folder, in no particular order; none when it cannot be read. */
    list(directory: string): string[] {
        let enumerator: Gio.FileEnumerator;
        try {
            enumerator = Gio.File.new_for_path(directory).enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
        } catch {
            return [];
        }
        const names: string[] = [];
        for (let info = enumerator.next_file(null); info !== null; info = enumerator.next_file(null))
            names.push(info.get_name());
        enumerator.close(null);
        return names;
    }

    readBytes(path: string): Uint8Array | null {
        try {
            const [ok, contents] = GLib.file_get_contents(path);
            return ok ? contents : null;
        } catch {
            return null;
        }
    }

    readText(path: string): string | null {
        const bytes = this.readBytes(path);
        return bytes === null ? null : decoder.decode(bytes);
    }

    /** Replaces the file all at once (a reader never sees half of it), creating its folder first. */
    writeText(path: string, text: string): void {
        this.makeDirectories(GLib.path_get_dirname(path));
        const file = Gio.File.new_for_path(path);
        // GJS hands Gio no buffer at all for empty contents, which replace_contents refuses.
        if (!text) {
            file.replace(null, false, Gio.FileCreateFlags.NONE, null).close(null);
            return;
        }
        file.replace_contents(encoder.encode(text), null, false, Gio.FileCreateFlags.NONE, null);
    }

    makeDirectories(path: string): void {
        GLib.mkdir_with_parents(path, 0o755);
    }

    /** The user id owning the entry, or null when it is gone. */
    owner(path: string): number | null {
        try {
            return Gio.File.new_for_path(path).query_info('unix::uid', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null).get_attribute_uint32('unix::uid');
        } catch {
            return null;
        }
    }

    /** Where a symbolic link points, or null when it is none or cannot be read. */
    linkTarget(path: string): string | null {
        try {
            return Gio.File.new_for_path(path).query_info('standard::symlink-target', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null).get_symlink_target();
        } catch {
            return null;
        }
    }

    /** Copies a file, keeping its permissions and times. */
    copy(source: string, target: string): void {
        this.makeDirectories(GLib.path_get_dirname(target));
        Gio.File.new_for_path(source).copy(Gio.File.new_for_path(target), Gio.FileCopyFlags.OVERWRITE | Gio.FileCopyFlags.ALL_METADATA, null, null);
    }

    /** Moves an entry within one filesystem, all at once. */
    rename(source: string, target: string): void {
        Gio.File.new_for_path(source).move(Gio.File.new_for_path(target), Gio.FileCopyFlags.NONE, null, null);
    }

    /** A new empty folder with a unique name, made from a template ending in XXXXXX. */
    makeTemporaryDirectory(template: string): string {
        this.makeDirectories(GLib.path_get_dirname(template));
        for (let attempt = 0; attempt < 100; attempt++) {
            const path = template.replace('XXXXXX', GLib.uuid_string_random().slice(0, 8));
            try {
                Gio.File.new_for_path(path).make_directory(null);
                return path;
            } catch {
                continue;
            }
        }
        throw new Error(`Could not create a folder like ${template}`);
    }

    /** Deletes a folder and everything in it, without following links out of it. */
    removeTree(path: string): void {
        const file = Gio.File.new_for_path(path);
        const type = file.query_file_type(Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
        if (type === Gio.FileType.DIRECTORY)
            for (const name of this.list(path))
                this.removeTree(`${path}/${name}`);
        if (type !== Gio.FileType.UNKNOWN)
            file.delete(null);
    }

    /** Seconds since the epoch the entry last changed, or null when it is gone. */
    modified(path: string): number | null {
        try {
            const info = Gio.File.new_for_path(path).query_info('time::modified', Gio.FileQueryInfoFlags.NONE, null);
            return info.get_attribute_uint64('time::modified');
        } catch {
            return null;
        }
    }

    /** The path with every symbolic link along it followed. */
    realPath(path: string): string {
        let current = GLib.canonicalize_filename(path, null);
        for (let hops = 0; hops < 40 && this.isSymlink(current); hops++) {
            const target = GLib.file_read_link(current);
            current = GLib.canonicalize_filename(target, GLib.path_get_dirname(current));
        }
        const parent = GLib.path_get_dirname(current);
        return parent === current ? current : GLib.build_filenamev([parent === '/' ? '/' : this.realPath(parent), GLib.path_get_basename(current)]);
    }
}
