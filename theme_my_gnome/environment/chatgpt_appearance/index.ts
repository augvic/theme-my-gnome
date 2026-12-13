import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { chatGptTheme } from '../../serialization/chatgpt_theme/index.js';

const THEME_KEYS = ['appearanceTheme', 'appearanceLightChromeTheme', 'appearanceDarkChromeTheme'] as const;
type DesktopConfig = { desktop?: Record<string, unknown> };
type Request = (id: number, method: string, params: object) => Promise<Record<string, unknown>>;

async function withConfig<Result>(operation: (request: Request) => Promise<Result>): Promise<Result | null> {
    const desktop = GLib.find_program_in_path('chatgpt');
    if (desktop === null)
        return null;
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
        return await operation((id, method, params) => {
            send({ id, method, params });
            return receive(id);
        });
    } finally {
        if (!cancellable.is_cancelled())
            GLib.source_remove(timer);
        input.close(null);
        process.force_exit();
    }
}

/** Save only the keys this integration changes, from the writable user layer. */
export function captureChatGptAppearance(): Promise<Record<string, string> | null> {
    return withConfig(async request => {
        const reply = await request(2, 'config/read', { includeLayers: true });
        const layers = reply.layers as { name: { type: string; profile?: string | null }; config: DesktopConfig }[] | undefined;
        if (!Array.isArray(layers))
            throw new Error('ChatGPT did not report its configuration layers');
        const user = layers.find(layer => layer.name.type === 'user' && !layer.name.profile);
        if (!user)
            throw new Error('ChatGPT did not report its user configuration');
        const desktop = user.config.desktop;
        return Object.fromEntries(THEME_KEYS.map(key => [key, JSON.stringify(desktop?.[key] ?? null)]));
    });
}

export async function restoreChatGptAppearance(settings: Readonly<Record<string, string>>): Promise<void> {
    const restored = await withConfig(async request => {
        const edits = THEME_KEYS.filter(key => key in settings).map(key => ({
            keyPath: `desktop.${key}`, value: JSON.parse(settings[key]!), mergeStrategy: 'replace',
        }));
        const reply = await request(2, 'config/batchWrite', { edits });
        return reply.status === 'ok';
    });
    if (!restored)
        throw new Error('ChatGPT did not restore the theme settings');
}

/** Use Codex's config writer so unrelated settings and TOML comments survive. */
export async function applyChatGptAppearance(...args: Parameters<typeof chatGptTheme>): Promise<boolean> {
    return await withConfig(async request => {
        const config = (await request(2, 'config/read', { includeLayers: false })).config as DesktopConfig | undefined;
        const { variant, theme } = chatGptTheme(...args);
        const key = variant === 'dark' ? 'appearanceDarkChromeTheme' : 'appearanceLightChromeTheme';
        const previous = config?.desktop?.[key];
        const value = {
            contrast: theme.contrast, fonts: {}, opaqueWindows: theme.opaqueWindows, semanticColors: theme.semanticColors,
            ...(previous && typeof previous === 'object' ? previous : {}),
            accent: theme.accent, accentSource: theme.accentSource, ink: theme.ink, surface: theme.surface,
        };
        const reply = await request(3, 'config/batchWrite', { edits: [
            { keyPath: `desktop.${key}`, value, mergeStrategy: 'upsert' },
            { keyPath: 'desktop.appearanceTheme', value: variant, mergeStrategy: 'upsert' },
        ] });
        if (reply.status !== 'ok')
            throw new Error('ChatGPT did not accept the theme settings');
        return true;
    }) ?? false;
}
