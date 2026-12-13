import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { chatGptTheme } from '../../serialization/chatgpt_theme/index.js';

/** Use Codex's config writer so unrelated settings and TOML comments survive. */
export async function applyChatGptAppearance(...args: Parameters<typeof chatGptTheme>): Promise<boolean> {
    const desktop = GLib.find_program_in_path('chatgpt');
    if (desktop === null)
        return false;
    // The Linux package ships Codex alongside its launcher.
    const launcher = Gio.File.new_for_path(desktop).query_info('standard::symlink-target', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
    const target = launcher.get_symlink_target();
    const directory = target === null ? GLib.path_get_dirname(desktop)
        : GLib.path_get_dirname(GLib.canonicalize_filename(target, GLib.path_get_dirname(desktop)));
    const bundled = GLib.build_filenamev([directory, 'resources', 'codex']);
    const codex = GLib.file_test(bundled, GLib.FileTest.IS_EXECUTABLE) ? bundled : GLib.find_program_in_path('codex');
    if (codex === null)
        throw new Error('Could not find the ChatGPT configuration writer');

    const process = Gio.Subprocess.new([codex, 'app-server', '--listen', 'stdio://'],
        Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
    const input = process.get_stdin_pipe()!;
    const output = new Gio.DataInputStream({ base_stream: process.get_stdout_pipe()! });
    const cancellable = new Gio.Cancellable();
    const timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 5000, () => {
        cancellable.cancel();
        return GLib.SOURCE_REMOVE;
    });
    const send = (message: object) => input.write_all(new TextEncoder().encode(`${JSON.stringify(message)}\n`), cancellable);
    const receive = async (id: number): Promise<Record<string, unknown>> => {
        while (true) {
            const line = await new Promise<string | null>((resolve, reject) => {
                output.read_line_async(GLib.PRIORITY_DEFAULT, cancellable, (_source, result) => {
                    try { resolve(output.read_line_finish_utf8(result)[0]); } catch (error) { reject(error); }
                });
            });
            if (line === null)
                throw new Error('The ChatGPT configuration writer closed before replying');
            const reply = JSON.parse(line) as { id?: number; error?: { message: string }; result?: Record<string, unknown> };
            if (reply.id !== id)
                continue;
            if (reply.error || !reply.result)
                throw new Error(reply.error?.message ?? 'Missing ChatGPT configuration reply');
            return reply.result;
        }
    };
    try {
        send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'theme-my-gnome', version: '1' } } });
        await receive(1);
        send({ method: 'initialized' });
        send({ id: 2, method: 'config/read', params: { includeLayers: false } });
        const config = (await receive(2)).config as { desktop?: Record<string, unknown> } | undefined;
        const { variant, theme } = chatGptTheme(...args);
        const key = variant === 'dark' ? 'appearanceDarkChromeTheme' : 'appearanceLightChromeTheme';
        const previous = config?.desktop?.[key];
        const value = {
            contrast: theme.contrast, fonts: {}, opaqueWindows: theme.opaqueWindows, semanticColors: theme.semanticColors,
            ...(previous && typeof previous === 'object' ? previous : {}),
            accent: theme.accent, accentSource: theme.accentSource, ink: theme.ink, surface: theme.surface,
        };
        send({ id: 3, method: 'config/batchWrite', params: { edits: [
            { keyPath: `desktop.${key}`, value, mergeStrategy: 'upsert' },
            { keyPath: 'desktop.appearanceTheme', value: variant, mergeStrategy: 'upsert' },
        ] } });
        const reply = await receive(3);
        if (reply.status !== 'ok')
            throw new Error('ChatGPT did not accept the theme settings');
        return true;
    } finally {
        if (!cancellable.is_cancelled())
            GLib.source_remove(timer);
        input.close(null);
        process.force_exit();
    }
}
