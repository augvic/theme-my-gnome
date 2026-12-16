// Dev-level checks of the shell-independent components, run with: make test
import System from 'system';
import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import GLib from 'gi://GLib';

const project = System.programPath.replace(/\/tests\/run\.js$/, '');
const root = `${project}/build/theme_my_gnome`;
const { AccentStylesheet, BorderGradient, ColorMath, CustomSchemeBuilder, QtPaletteBuilder, SvgRecolorer } = await import(`file://${root}/palette/index.js`);
const { Appearances, CustomScheme } = await import(`file://${root}/models/index.js`);
const { AppearanceCodec, CustomSchemeCodec } = await import(`file://${root}/serialization/index.js`);
const { ProfileFormatError } = await import(`file://${root}/errors/index.js`);
const { Configuration } = await import(`file://${root}/configuration/index.js`);
const { FileSystem, IniEditor, XcursorReader } = await import(`file://${root}/environment/index.js`);
const catalogs = await import(`file://${root}/catalog/index.js`);
const { Synchronization } = await import(`file://${root}/synchronization/index.js`);
const backends = await import(`file://${root}/backends/index.js`);
const { ManagedBlock } = await import(`file://${root}/environment/index.js`);
const { JsoncEditor } = await import(`file://${root}/environment/index.js`);
const { FontFormatter } = await import(`file://${root}/formatting/index.js`);
const { ToolkitChoices, DisplayManager } = await import(`file://${root}/models/index.js`);
const { LoginScreenHelper, DisplayManagerDetector } = await import(`file://${root}/environment/index.js`);
const { CommandResult } = await import(`file://${root}/models/index.js`);

let failures = 0;
let passed = 0;
function check(name, condition, detail = '') {
    if (condition) { passed++; return; }
    failures++;
    print(`FAIL ${name} ${detail}`);
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const near = (a, b) => Math.abs(a - b) < 1e-9;
const read = path => new TextDecoder().decode(GLib.file_get_contents(path)[1]);

// Expected results computed by Chameleon (Python), the app this extension is ported from.
const parity = JSON.parse(read(`${project}/tests/fixtures/parity.json`));

// ── ColorMath ────────────────────────────────────────────────────────────
const math = new ColorMath();
for (const [color, expected] of Object.entries(parity.hls))
    check(`hls ${color}`, math.toHls(color).every((value, index) => near(value, expected[index])), `${math.toHls(color)} vs ${expected}`);
for (const [h, l, s, expected] of parity.from_hls)
    check(`from_hls ${h},${l},${s}`, math.fromHls(h, l, s) === expected, `${math.fromHls(h, l, s)} vs ${expected}`);
for (const [a, b, ratio, expected] of parity.mix)
    check(`mix ${a} ${b} ${ratio}`, math.mix(a, b, ratio) === expected, `${math.mix(a, b, ratio)} vs ${expected}`);
for (const [color, expected] of Object.entries(parity.luminance))
    check(`luminance ${color}`, near(math.luminance(color), expected));
for (const [color, expected] of Object.entries(parity.readable))
    check(`readable ${color}`, math.readableForeground(color) === expected);
for (const [color, expected] of Object.entries(parity.nearest))
    check(`nearest accent ${color}`, math.nearestGnomeAccent(color) === expected, `${math.nearestGnomeAccent(color)} vs ${expected}`);
for (const [color, expected] of Object.entries(parity.kde))
    check(`kde ${color}`, math.toKde(color) === expected);
check('normalize drops alpha', math.normalize('#80ABCDEF') === '#abcdef');
check('invalid color', !math.isValid('red'));

// ── BorderGradient ───────────────────────────────────────────────────────
const gradient = new BorderGradient();
for (const [text, expected] of Object.entries(parity.gradients))
    check(`gradient "${text}"`, eq(gradient.parse(text), expected), JSON.stringify(gradient.parse(text)));
for (const [colors, angle, expected] of parity.formats)
    check(`format ${colors}`, gradient.format(colors, angle) === expected, gradient.format(colors, angle));

// ── Appearances and AppearanceCodec ──────────────────────────────────────
const appearances = new Appearances();
const codec = new AppearanceCodec(math, gradient, appearances);
const fresh = appearances.create();
check('roundtrip', appearances.equal(codec.loads(codec.dumps(fresh)), fresh));
const roundedDock = appearances.copy(fresh);
roundedDock.applications.dockRadius = 23;
check('dock corner radius is saved with a profile', codec.loads(codec.dumps(roundedDock)).applications.dockRadius === 23
    && JSON.parse(codec.dumps(roundedDock)).appearance.applications.dock_radius === 23);
const shapedBar = appearances.copy(fresh);
Object.assign(shapedBar.topBar, { floating: true, radius: 18, height: 40, islands: true });
check('the top bar is saved with a profile, and left out while GNOME draws it', appearances.equal(codec.loads(codec.dumps(shapedBar)), shapedBar)
    && JSON.parse(codec.dumps(shapedBar)).appearance.top_bar.height === 40 && !('top_bar' in JSON.parse(codec.dumps(fresh)).appearance));
check('a top bar taller than allowed is refused', (() => {
    try { codec.loads(codec.dumps(shapedBar).replace('"height": 40', '"height": 400')); return false; } catch { return true; }
})());
const barSettings = { values: {}, isAvailable: () => true, get(key) { return this.values[key] ?? null; }, setRaw(key, value) { this.values[key] = value; return true; } };
new backends.TopBar(barSettings).apply(shapedBar);
check('applying shapes the top bar through the extension\'s settings', eq([barSettings.get('top-bar-floating'), barSettings.get('top-bar-radius'), barSettings.get('top-bar-height'), barSettings.get('top-bar-islands')], ['true', '18', '40', 'true']));
const overviewFirst = appearances.copy(fresh);
overviewFirst.applications.startInOverview = true;
check('starting in the overview is off unless asked, saved with a profile only when on', !fresh.applications.startInOverview
    && codec.loads(codec.dumps(overviewFirst)).applications.startInOverview && JSON.parse(codec.dumps(overviewFirst)).appearance.applications.start_in_overview === true
    && !('start_in_overview' in JSON.parse(codec.dumps(fresh)).appearance.applications));
const appSettings = { values: {}, isAvailable: () => true, get(key) { return this.values[key] ?? null; }, getString() { return null; }, setRaw(key, value) { this.values[key] = value; return true; }, setString(key, value) { this.values[key] = `'${value}'`; return true; } };
new backends.Applications({ hasKey: () => false, get: () => null, setRaw: () => true }, appSettings).apply(overviewFirst);
check('applying tells the extension whether the session starts in the overview', appSettings.get('start-in-overview') === 'true');
check('copies are independent', (() => { const copy = appearances.copy(fresh); copy.fonts.interface.size = 20; return fresh.fonts.interface.size === 11; })());
const legacy = codec.loads(parity.legacy_profile);
check('legacy profile reads like Chameleon', eq(JSON.parse(codec.dumps(legacy)).appearance, parity.legacy_dump.appearance),
    `\n${JSON.stringify(JSON.parse(codec.dumps(legacy)).appearance)}\n${JSON.stringify(parity.legacy_dump.appearance)}`);
check('new profiles carry the new format', JSON.parse(codec.dumps(fresh)).format === 'theme-my-gnome-profile');
for (const [label, text] of [
    ['not json', '{'],
    ['other file', '{"format": "x", "version": 1, "appearance": {}}'],
    ['newer', '{"format": "theme-my-gnome-profile", "version": 9, "appearance": {}}'],
    ['bad color', '{"format": "theme-my-gnome-profile", "version": 1, "appearance": {"colors": {"accent": "red"}}}'],
    ['bad fit', '{"format": "theme-my-gnome-profile", "version": 1, "appearance": {"wallpaper": {"fit": "tiled"}}}'],
    ['huge font', '{"format": "theme-my-gnome-profile", "version": 1, "appearance": {"fonts": {"interface": {"family": "A", "size": 900}}}}'],
    ['bad border', '{"format": "theme-my-gnome-profile", "version": 1, "appearance": {"window_borders": {"focused": ["blue"]}}}'],
    ['bad dock radius', '{"format": "theme-my-gnome-profile", "version": 1, "appearance": {"applications": {"dock_radius": 41}}}'],
])
    try { codec.loads(text); check(`refuse ${label}`, false); } catch (error) { check(`refuse ${label}`, error instanceof ProfileFormatError, String(error)); }

// ── CustomScheme and CustomSchemeCodec ───────────────────────────────────
const schemes = new CustomSchemeCodec(math);
const glass = new CustomScheme('Glass', 'glass', '#10202a', '#162c38', '#0b1820', '#e6f2f5', 80, 50);
check('scheme roundtrip', schemes.loads(schemes.dumps(glass), 'glass').equals(glass));
check('scheme identity', glass.identifier === 'custom:glass' && glass.kdeName === 'Custom-glass' && glass.translucent && near(glass.alpha, 0.8));
const chameleonScheme = '{"format": "chameleon-color-scheme", "version": 1, "name": "Old", "background": "#FFF", "surface": "#eeeeee", "header": "#dddddd", "text": "#111111"}';
const old = schemes.loads(chameleonScheme, 'old');
check('Chameleon schemes stay opaque', old.opacity === 100 && old.blur === 0 && !old.translucent && old.background === '#ffffff');
const wild = schemes.loads(schemes.dumps(glass).replace('"opacity": 80', '"opacity": 5').replace('"blur": 50', '"blur": 300'), 'glass');
check('scheme limits', wild.opacity === 40 && wild.blur === 100);
check('a scheme without an original has none', schemes.loads(schemes.dumps(glass), 'glass').original === null && !schemes.dumps(glass).includes('original'));
const remade = new CustomScheme('Glass', 'glass', '#ffffff', '#fafafa', '#eeeeee', '#111111', 100, 0, glass.values);
const reloaded = schemes.loads(schemes.dumps(remade), 'glass');
check('a scheme keeps what it was made as', reloaded.equals(remade) && reloaded.original.background === '#10202a' && reloaded.original.opacity === 80 && reloaded.original.blur === 50);
check('a damaged original is left out', schemes.loads(schemes.dumps(remade).replace('"#10202a"', '"nope"'), 'glass').original === null);

// ── Palette ──────────────────────────────────────────────────────────────
const builder = new CustomSchemeBuilder(math);
for (const [slug, expected] of Object.entries(parity.schemes)) {
    const scheme = new CustomScheme(...expected.fields);
    check(`${slug} is dark`, builder.isDark(scheme) === expected.dark);
    check(`${slug} header text`, builder.headerText(scheme) === expected.header_text);
    check(`${slug} gtk3 rules`, eq(builder.gtk3Rules(scheme), expected.gtk3), `\n${builder.gtk3Rules(scheme).join('\n')}`);
    check(`${slug} gtk4 rules`, eq(builder.gtk4Rules(scheme), expected.gtk4), `\n${builder.gtk4Rules(scheme).join('\n')}`);
    check(`${slug} kde scheme`, builder.renderKde(builder.kdeSections(scheme)) === expected.kde, `\n${builder.renderKde(builder.kdeSections(scheme))}`);
    // GTK cannot blur behind a dialog inside its window: translucent schemes draw those dialogs solid instead.
    const dialogs = builder.gtk4DialogRules(scheme);
    check(`${slug} solid in-window dialogs`, scheme.translucent
        ? dialogs.length === 1 && dialogs[0].startsWith('floating-sheet > sheet, bottom-sheet > sheet {')
            && dialogs[0].includes(`background-color: ${scheme.background};`) && dialogs[0].includes(`--window-bg-color: ${scheme.background};`)
        : dialogs.length === 0, dialogs.join('\n'));
}
const accents = new AccentStylesheet(math);
for (const [accent, expected] of Object.entries(parity.accents)) {
    check(`accent gtk3 ${accent}`, eq(accents.gtk3Rules(accent), expected.gtk3));
    check(`accent gtk4 ${accent}`, eq(accents.gtk4Rules(accent), expected.gtk4));
}
const recolorer = new SvgRecolorer(math);
for (const [target, expected] of Object.entries(parity.recolored))
    check(`recolor ${target}`, recolorer.recolor(parity.svg, target) === expected, recolorer.recolor(parity.svg, target));

// ── Catalogs, over the fake system the fixtures describe ─────────────────
const system = `${project}/tests/fixtures/system`;
const relative = path => (path && path.startsWith(`${system}/`) ? path.slice(system.length + 1) : String(path));
const entry = theme => [theme.name, relative(theme.path), [...theme.capabilities].sort()];
// These generated rules are Theme My GNOME features added after the frozen Chameleon parity fixtures.
const historicalGtk = text => text
    .replace(/^.*\/\* chromium \*\/\n/gm, '')
    .replace(/^[ \t]*@define-color (?:accent_color|accent_bg_color|accent_fg_color|theme_selected_bg_color) #[0-9a-f]{6};\n/gm, '')
    .replace(/^[ \t]*:root \{ --accent-color: #[0-9a-f]{6}; --accent-bg-color: #[0-9a-f]{6}; --accent-fg-color: #[0-9a-f]{6}; \}\n/gm, '');
const configuration = new Configuration({ HOME: `${system}/home`, XDG_DATA_DIRS: `${system}/usr-share`, XDG_CURRENT_DESKTOP: 'GNOME' });
const files = new FileSystem();
const sorting = new catalogs.Sorting();
const directories = new catalogs.ThemeDirectories(configuration, files);
const iconThemes = new catalogs.IconThemes(directories, files, new IniEditor(files), sorting);
const families = new catalogs.IconFamilies(iconThemes, directories, files, sorting);
const lookup = new catalogs.IconLookup(iconThemes, files);
const kde = new catalogs.KdeColorSchemes(configuration, files, sorting);
const customSchemes = new catalogs.CustomSchemes(configuration, files, schemes, sorting);
const colorSchemes = new catalogs.ColorSchemes(kde, customSchemes, math, builder);
const wallpapers = new catalogs.Wallpapers(configuration, files, sorting);
const portals = new catalogs.PortalBackends(configuration, files, sorting);
const cursors = new catalogs.CursorThemes(iconThemes, new XcursorReader(files), files);
const expected = parity.catalogs;
const same = (name, actual, wanted) => check(`catalog ${name}`, eq(actual, wanted), `\n${JSON.stringify(actual)}\n${JSON.stringify(wanted)}`);

same('gtk themes', new catalogs.GtkThemes(directories, files, sorting).available().map(entry), expected.gtk);
same('icon themes', iconThemes.allEntries().map(entry), expected.icons_all);
same('icon themes to pick', iconThemes.available().map(theme => theme.name), expected.icons);
same('inheritance', iconThemes.inheritanceChain('Papirus-Dark'), expected.chain);
same('generated base', iconThemes.generatedBase('Chameleon-Folders'), expected.generated_base);
same('icon families', families.available().map(family => [family.name, family.light, family.dark, [...family.members]]), expected.families);
same('icon variants', expected.variants.map(([name, dark]) => [name, dark, families.variant(name, dark)]), expected.variants);
same('icon lookup', {
    folder: relative(lookup.find('Papirus-Dark', ['folder'], 48)),
    folder16: relative(lookup.find('Papirus-Dark', ['folder'], 16)),
    documents: relative(lookup.find('Papirus', ['missing', 'folder-documents'], 48)),
    none: lookup.find('Papirus', ['nothing'], 48) === null ? 'None' : 'found',
}, expected.lookup);
same('kde schemes', kde.available(), expected.kde);
same('kde dark', Object.fromEntries(Object.keys(expected.kde_dark).map(name => [name, kde.isDark(name)])), expected.kde_dark);
same('kde read', kde.read('KvNord'), expected.kde_read);
same('custom schemes', customSchemes.available().map(scheme => [scheme.name, scheme.slug, scheme.opacity]), expected.custom);
same('slugs', Object.fromEntries(Object.keys(expected.slugs).map(name => [name, customSchemes.slugFor(name)])), expected.slugs);
same('color schemes', colorSchemes.available().map(s => [s.identifier, s.name, s.kind,
    [s.colors.name, s.colors.slug, s.colors.background, s.colors.surface, s.colors.header, s.colors.text, s.colors.opacity, s.colors.blur], s.kdeName, s.dark]), expected.schemes);
same('find scheme', Object.fromEntries(Object.keys(expected.find).map(id => [id, colorSchemes.find(id).identifier])), expected.find);
same('wallpapers', wallpapers.available().map(relative), expected.wallpapers);
same('portals', portals.available().map(backend => [backend.name, [...backend.interfaces], [...backend.useIn]]), expected.portals);
same('portal default', portals.systemDefault(), expected.portal_default);
same('portal interfaces', portals.interfaces(), expected.portal_interfaces);
// GNOME only: other desktops' portals are never offered to draw dialogs, and GNOME's hides plain GTK's.
same('dialog providers', portals.dialogProviders().map(backend => backend.name).sort(), ['gnome', 'kde']);
same('cursor themes', cursors.available().map(theme => theme.name), expected.cursors);
same('cursor sizes', cursors.sizes('Bibata'), expected.cursor_sizes);
same('cursor previews', cursors.previewImages('Bibata', 30).map(image => [image.nominalSize, image.width, image.hotspotX, image.hotspotY, image.argbPixels.length]), expected.cursor_previews);

// ── Synchronization ──────────────────────────────────────────────────────
// Where the Qt library cannot be built, Qt is left as it is: no platform theme, and Qt's own Fusion for KDE apps.
const synchronization = new Synchronization(colorSchemes, builder, families, new catalogs.GtkThemes(directories, files, sorting), { canBuild: () => false });
for (const { scheme, accent, icons, choices } of parity.synchronization) {
    const appearance = appearances.create();
    appearance.themes.colorScheme = scheme;
    appearance.colors.accent = accent;
    appearance.icons.theme = icons;
    const made = synchronization.toolkits(appearance);
    same(`toolkits for ${scheme}`, {
        gtk_theme: made.gtkTheme, gtk_dark: made.gtkDark, desktop_color_scheme: made.desktopColorScheme, qt_dark: made.qtDark,
        qt_style: made.qtStyle, qt_platform_theme: made.qtPlatformTheme, kde_color_scheme: made.kdeColorScheme,
        gtk_custom: made.gtkCustom ? made.gtkCustom.slug : null, color_scheme: made.colorScheme, palette: made.palette ? made.palette.slug : null,
        gtk_icon_theme: made.gtkIconTheme, qt_icon_theme: made.qtIconTheme, gtk_scheme_theme: made.gtkSchemeTheme, gtk_scheme_base: made.gtkSchemeBase,
        live_gtk_theme: made.liveGtkTheme,
    }, choices);
}

// ── Targets: GNOME settings and GTK, writing into a scratch home ─────────
/** GSettings in memory, with every key these targets use, following the same rules as the real one. */
class MemorySettings {
    constructor() { this.values = {}; }
    hasKey() { return true; }
    get(schema, key) { return this.values[`${schema}/${key}`] ?? "''"; }
    getString(schema, key) { return this.get(schema, key).replace(/^'|'$/g, ''); }
    setRaw(schema, key, text) { if (this.get(schema, key) !== text) this.values[`${schema}/${key}`] = text; return true; }
    serializeString(value) { return `'${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`; }
    setString(schema, key, value) { return this.setRaw(schema, key, this.serializeString(value)); }
    setNumber(schema, key, value, kind) { return this.setRaw(schema, key, kind === 'integer' ? String(Math.trunc(value)) : (Number.isInteger(value) ? `${value}.0` : String(value))); }
    setTogether(schema, values) { for (const [key, value] of Object.entries(values)) this.setString(schema, key, value); return true; }
}
const walk = (directory, prefix = '') => files.list(directory).sort().flatMap(name => {
    const path = `${directory}/${name}`;
    return files.isDirectory(path) ? walk(path, `${prefix}${name}/`) : [[`${prefix}${name}`, path]];
});
const scratch = GLib.dir_make_tmp('theme-my-gnome-XXXXXX');
for (const [relativePath, text] of Object.entries(parity.target_seeds))
    files.writeText(`${scratch}/${relativePath}`, text);
const targetConfiguration = new Configuration({ HOME: scratch, XDG_DATA_DIRS: `${system}/usr-share` });
const memory = new MemorySettings();
const fonts = new FontFormatter();
const accentRules = new AccentStylesheet(math);
const block = new ManagedBlock(files);
const ini = new IniEditor(files);
const gtkThemes = new catalogs.GtkThemes(directories, files, sorting);
const targets = [
    new backends.GtkSchemeTheme(targetConfiguration, gtkThemes, builder, accentRules, files),
    new backends.GnomeSettings(memory, fonts, math),
    new backends.Gtk2(targetConfiguration, gtkThemes, fonts, files),
    new backends.Gtk3(targetConfiguration, ini, block, fonts, accentRules, builder),
    new backends.Gtk4(targetConfiguration, gtkThemes, ini, block, fonts, accentRules, builder, files),
];
for (const round of parity.targets_gnome_gtk) {
    const appearance = appearances.create();
    appearance.themes.colorScheme = round.scheme;
    appearance.colors.accent = '#e66100';
    appearance.icons.theme = 'Papirus';
    appearance.cursors.theme = 'Bibata';
    appearance.cursors.size = 32;
    appearance.fonts.interface.size = 10.5;
    appearance.fonts.scaling = 1.25;
    appearance.fonts.antialiasing = 'rgba';
    appearance.fonts.hinting = 'full';
    let choices = synchronization.toolkits(appearance);
    if (round.plain_gtk)
        choices = new ToolkitChoices({ ...choices, gtkSchemeTheme: '', gtkSchemeBase: '' });
    for (const target of targets)
        target.apply(appearance, choices);
    const everything = Object.fromEntries(walk(scratch).map(([name, path]) => [name, files.readText(path).replaceAll(system, '<system>')]));
    // The scheme theme carries its own copy of adw-gtk3, which Flatpak apps can see where /usr/share/themes is not.
    const copies = Object.keys(everything).filter(name => name.includes('/base/'));
    for (const name of copies)
        check(`${round.scheme}: ${name} is adw-gtk3's own`, everything[name] === files.readText(`${system}/usr-share/themes/adw-gtk3-dark/${name.slice(name.indexOf('/gtk-') + 1).replace('/base/', '/')}`));
    check(`${round.scheme}: adw-gtk3 copied for GTK 3 and 4`, round.plain_gtk || copies.length === 2);
    const rawWritten = Object.fromEntries(Object.entries(everything).filter(([name]) => !copies.includes(name)));
    const written = Object.fromEntries(Object.entries(rawWritten).map(([name, text]) => [name, historicalGtk(text)]));
    const generatedStyles = Object.values(rawWritten).join('\n');
    if (choices.palette !== null)
        check(`${round.scheme}: Chromium samples the scheme's header and surface`, builder.chromiumRules(choices.palette).every(rule => generatedStyles.includes(rule)));
    check(`${round.scheme}: GTK3 applies the selected accent`, accents.gtk3Rules(appearance.colors.accent).every(rule => generatedStyles.includes(rule)));
    check(`${round.scheme}: GTK4 applies the selected accent`, accents.gtk4Rules(appearance.colors.accent).filter(rule => rule.startsWith(':root')).every(rule => generatedStyles.includes(rule)));
    for (const name of new Set([...Object.keys(written), ...Object.keys(round.files)]))
        check(`${round.scheme}: ${name}`, written[name] === historicalGtk(round.files[name] ?? ''), `\n--- theme my gnome\n${written[name]}\n--- chameleon\n${historicalGtk(round.files[name] ?? '')}`);
    same(`${round.scheme}: settings`, Object.fromEntries(Object.entries(memory.values).sort()), round.settings);
}
files.removeTree(scratch);

// ── Targets: Qt and KDE ──────────────────────────────────────────────────
/** Records the D-Bus signals and service restarts asked for. */
class MemoryBus {
    constructor() { this.calls = []; }
    emitSignal(path, interfaceName, signal, parameters) { this.calls.push([path, `${interfaceName}.${signal}`, parameters ? parameters.deepUnpack() : null]); }
    tryRestartUnit(unit) { this.calls.push(['systemd', 'TryRestartUnit', unit]); }
}
const normalizeQt = text => text.replaceAll(system, '<system>').replace(/\b(Chameleon|ThemeMyGnome)-[0-9a-f]{8}\b/g, '<generated-scheme>');
const qtScratch = GLib.dir_make_tmp('theme-my-gnome-XXXXXX');
for (const [relativePath, text] of Object.entries(parity.qt_seeds))
    files.writeText(`${qtScratch}/${relativePath}`, text);
const qtConfiguration = new Configuration({ HOME: qtScratch, XDG_DATA_DIRS: `${system}/usr-share` });
const bus = new MemoryBus();
const writer = new backends.KdeSchemeWriter(qtConfiguration, kde, ini, math, files);
const qtTargets = [
    new backends.KdeApplications(qtConfiguration, ini, fonts, writer, bus, files),
];
{
    // A scheme with no KDE file of its own (one taken over from Kvantum) still colors KDE apps, from its own colors.
    const bareScratch = GLib.dir_make_tmp('theme-my-gnome-XXXXXX');
    const bareConfiguration = new Configuration({ HOME: bareScratch, XDG_DATA_DIRS: `${bareScratch}/none` });
    const bareBuilder = new CustomSchemeBuilder(math);
    const bareWriter = new backends.KdeSchemeWriter(bareConfiguration, new catalogs.KdeColorSchemes(bareConfiguration, files, sorting), ini, math, files, bareBuilder);
    const bare = new CustomScheme('Cyan', 'kvantum-cyan', '#385768', '#232332', '#2a4050', '#f0f4f8');
    const [bareName, bareSections] = bareWriter.write(bare.kdeName, '#e62d42', bare);
    check('a scheme without a KDE file is written from its own colors', bareSections['Colors:Window'].BackgroundNormal === '56,87,104' && bareSections['Colors:View'].BackgroundNormal === '35,35,50'
        && files.readText(`${bareScratch}/.local/share/color-schemes/${bareName}.colors`).includes('BackgroundNormal=56,87,104'));
    files.removeTree(bareScratch);
}
{
    // Konsole writes an empty scheme (its "Default", Breeze outside Plasma), which outranks kdeglobals' scheme.
    const appScratch = GLib.dir_make_tmp('theme-my-gnome-XXXXXX');
    const appConfiguration = new Configuration({ HOME: appScratch, XDG_DATA_DIRS: `${system}/usr-share` });
    const config = `${appScratch}/.config`;
    files.writeText(`${config}/konsolerc`, '[Desktop Entry]\nDefaultProfile=me.profile\n\n[UiSettings]\nColorScheme=\n');
    files.writeText(`${config}/dolphinrc`, '[UiSettings]\nColorScheme=ThemeMyGnome-0123abcd\n');
    files.writeText(`${config}/katerc`, '[UiSettings]\nColorScheme=Breeze Light\n');
    const kdeApps = new backends.KdeApplications(appConfiguration, ini, fonts, new backends.KdeSchemeWriter(appConfiguration, kde, ini, math, files), new MemoryBus(), files);
    check('apps naming an empty scheme or an earlier look are backed up', eq(kdeApps.appSchemeOverrides(), [`${config}/dolphinrc`, `${config}/konsolerc`]));
    const appearance = appearances.create();
    kdeApps.apply(appearance, synchronization.toolkits(appearance));
    check('KDE apps follow kdeglobals\' scheme unless the user chose one in them', ini.read(`${config}/konsolerc`)['UiSettings']?.['ColorScheme'] === undefined
        && ini.read(`${config}/konsolerc`)['Desktop Entry']?.['DefaultProfile'] === 'me.profile'
        && ini.read(`${config}/dolphinrc`)['UiSettings']?.['ColorScheme'] === undefined && ini.read(`${config}/katerc`)['UiSettings']['ColorScheme'] === 'Breeze Light');
    files.removeTree(appScratch);
}
for (const round of parity.targets_qt_kde) {
    const appearance = appearances.create();
    appearance.themes.colorScheme = round.scheme;
    appearance.colors.accent = '#3584e4';
    appearance.icons.theme = 'Papirus';
    appearance.fonts.interface.size = 10.5;
    appearance.fonts.antialiasing = 'none';
    appearance.portals.default = round.portal;
    const choices = synchronization.toolkits(appearance);
    bus.calls = [];
    for (const target of qtTargets)
        target.apply(appearance, choices);
    const written = {};
    for (const [name, path] of walk(qtScratch)) {
        let text = normalizeQt(files.readText(path).replaceAll(qtScratch, '<home>'));
        if (name.endsWith('kdeglobals')) {
            // Chameleon left KDE apps outside Plasma on Breeze's own scheme; Theme My GNOME names its scheme for them.
            const named = /\n?\[UiSettings\]\nColorScheme=(.*)\n/.exec(text);
            check(`${round.scheme}: KDE apps are told to use the scheme`, named !== null && named[1] === /^ColorScheme=(.*)$/m.exec(text)?.[1], text);
            text = text.replace(/\n?\[UiSettings\]\nColorScheme=.*\n/, '');
        }
        let key = normalizeQt(name);
        const base = /^X-Theme-My-Gnome-Base=(.*)$/m.exec(text);
        if (key.endsWith('<generated-scheme>.colors') && base)
            key = key.replace('<generated-scheme>', `<generated from ${base[1]}>`);
        written[key] = text;
    }
    for (const name of new Set([...Object.keys(written), ...Object.keys(round.files)]))
        check(`${round.scheme}: ${name}`, written[name] === round.files[name], `\n--- theme my gnome\n${written[name]}\n--- chameleon\n${round.files[name]}`);
    check(`${round.scheme}: as many D-Bus messages`, bus.calls.length === round.calls, JSON.stringify(bus.calls));
}
const lastCalls = bus.calls.map(([path, name]) => `${path} ${name}`);
same('KDE apps are told twice, then the KDE portal restarts', lastCalls, [
    '/KGlobalSettings org.kde.KGlobalSettings.notifyChange', '/KGlobalSettings org.kde.KGlobalSettings.notifyChange', '/KIconLoader org.kde.KIconLoader.iconChanged',
    '/KGlobalSettings org.kde.KGlobalSettings.notifyChange', '/KGlobalSettings org.kde.KGlobalSettings.notifyChange', '/KIconLoader org.kde.KIconLoader.iconChanged',
    'systemd TryRestartUnit']);
same('palette then icons', bus.calls.slice(0, 2).map(call => call[2]), [[0, 0], [4, 0]]);
{
    // With Theme My GNOME's Qt library the KDE portal follows the look while it runs: restarting it would leave apps
    // that ask for a dialog meanwhile with their own GTK one.
    const appearance = appearances.create();
    const ownLibrary = Object.assign(Object.create(Object.getPrototypeOf(synchronization.toolkits(appearance))), synchronization.toolkits(appearance), { qtPlatformTheme: 'thememygnome' });
    bus.calls = [];
    qtTargets[qtTargets.length - 1].apply(appearance, ownLibrary);
    check('the KDE portal is not restarted when the Qt library dresses it', !bus.calls.some(call => call[1] === 'TryRestartUnit'), JSON.stringify(bus.calls));
}
files.removeTree(qtScratch);

// ── Targets: fonts, cursors, session, portals, terminals, wallpaper, borders, Shell ──
class MemoryTiling {
    constructor() { this.values = { 'active-border': "'rgba(595959ff) rgba(00ff99ee) 120deg'" }; }
    isAvailable() { return true; }
    get(key) { return this.values[key] ?? null; }
    getString(key) { const raw = this.get(key); return raw === null ? null : raw.replace(/^'|'$/g, ''); }
    setRaw(key, value) { this.values[key] = value; return true; }
    setString(key, value) { return this.setRaw(key, `'${value}'`); }
}
MemoryBus.prototype.setEnvironment = function (variables) { this.calls.push(['systemd', 'SetEnvironment', Object.entries(variables).map(([key, value]) => `${key}=${value}`)]); };
const moreScratch = GLib.dir_make_tmp('theme-my-gnome-XXXXXX');
for (const [relativePath, text] of Object.entries(parity.more_seeds))
    files.writeText(`${moreScratch}/${relativePath}`, text);
const moreConfiguration = new Configuration({ HOME: moreScratch, XDG_DATA_DIRS: `${system}/usr-share`, XDG_CURRENT_DESKTOP: 'GNOME' });
const moreBus = new MemoryBus();
const moreSettings = new MemorySettings();
const tiling = new MemoryTiling();
const launched = [];
const moreTargets = [
    new backends.Fontconfig(moreConfiguration, fonts, files, { spawn: argv => launched.push(argv) }),
    new backends.CursorFallback(moreConfiguration, ini),
    new backends.SessionEnvironment(moreConfiguration, files, moreBus, { pluginPaths: () => [] }),
    new backends.XdgPortal(moreConfiguration, portals, files, moreBus),
    new backends.AppFonts(moreConfiguration, block, fonts),
    new backends.Wallpaper(moreSettings),
    new backends.TileMyGnome(tiling, gradient),
];
{
    const appearance = appearances.create();
    appearance.themes.colorScheme = 'adwaita:dark';
    appearance.fonts.interface = { family: 'Inter & <Co>', size: 10.5 };
    appearance.fonts.document = { family: 'Noto Serif', size: 11 };
    appearance.fonts.monospace = { family: 'Fira Code', size: 12.5 };
    appearance.fonts.hinting = 'none';
    appearance.fonts.appFonts = [
        { application: 'kitty', font: { family: 'Fira Code', size: 13 } }, { application: 'foot', font: { family: 'Iosevka', size: 11.5 } },
        { application: 'ghostty', font: { family: 'JetBrains Mono', size: 12 } }, { application: 'unknown', font: { family: 'X', size: 9 } }];
    appearance.cursors.theme = 'Bibata';
    appearance.cursors.size = 32;
    appearance.wallpaper.desktop = '/tmp/my pictures/beach.png';
    appearance.wallpaper.fit = 'scaled';
    appearance.windowBorders.focused = ['#33ccff', '#00ff99ee'];
    appearance.windowBorders.unfocused = ['#595959'];
    appearance.portals.default = 'kde';
    appearance.portals.interfaces = { 'org.freedesktop.impl.portal.FileChooser': 'gnome', 'org.freedesktop.impl.portal.Print': '' };
    const choices = synchronization.toolkits(appearance);
    for (const target of moreTargets)
        target.apply(appearance, choices);
    const expectedMore = parity.targets_more;
    const written = Object.fromEntries(walk(moreScratch).map(([name, path]) => [name, files.readText(path).replaceAll(moreScratch, '<home>').replaceAll(system, '<system>')]));
    for (const name of new Set([...Object.keys(written), ...Object.keys(expectedMore.files)]))
        check(`more: ${name}`, written[name] === expectedMore.files[name], `\n--- theme my gnome\n${written[name]}\n--- chameleon\n${expectedMore.files[name]}`);
    same('wallpaper settings', Object.fromEntries(Object.entries(moreSettings.values).sort()), expectedMore.settings);
    same('window borders', tiling.values, expectedMore.tiling);
    same('session environment', moreBus.calls.find(call => call[1] === 'SetEnvironment')?.[2], expectedMore.environment);
    check('portal restarted', moreBus.calls.some(call => call[2] === 'xdg-desktop-portal.service') === expectedMore.portal_restarted);
    new backends.Fontconfig(moreConfiguration, fonts, files, { spawn: argv => launched.push(argv) }).restoreSettings();
    same('font cache refreshed on restore', launched, [['fc-cache', '-f']]);
}
{
    // X11 title bars: their process is ended with a signal GNOME restarts it after, on apply and on restore.
    const spawned = [];
    const frames = new backends.X11Frames({ spawn: argv => spawned.push(argv) }, 1000);
    frames.apply();
    frames.restoreSettings();
    const pkill = ['pkill', '--signal', 'HUP', '--uid', '1000', '--full', '^(/[^ ]*/)?mutter-x11-frames( |$)'];
    same('x11 frames restarted on apply and restore', spawned, [pkill, pkill]);
    const pattern = new RegExp(pkill[6]);
    check('x11 frames pattern', ['/usr/lib/mutter-x11-frames', '/usr/libexec/mutter-x11-frames', 'mutter-x11-frames --x']
        .every(line => pattern.test(line)) && !['vim /usr/lib/mutter-x11-frames', '/usr/lib/mutter-x11-frames-old'].some(line => pattern.test(line)));
}
{
    // Flatpak apps: the global override lets them read the look, keeping the user's own entries.
    const flatpakScratch = GLib.dir_make_tmp('theme-my-gnome-XXXXXX');
    const flatpakConfiguration = new Configuration({ HOME: flatpakScratch, THEME_MY_GNOME_SYSTEM_ROOT: flatpakScratch });
    const flatpak = new backends.Flatpak(flatpakConfiguration, ini, files);
    check('flatpak unavailable without an installation', !flatpak.isAvailable());
    files.writeText(flatpak.path, '[Context]\nfilesystems=~/Games:ro;!xdg-config/gtk-3.0;\n\n[Environment]\nMY_VARIABLE=1\n');
    check('flatpak available with a user installation', flatpak.isAvailable());
    flatpak.apply();
    flatpak.apply();
    same('flatpak global override', files.readText(flatpak.path),
        '[Context]\nfilesystems=~/Games:ro;!xdg-config/gtk-3.0;xdg-config/gtk-4.0:ro;xdg-data/themes:ro;xdg-config/kdeglobals:ro;\n'
        + 'unset-environment=QT_PLUGIN_PATH;QT_WAYLAND_DECORATION;\n\n'
        + '[Environment]\nMY_VARIABLE=1\nQT_QPA_PLATFORMTHEME=kde\nQT_PLUGIN_PATH=\nQT_WAYLAND_DECORATION=\n');
    same('flatpak override kept by backups', flatpak.managedFiles(), [`${flatpakScratch}/.local/share/flatpak/overrides/global`]);
    files.removeTree(flatpakScratch);
}
files.removeTree(moreScratch);

// ── Obsidian ─────────────────────────────────────────────────────────────
{
    const home = GLib.dir_make_tmp('theme-my-gnome-obsidian-XXXXXX');
    const config = new Configuration({ HOME: home });
    const nativeRegistry = `${home}/.config/obsidian/obsidian.json`;
    const flatpakRegistry = `${home}/.var/app/md.obsidian.Obsidian/config/obsidian/obsidian.json`;
    const firstVault = `${home}/Vault one`;
    const secondVault = `${home}/Other vault`;
    const first = `${firstVault}/.obsidian`;
    const second = `${secondVault}/.obsidian-work`;
    files.writeText(`${first}/appearance.json`, '{\n  "theme": "obsidian",\n  "cssTheme": "My Theme",\n  "enabledCssSnippets": ["my-snippet"],\n  "other": true\n}\n');
    files.writeText(`${first}/snippets/theme-my-gnome.css`, '/* My own rule */\n.my-rule { color: red; }\n');
    files.writeText(`${second}/appearance.json`, '{ "enabledCssSnippets": ["other"], "showRibbon": false }');
    files.writeText(nativeRegistry, JSON.stringify({ vaults: { first: { path: firstVault }, missing: { path: `${home}/missing` }, invalid: { path: 'relative' } } }));
    files.writeText(flatpakRegistry, JSON.stringify({ vaults: { same: { path: firstVault }, second: { path: secondVault, configDir: '.obsidian-work' } } }));
    const jsonc = new JsoncEditor();
    const obsidian = new backends.Obsidian(config, files, jsonc, new ManagedBlock(files, 'theme-my-gnome', []), math, builder);
    const appearance = appearances.create();
    appearance.colors.accent = '#e66100';
    const palette = new CustomScheme('Ocean', 'ocean', '#385768', '#232332', '#2a4050', '#f0f4f8');
    const choices = new ToolkitChoices({ ...synchronization.toolkits(appearance), palette });
    same('obsidian: discovers and deduplicates only existing vault configurations', obsidian.configurations(), [second, first].sort());
    check('obsidian: backs up only each vault appearance and snippet', obsidian.isAvailable() && obsidian.managedFiles().length === 4);
    obsidian.apply(appearance, choices);
    const firstAppearance = JSON.parse(files.readText(`${first}/appearance.json`));
    const secondAppearance = JSON.parse(files.readText(`${second}/appearance.json`));
    const snippet = files.readText(`${first}/snippets/theme-my-gnome.css`);
    check('obsidian: enables the snippet while keeping the selected theme and existing snippets', firstAppearance.theme === 'obsidian'
        && firstAppearance.cssTheme === 'My Theme' && firstAppearance.other === true
        && firstAppearance.enabledCssSnippets.includes('my-snippet') && firstAppearance.enabledCssSnippets.includes('theme-my-gnome')
        && secondAppearance.enabledCssSnippets.includes('other') && secondAppearance.enabledCssSnippets.includes('theme-my-gnome'));
    check('obsidian: colors both modes and preserves other CSS', snippet.includes('.my-rule { color: red; }')
        && snippet.includes('.theme-light, .theme-dark {') && snippet.includes('--background-primary: #232332;')
        && snippet.includes('--background-secondary: #385768;') && snippet.includes('--titlebar-background: #2a4050;')
        && snippet.includes('--text-normal: #f0f4f8;') && snippet.includes('--interactive-accent: #e66100;'), snippet);
    const before = files.readText(`${first}/appearance.json`);
    obsidian.apply(appearance, choices);
    check('obsidian: repeat apply does not duplicate the snippet or rewrite its appearance', files.readText(`${first}/appearance.json`) === before
        && files.readText(`${first}/snippets/theme-my-gnome.css`) === snippet);
    obsidian.apply(appearance, new ToolkitChoices({ ...choices, palette: null }));
    check('obsidian: removing the scheme removes only managed CSS and leaves other settings intact',
        files.readText(`${first}/snippets/theme-my-gnome.css`) === '/* My own rule */\n.my-rule { color: red; }\n'
        && files.readText(`${first}/appearance.json`) === before);
    files.writeText(`${second}/appearance.json`, '{ invalid json');
    let failed = false;
    try { obsidian.apply(appearance, choices); } catch { failed = true; }
    check('obsidian: reports malformed appearance settings without overwriting them or skipping another vault', failed
        && files.readText(`${second}/appearance.json`) === '{ invalid json'
        && files.readText(`${first}/snippets/theme-my-gnome.css`).includes('--text-normal: #f0f4f8;'));
    const unfinished = '/* My CSS */\n/* >>> theme-my-gnome >>> */\n.my-rule { color: red; }\n';
    files.writeText(`${second}/appearance.json`, '{"theme":"obsidian"}');
    files.writeText(`${second}/snippets/theme-my-gnome.css`, unfinished);
    failed = false;
    try { obsidian.apply(appearance, choices); } catch { failed = true; }
    check('obsidian: an incomplete managed block never removes user CSS', failed
        && files.readText(`${second}/snippets/theme-my-gnome.css`) === unfinished);
    const invalidArray = jsonc.addToStringArray('{"enabledCssSnippets":42}', 'enabledCssSnippets', 'theme-my-gnome');
    const comments = jsonc.addToStringArray('{"enabledCssSnippets":[ /* keep */ "other", ]}', 'enabledCssSnippets', 'theme-my-gnome');
    check('obsidian: snippet list rejects invalid values and preserves comments and existing entries', invalidArray === null
        && comments.includes('/* keep */') && eq(jsonc.parse(comments).enabledCssSnippets, ['theme-my-gnome', 'other']));
    files.removeTree(home);
}

// ── VS Code ──────────────────────────────────────────────────────────────
{
    const jsonc = new JsoncEditor();
    const original = '{\n  // Preferences stay in place.\n  "url": "https://example.org/a/*x*/",\n  "workbench.colorCustomizations": {\n    "editorCursor.foreground": "#69b0cc",\n    "editor.background": "#123456", // explicit user choice\n    "[My Theme]": { "sideBar.background": "#111111", },\n  },\n  "editor.tokenColorCustomizations": { "comments": "#998877", "textMateRules": [] },\n  "editor.semanticTokenColorCustomizations": { "enabled": false, "rules": { "variable": { "foreground": "#112233", "bold": true } } },\n  "other": [1, {"x": "a\\\"}b"},],\n}\n';
    const first = jsonc.updateObject(original, 'workbench.colorCustomizations', { 'editor.background': '#ffffff', 'sideBar.background': '#222222' });
    const parsed = jsonc.parse(first);
    check('vscode: JSONC preserves comments, nested settings and explicit colors', first.includes('// Preferences stay in place.')
        && first.includes('// explicit user choice') && parsed.url === 'https://example.org/a/*x*/'
        && parsed['workbench.colorCustomizations']['editor.background'] === '#123456'
        && parsed['workbench.colorCustomizations']['sideBar.background'] === '#222222'
        && parsed['workbench.colorCustomizations']['editorCursor.foreground'] === '#69b0cc', first);
    check('vscode: managed colors update without accumulating whitespace or changing user settings',
        jsonc.updateObject(first, 'workbench.colorCustomizations', { 'editor.background': '#ffffff', 'sideBar.background': '#222222' }) === first
        && jsonc.updateObject(first, 'workbench.colorCustomizations', null) === original);
    const missing = jsonc.updateObject('{\n  // Existing comments\n  "x": [1,2,],\n}\n', 'workbench.colorCustomizations', { 'editor.background': '#112233' });
    check('vscode: inserts a missing color object into JSONC with trailing commas', jsonc.parse(missing)?.['workbench.colorCustomizations']?.['editor.background'] === '#112233');
    const withBom = jsonc.updateObject('\ufeff{\r\n  "a": 1\r\n}\r\n', 'workbench.colorCustomizations', { 'editor.background': '#112233' });
    check('vscode: keeps a UTF-8 BOM and Windows line endings', withBom.startsWith('\ufeff') && !withBom.replaceAll('\r\n', '').includes('\n')
        && jsonc.parse(withBom)['workbench.colorCustomizations']['editor.background'] === '#112233');
    check('vscode: refuses malformed JSONC and non-object color settings', jsonc.updateObject('{"oops":', 'workbench.colorCustomizations', {}) === null
        && jsonc.updateObject('{"workbench.colorCustomizations":42}', 'workbench.colorCustomizations', { 'x': '#ffffff' }) === null
        && jsonc.updateObject('{} /* unterminated', 'workbench.colorCustomizations', { 'x': '#ffffff' }) === null);
    const home = GLib.dir_make_tmp('theme-my-gnome-vscode-XXXXXX');
    const config = new Configuration({ HOME: home });
    const native = `${home}/.config/Code/User`;
    const flatpak = `${home}/.var/app/com.visualstudio.code/config/Code/User`;
    files.writeText(`${native}/settings.json`, original);
    files.writeText(`${native}/profiles/example/settings.json`, '{\n  "workbench.colorTheme": "Theme"\n}\n');
    files.writeText(`${flatpak}/settings.json`, '{\n  "editor.fontSize": 15\n}\n');
    const vscode = new backends.VsCode(config, files, jsonc, math, builder);
    const appearance = appearances.create();
    appearance.colors.accent = '#e66100';
    const palette = new CustomScheme('Ocean', 'ocean', '#385768', '#232332', '#2a4050', '#f0f4f8');
    const choices = new ToolkitChoices({ ...synchronization.toolkits(appearance), palette });
    vscode.apply(appearance, choices);
    const changed = files.readText(`${native}/settings.json`);
    const colors = jsonc.parse(changed)['workbench.colorCustomizations'];
    check('vscode: applies header, surface, text and accent without changing an existing override',
        colors['titleBar.activeBackground'] === '#2a4050' && colors['editor.background'] === '#123456'
        && colors['editor.foreground'] === '#f0f4f8' && colors['focusBorder'] === '#e66100'
        && colors['editorCursor.foreground'] === '#69b0cc');
    const configured = jsonc.parse(changed);
    const tokens = configured['editor.tokenColorCustomizations'];
    const semantic = configured['editor.semanticTokenColorCustomizations'];
    check('vscode: applies TextMate and semantic colors while preserving user rules and semantic setting',
        tokens.comments === '#998877' && tokens.keywords === vscode.syntaxColors(palette, '#e66100').keywords
        && Array.isArray(tokens.textMateRules) && semantic.enabled === false
        && semantic.rules.variable.foreground === '#112233' && semantic.rules.variable.bold === true
        && semantic.rules.function === tokens.functions && semantic.rules.class === tokens.types);
    vscode.apply(appearance, choices);
    check('vscode: repeated syntax and semantic updates are idempotent', files.readText(`${native}/settings.json`) === changed);
    for (const background of ['#190e20', '#ffffff', '#777777']) {
        const scheme = new CustomScheme('Example', 'example', background, background, background, '#ffffff');
        const generated = vscode.syntaxColors(scheme, '#9141ac');
        const baseLuminance = math.luminance(background);
        const contrast = color => (Math.max(baseLuminance, math.luminance(color)) + 0.05) / (Math.min(baseLuminance, math.luminance(color)) + 0.05);
        check(`vscode: syntax remains readable on ${background}`, Object.entries(generated).every(([key, color]) => contrast(color) >= (key === 'comments' ? 3 : 4.5)));
    }
    check('vscode: covers existing profiles and Flatpak installations and backs up their settings', vscode.managedFiles().length === 3
        && jsonc.parse(files.readText(`${flatpak}/settings.json`))['workbench.colorCustomizations']['editor.background'] === '#232332'
        && jsonc.parse(files.readText(`${native}/profiles/example/settings.json`))['workbench.colorCustomizations']['editor.background'] === '#232332');
    appearance.colors.accent = '#3584e4';
    vscode.apply(appearance, choices);
    const updated = jsonc.parse(files.readText(`${native}/settings.json`));
    check('vscode: syntax and semantic colors follow a new accent without replacing user settings',
        updated['editor.tokenColorCustomizations'].keywords !== tokens.keywords
        && updated['editor.tokenColorCustomizations'].comments === '#998877'
        && updated['editor.semanticTokenColorCustomizations'].rules.function === updated['editor.tokenColorCustomizations'].functions
        && updated['editor.semanticTokenColorCustomizations'].rules.variable.foreground === '#112233');
    vscode.apply(appearance, new ToolkitChoices({ ...choices, palette: null }));
    check('vscode: removing the scheme restores preexisting customizations', files.readText(`${native}/settings.json`) === original);
    files.removeTree(home);
}

// ── OBS Studio ───────────────────────────────────────────────────────────
{
    const home = GLib.dir_make_tmp('theme-my-gnome-obs-XXXXXX');
    const config = new Configuration({ HOME: home });
    const native = `${home}/.config/obs-studio`;
    const flatpak = `${home}/.var/app/com.obsproject.Studio/config/obs-studio`;
    files.writeText(`${native}/user.ini`, '[Appearance]\nFontScale=11\nTheme=previous\n\n[Basic]\nProfile=Studio\n');
    files.writeText(`${flatpak}/user.ini`, '[Appearance]\nTheme=flatpak-old\n');
    let open = false;
    const obs = new backends.Obs(config, ini, math, builder, files, () => open);
    const appearance = appearances.create();
    appearance.colors.accent = '#e66100';
    const palette = new CustomScheme('Ocean', 'ocean', '#385768', '#232332', '#2a4050', '#f0f4f8');
    const choices = new ToolkitChoices({ ...synchronization.toolkits(appearance), palette, qtDark: true });
    obs.apply(appearance, choices);
    const theme = files.readText(`${native}/themes/ThemeMyGnome.ovt`);
    check('obs: native and Flatpak variants and appearance settings are backed up', obs.isAvailable() && obs.managedFiles().length === 4);
    check('obs: Yami variant applies background, surface, text and accent', theme.includes("extends: 'com.obsproject.Yami';")
        && theme.includes('--bg_window: #385768;') && theme.includes('--bg_base: #232332;')
        && theme.includes('--text: #f0f4f8;') && theme.includes('--primary: #e66100;')
        && theme.includes('QMenuBar, QDockWidget::title { background-color: #2a4050; color: #f0f4f8; }'), theme);
    check('obs: selects the variant and enables live reload without changing the profile',
        ini.read(`${native}/user.ini`).Appearance.Theme === 'io.github.augvic.ThemeMyGnome'
        && ini.read(`${native}/user.ini`).Appearance.AutoReload === 'true' && ini.read(`${native}/user.ini`).Basic.Profile === 'Studio'
        && ini.read(`${flatpak}/user.ini`).Appearance.Theme === 'io.github.augvic.ThemeMyGnome');
    const oldSettings = files.readText(`${native}/user.ini`);
    open = true;
    obs.apply(appearance, new ToolkitChoices({ ...choices, qtDark: false }));
    check('obs: an open instance keeps its configuration and receives a light variant', files.readText(`${native}/user.ini`) === oldSettings
        && files.readText(`${native}/themes/ThemeMyGnome.ovt`).includes("extends: 'com.obsproject.Yami.Light';"));
    files.removeTree(home);
}

// ── Firefox ──────────────────────────────────────────────────────────────
{
    const firefoxScratch = GLib.dir_make_tmp('theme-my-gnome-XXXXXX');
    const firefoxConfiguration = new Configuration({ HOME: firefoxScratch });
    const xdgRoot = `${firefoxScratch}/.config/mozilla/firefox`;
    const flatpakRoot = `${firefoxScratch}/.var/app/org.mozilla.firefox/.mozilla/firefox`;
    files.writeText(`${xdgRoot}/profiles.ini`, '[General]\nVersion=2\n\n[Profile0]\nName=default\nIsRelative=1\nPath=abc.default-release\n\n'
        + `[Profile1]\nName=elsewhere\nIsRelative=0\nPath=${firefoxScratch}/elsewhere\n\n[Profile2]\nName=gone\nIsRelative=1\nPath=gone\n\n[Install1]\nDefault=abc.default-release\n`);
    files.makeDirectories(`${xdgRoot}/abc.default-release`);
    files.makeDirectories(`${firefoxScratch}/elsewhere`);
    files.writeText(`${flatpakRoot}/profiles.ini`, '[Profile0]\nIsRelative=1\nPath=flat.default\n');
    files.makeDirectories(`${flatpakRoot}/flat.default`);
    const firefox = new backends.Firefox(firefoxConfiguration, ini, block, math, builder, files);
    const toolkitsBase = synchronization.toolkits(appearances.create());
    const withPalette = palette => Object.assign(Object.create(Object.getPrototypeOf(toolkitsBase)), toolkitsBase, { palette });
    const profiles = [`${xdgRoot}/abc.default-release`, `${firefoxScratch}/elsewhere`, `${flatpakRoot}/flat.default`];
    same('firefox: the profiles every profiles.ini lists that exist', firefox.profiles.directories(), profiles);
    check('firefox: each profile\'s user.js and stylesheets are backed up', firefox.managedFiles().length === 9
        && firefox.managedFiles().includes(`${flatpakRoot}/flat.default/chrome/userContent.css`));
    check('firefox: not offered without a profile', !new backends.Firefox(new Configuration({ HOME: `${firefoxScratch}/nobody` }), ini, block, math, builder, files).isAvailable() && firefox.isAvailable());

    const own = `${xdgRoot}/abc.default-release`;
    files.writeText(`${own}/chrome/userChrome.css`, '@import "mine.css";\n#urlbar { font-weight: bold; }\n');
    files.writeText(`${own}/user.js`, 'user_pref("browser.startup.page", 3);\n');
    const ocean = new CustomScheme('Ocean', 'ocean', '#385768', '#232332', '#2a4050', '#f0f4f8');
    const fireAppearance = appearances.create();
    fireAppearance.colors.accent = '#E66100';
    const oceanChoices = withPalette(ocean);
    firefox.apply(fireAppearance, oceanChoices);
    const chrome = files.readText(`${own}/chrome/userChrome.css`);
    const content = files.readText(`${own}/chrome/userContent.css`);
    const userJs = files.readText(`${own}/user.js`);
    check('firefox: the stylesheets are turned on, the profile\'s own preferences kept',
        userJs.startsWith('user_pref("browser.startup.page", 3);') && userJs.includes('// >>> theme-my-gnome >>>\nuser_pref("toolkit.legacyUserProfileCustomizations.stylesheets", true);'), userJs);
    check('firefox: the user\'s own rules kept, the scheme in a marked block', chrome.startsWith('@import "mine.css";\n#urlbar { font-weight: bold; }\n\n/* >>> theme-my-gnome >>> */\n:root {'), chrome);
    check('firefox: the header bar in the scheme, the toolbars over it', chrome.includes('  --toolbox-background-color: #2a4050 !important;')
        && chrome.includes('  --toolbox-background-color-inactive: #385768 !important;') && chrome.includes('  --toolbar-background-color: transparent !important;')
        && chrome.includes('  --toolbox-text-color: #f0f4f8 !important;'), chrome);
    check('firefox: native toolbar and bookmark folder icons follow their text color',
        chrome.includes('  --toolbarbutton-icon-fill: currentColor !important;'), chrome);
    check('firefox: menus and the area behind pages on the surface, the accent everywhere', chrome.includes('  --panel-background-color: #232332 !important;')
        && chrome.includes('  --tabpanel-background-color: #232332 !important;') && chrome.includes('  --color-accent-primary: #e66100 !important;')
        && chrome.includes('  --focus-outline-color: #e66100 !important;') && chrome.includes('  --button-text-color-primary: #ffffff !important;'), chrome);
    check('firefox: only its own pages are dressed', content.startsWith('/* >>> theme-my-gnome >>> */\n@-moz-document url-prefix("about:") {\n  :root {\n')
        && content.includes('    --background-color-canvas: #385768 !important;') && content.includes('    --newtab-background-color: #385768 !important;'), content);
    check('firefox: every profile dressed', profiles.every(profile => files.isFile(`${profile}/chrome/userChrome.css`) && files.isFile(`${profile}/user.js`)));

    const glassy = new CustomScheme('Glass', 'glass', '#385768', '#232332', '#2a4050', '#f0f4f8', 80);
    const glassyChrome = firefox.stylesheets.userChrome(glassy, '#3584e4');
    check('firefox: a translucent scheme lets the desktop through the header bar, sidebar and menus, not pages',
        glassyChrome.includes('--toolbox-background-color: rgba(42, 64, 80, 0.80) !important;') && glassyChrome.includes('--sidebar-background-color: rgba(42, 64, 80, 0.80) !important;')
        && glassyChrome.includes('--panel-background-color: rgba(35, 35, 50, 0.80) !important;') && glassyChrome.includes('--tabpanel-background-color: #232332 !important;'), glassyChrome);

    firefox.apply(fireAppearance, withPalette(null));
    check('firefox: a scheme without colors gives Firefox its own look back', files.readText(`${own}/chrome/userChrome.css`) === '@import "mine.css";\n#urlbar { font-weight: bold; }\n'
        && files.readText(`${own}/chrome/userContent.css`) === '', files.readText(`${own}/chrome/userChrome.css`));
    const chromium = new backends.Chromium(firefoxConfiguration, math, builder, files);
    check('chromium: available only when a profile directory exists', !chromium.isAvailable());
    files.makeDirectories(`${firefoxScratch}/.config/chromium`);
    chromium.apply(fireAppearance, oceanChoices);
    const manifest = JSON.parse(files.readText(chromium.manifest));
    check('chromium: generated theme uses the scheme for browser controls and the new tab page',
        chromium.isAvailable() && manifest.manifest_version === 3
        && eq(manifest.theme.colors.frame, [42, 64, 80]) && eq(manifest.theme.colors.toolbar_button_icon, [240, 244, 248])
        && eq(manifest.theme.colors.omnibox_background, [35, 35, 50]) && eq(manifest.theme.colors.ntp_background, [56, 87, 104])
        && eq(manifest.theme.colors.ntp_link, [230, 97, 0]));
    chromium.apply(fireAppearance, withPalette(glassy));
    check('chromium: the theme stays solid with a translucent scheme', eq(JSON.parse(files.readText(chromium.manifest)).theme.colors.frame, [42, 64, 80]));

    const launcherHome = `${firefoxScratch}/launcher home`;
    const launcherConfiguration = new Configuration({ HOME: launcherHome, XDG_DATA_DIRS: `${launcherHome}/system` });
    const desktop = `${launcherHome}/system/applications/chromium.desktop`;
    files.writeText(desktop, '[Desktop Entry]\nType=Application\nName=Chromium\nExec=chromium --load-extension=/tmp/desktop %U\n[Desktop Action Incognito]\nExec=chromium --incognito\n[Desktop Action Help]\nExec=xdg-open https://example.org\n');
    files.writeText(`${launcherHome}/.config/chromium-flags.conf`, '# User flags\n--load-extension=/tmp/configured\n');
    files.makeDirectories(`${launcherHome}/.config/chromium`);
    const automatic = new backends.Chromium(launcherConfiguration, math, builder, files);
    const userDesktop = `${launcherHome}/.local/share/applications/chromium.desktop`;
    check('chromium: the new launcher is included in backups before creation', automatic.managedFiles().includes(userDesktop));
    automatic.apply(fireAppearance, oceanChoices);
    const generatedDesktop = files.readText(userDesktop);
    const desktopInfo = GioUnix.DesktopAppInfo.new_from_filename(userDesktop);
    check('chromium: desktop launcher wraps browser commands and keeps other actions and field codes',
        desktopInfo !== null && generatedDesktop.includes('chromium --load-extension=/tmp/desktop %U')
        && generatedDesktop.includes('chromium --incognito') && generatedDesktop.includes('Exec=xdg-open https://example.org'));
    automatic.apply(fireAppearance, oceanChoices);
    check('chromium: updating the scheme does not wrap the launcher twice', files.readText(userDesktop) === generatedDesktop);
    const probe = `${launcherHome}/probe.sh`;
    const argumentsFile = `${launcherHome}/arguments`;
    files.writeText(probe, `printf '%s\\n' "$@" > '${argumentsFile}'\n`);
    const launched = Gio.Subprocess.new(['/bin/sh', automatic.launcher.script, '/bin/sh', probe,
        '--load-extension=/tmp/desktop', '--load-extension', '/tmp/extra', 'https://example.org'], Gio.SubprocessFlags.NONE);
    launched.wait_check(null);
    const recorded = files.readText(argumentsFile);
    check('chromium: launch keeps existing flags and URLs while merging extension paths', recorded.includes('--load-extension=/tmp/desktop\n')
        && recorded.includes('https://example.org\n') && recorded.includes(`--load-extension=/tmp/configured,${launcherHome}/.local/share/theme-my-gnome/chromium-theme,/tmp/desktop,/tmp/extra\n`), recorded);
    files.removeTree(firefoxScratch);
}

const loaded = [];
const shellStyles = { load: path => loaded.push(path), clear: () => loaded.push(null), current: () => loaded[loaded.length - 1] ?? '' };
const shellScratch = GLib.dir_make_tmp('theme-my-gnome-XXXXXX');
const shellTheme = new backends.GnomeShellTheme(new Configuration({ HOME: shellScratch }), `${root}/backends/gnome_shell_theme/overview.css.in`, `${root}/backends/gnome_shell_theme/shell.css.in`, math, files, shellStyles);
for (const [slug, expected] of Object.entries(parity.shell_styles)) {
    const scheme = new CustomScheme(...parity.schemes[slug].fields);
    check(`shell stylesheet ${slug}`, shellTheme.stylesheet(scheme, builder.isDark(scheme)) === expected, shellTheme.stylesheet(scheme, builder.isDark(scheme)).slice(0, 300));
}
const glassChoices = synchronization.toolkits(Object.assign(appearances.create(), { themes: { colorScheme: 'custom:glass' } }));
{
    const bars = shellTheme.barsStylesheet(new CustomScheme('Ocean', 'ocean', '#385768', '#232332', '#2a4050', '#f0f4f8'));
    const nativeDock = shellTheme.nativeDockStylesheet(new CustomScheme('Ocean', 'ocean', '#385768', '#232332', '#2a4050', '#f0f4f8'), 0);
    check('the native dock uses the opaque scheme surface and selected radius', /#theme-my-gnome-native-dock \{\n  background-color: #232332;\n  border-radius: 0px;\n  color: #f0f4f8; \}/.test(nativeDock), nativeDock);
    check('the top bar takes the scheme background and text', bars.includes('#panel {\n  background-color: #385768;') && bars.includes('#panel .panel-button {\n  color: #f0f4f8; }') && bars.includes('#panel .panel-button.clock-display {\n  color: #f0f4f8; }'), bars);
    check('the dock takes the scheme background, and its surface in the overview', bars.includes('#dashtodockContainer #dash .dash-background {\n  background-color: #385768; }') && bars.includes('#dashtodockContainer:overview #dash .dash-background {\n  background-color: #232332; }'), bars);
    const icons = shellTheme.dockIconsStylesheet(new CustomScheme('Ocean', 'ocean', '#385768', '#232332', '#2a4050', '#f0f4f8'));
    check('the dock icons show the dock color, not surface tiles', icons.includes('#dashtodockContainer #dash .dash-item-container .overview-tile .overview-icon {\n  background-color: transparent; }') && icons.includes('.overview-tile:hover .overview-icon {\n  background-color: rgba(240, 244, 248, 0.1); }') && !icons.includes('#232332'), icons);
    const separator = icons.match(/#dashtodockContainer\.bottom\.extended #dash StWidget\.dash-separator \{\n {2}background-color: ([^;]*);/)?.[1];
    const lightSeparator = shellTheme.dockIconsStylesheet(new CustomScheme('Sand', 'sand', '#f4efe6', '#ffffff', '#e8e0d0', '#2b2620'))
        .match(/#dashtodockContainer\.left #dash StWidget\.dash-separator \{\n {2}background-color: ([^;]*);/)?.[1];
    check('the dock separator takes the scheme text on every side, stronger on a light dock', separator === 'rgba(240, 244, 248, 0.15)' && lightSeparator === 'rgba(43, 38, 32, 0.3)'
        && (icons.match(/StWidget\.dash-separator \{/g) ?? []).length === 16, `${separator} ${lightSeparator}`);
    check('no dock icon rule has several selectors', !/,\s*\n/.test(icons.replace(/rgba\([^)]*\)/g, '')), icons);
    const menus = shellTheme.widgetsStylesheet(new CustomScheme('Ocean', 'ocean', '#385768', '#232332', '#2a4050', '#f0f4f8'), true);
    check('menus fully filled in', menus.length > 1000 && !/@[A-Z_]+[+-]?[\d.]*@/.test(menus), menus.match(/@[A-Z_]+[+-]?[\d.]*@/)?.[0]);
    check('menu text and buttons in the scheme', menus.includes('.popup-menu {\n  color: #f0f4f8; }') && menus.includes('.button {\n  color: #f0f4f8;\n  background-color: st-mix(#f0f4f8, #385768, 9%); }'), menus.slice(0, 600));
    check('dialogs in the scheme', menus.includes('stage {\n  color: #f0f4f8; }') && menus.includes('.modal-dialog {\n  background-color: #385768;'), menus.slice(menus.indexOf('.modal-dialog {'), menus.indexOf('.modal-dialog {') + 200));
    check('checked quick toggles keep the accent', menus.includes('.quick-toggle:checked {\n  color: -st-accent-fg-color;\n  background-color: -st-accent-color; }'));
    // GNOME's later rules are kept too, so they still override its earlier ones: the date menu's calendar is see-through.
    check('the cascade is kept whole', /\n\.calendar \{[^}]*background-color: transparent;/.test(menus), menus.match(/[^\n]*\.calendar \{[^}]*\}/g)?.join('\n'));
    check('the menus keep the top bar\'s or blur\'s background', !/^\.popup-menu-content \{[^}]*background/m.test(menus));
    check('the lock screen, top bar and overview are left alone', !/^[^\n{]*(unlock-dialog|login-dialog|#panel|#dash|app-folder|search)[^\n{]*\{/m.test(menus));
    const lightLabel = shellTheme.widgetsStylesheet(new CustomScheme('Sand', 'sand', '#f4efe6', '#ffffff', '#e8e0d0', '#2b2620'), false).match(/\n\.dash-label \{[^}]*\}/)?.[0] ?? '';
    check('dock tooltips sit on the scheme background, readable in light schemes', lightLabel.includes('background-color: rgba(244, 239, 230, 0.9);') && lightLabel.includes('color: #2b2620;'), lightLabel);
    check('dock tooltips stay dark with light text in dark schemes', menus.includes('.dash-label {\n  background-color: rgba(56, 87, 104, 0.9);\n  border: 1px solid rgba(240, 244, 248, 0.1);\n  color: #f0f4f8; }'));
    const lightMenus = shellTheme.widgetsStylesheet(new CustomScheme('Sand', 'sand', '#f4efe6', '#ffffff', '#e8e0d0', '#2b2620'), false);
    check('a light scheme shades menus darker', (lightMenus.match(/st-darken\(/g) ?? []).length > (lightMenus.match(/st-lighten\(/g) ?? []).length * 5 && !lightMenus.includes('st-mix(-st-accent-color, #ffffff, 60%)'));
    check('no top bar rule has several selectors', !/,\s*\n/.test(bars.replace(/rgba\([^)]*\)/g, '')), bars);

    // A translucent scheme without blur: the Shell is as see-through as the windows.
    const clear = new CustomScheme('Clear', 'clear', '#1e1e2e', '#313244', '#181825', '#cdd6f4', 40, 0);
    const clearBars = shellTheme.barsStylesheet(clear);
    check('a translucent scheme lets the desktop through the top bar, menus and dock', clearBars.includes('#panel {\n  background-color: rgba(30, 30, 46, 0.4);')
        && clearBars.includes('.popup-menu-boxpointer .popup-menu-content {\n  background-color: rgba(30, 30, 46, 0.4); }')
        && clearBars.includes('.popup-menu-boxpointer .quick-settings {\n  background-color: rgba(30, 30, 46, 0.4); }')
        && clearBars.includes('#dashtodockContainer #dash .dash-background {\n  background-color: rgba(30, 30, 46, 0.4); }'), clearBars);
    check('a translucent scheme lets the desktop through the native dock', shellTheme.nativeDockStylesheet(clear, 14).includes('#theme-my-gnome-native-dock {\n  background-color: rgba(44, 45, 62, 0.4);'));
    const clearMenus = shellTheme.widgetsStylesheet(clear, true, undefined, true);
    check('translucent menus fully filled in', !/@[A-Z_]+[+-]?[\d.]*@/.test(clearMenus), clearMenus.match(/@[A-Z_]+[+-]?[\d.]*@/)?.[0]);
    check('dialogs, switchers and tooltips float see-through', clearMenus.includes('.modal-dialog {\n  background-color: rgba(30, 30, 46, 0.4);')
        && /\n\.switcher-list \{[^}]*background-color: rgba\(\d+, \d+, \d+, 0\.4\);/.test(clearMenus)
        && /\n\.dash-label \{\n  background-color: rgba\(30, 30, 46, 0\.4\);/.test(clearMenus)
        && clearMenus.includes('.message.notification-banner {\n  background-color: rgba('), clearMenus.match(/\n\.dash-label \{[^}]*\}/)?.[0]);
    check('what sits on a see-through surface is a layer of the text, not a solid gray', clearMenus.includes('.button {\n  color: #cdd6f4;\n  background-color: rgba(205, 214, 244, 0.09); }')
        && /\nStEntry \{\n  background-color: rgba\(205, 214, 244, 0\.09\);/.test(clearMenus), clearMenus.match(/\n\.button \{[^}]*\}/)?.[0]);
    check('accent colors stay solid on glass', clearMenus.includes('.quick-toggle:checked {\n  color: -st-accent-fg-color;\n  background-color: -st-accent-color; }'));
    check('an opaque scheme keeps its solid grays', shellTheme.widgetsStylesheet(clear, true) === shellTheme.widgetsStylesheet(clear, true, undefined, false) && menus.includes('.modal-dialog {\n  background-color: #385768;'));
    const clearOverview = shellTheme.stylesheet(clear, true, undefined, true);
    check('the overview shows the wallpaper the extension puts behind it, tinted', /#overviewGroup \{\n  background-color: transparent; \}/.test(clearOverview)
        && clearOverview.includes('#theme-my-gnome-overview-tint {\n  background-color: rgba(30, 30, 46, 0.4); }')
        && !/@[A-Z_]+@/.test(clearOverview), clearOverview.slice(-300));
    check('the gap between sliding workspaces stays solid in the scheme\'s background', clearOverview.includes('.workspace-animation {\n  background-color: #1e1e2e; }')
        && shellTheme.stylesheet(clear, true).includes('.workspace-animation {\n  background-color: #1e1e2e; }'), clearOverview.match(/\n\.workspace-animation \{[^}]*\}/)?.[0]);
    check('app grid tiles shade the glass with the text', /\n\.grid-search-result:hover \{\n  color: #cdd6f4;\n  background-color: rgba\(205, 214, 244, 0\.07\); \}/.test(clearOverview)
        && /\n\.app-folder \{\n  color: #cdd6f4;\n  background-color: rgba\(205, 214, 244, 0\.12\); \}/.test(clearOverview)
        && /\n\.app-folder-dialog \{\n  background-color: rgba\(44, 45, 62, 0\.4\);/.test(clearOverview), clearOverview.match(/\n\.app-folder \{[^}]*\}/)?.[0]);
    check('an opaque overview is left as it was', shellTheme.stylesheet(clear, true) === shellTheme.stylesheet(new CustomScheme('Clear', 'clear', '#1e1e2e', '#313244', '#181825', '#cdd6f4'), true)
        && !shellTheme.stylesheet(clear, true).includes('overview-tint'));
}
{
    const { ShellGlass } = await import(`file://${root}/palette/index.js`);
    const glass = new ShellGlass();
    const vocabulary = { place: atom => ({ '@BG@': 0, '@INK@': 1 })[atom] ?? null, inkRgb: '1, 2, 3', dark: true, surfaces: { '.box': () => 'rgba(9, 9, 9, 0.5)' } };
    check('St color functions become layers of the text', glass.layered('@SHADE@(st-mix(@INK@, @BG@, 12%), 4%)', vocabulary) === 'rgba(1, 2, 3, 0.16)'
        && glass.layered('st-darken(@BG@, 3%)', vocabulary) === 'transparent' && glass.layered('@BG@', vocabulary) === 'transparent');
    check('colors that are no gray of the scheme keep their own, with grays inside layered',
        glass.layered('st-mix(-st-accent-color, @SHADE@(@BG@, 7%), 5%)', vocabulary) === 'st-mix(-st-accent-color, rgba(1, 2, 3, 0.07), 5%)'
        && glass.layered('st-transparentize(-st-accent-color, 0.8)', vocabulary) === 'st-transparentize(-st-accent-color, 0.8)');
    check('surfaces take their own glass, only background colors change',
        glass.apply('.box {\n  color: @INK@;\n  background-color: @BG@; }\n.box .item {\n  background-color: @SHADE@(@BG@, 9%); }', vocabulary)
        === '.box {\n  color: @INK@;\n  background-color: rgba(9, 9, 9, 0.5); }\n.box .item {\n  background-color: rgba(1, 2, 3, 0.09); }');
}
{
    const translucentRules = builder.gtk4Rules(new CustomScheme('Clear', 'clear', '#1e1e2e', '#313244', '#181825', '#cdd6f4', 40, 0)).join('\n');
    check('GTK popovers, menus and dropdowns are as see-through as the windows', translucentRules.includes('@define-color popover_bg_color rgba(49, 50, 68, 0.40);')
        && translucentRules.includes('--popover-bg-color: rgba(49, 50, 68, 0.40);'), translucentRules);
}
shellTheme.apply(appearances.create(), glassChoices);
const glassSheet = files.readText(loaded[0]);
check('a scheme with blur keeps the top bar at its own opacity, the blur only behind it', glassChoices.palette.blur > 0 && glassSheet.includes('#panel {\n  background-color: rgba(16, 32, 42, 0.8);'), glassSheet.slice(-300));
check('a scheme with blur still shows the dock icons on the dock', glassSheet.includes('.overview-tile .overview-icon {\n  background-color: transparent; }'), glassSheet.slice(-300));
shellTheme.apply(appearances.create(), synchronization.toolkits(appearances.create()));
check('shell stylesheet loaded, then replaced, the shown one kept', loaded.length === 2 && loaded[0] !== loaded[1] && files.isFile(loaded[1]) && files.isFile(loaded[0]), JSON.stringify(loaded));
shellTheme.apply(appearances.create(), glassChoices);
check('older stylesheets removed once the Shell let them go', files.isFile(loaded[2]) && files.isFile(loaded[1]) && loaded[2] === loaded[0], JSON.stringify(loaded));
shellTheme.apply(appearances.create(), glassChoices);
check('reapplying keeps the shown stylesheet', files.isFile(loaded[3]) && !files.exists(loaded[1]), JSON.stringify(loaded));
files.removeTree(shellScratch);

// ── File dialogs: the portal that draws them, ready when apps ask ────────
{
    const { PortalWarmup } = await import(`file://${root}/environment/index.js`);
    const portalScratch = GLib.dir_make_tmp('theme-my-gnome-XXXXXX');
    const portalConfiguration = new Configuration({ HOME: portalScratch, XDG_DATA_DIRS: `${system}/usr-share`, XDG_CURRENT_DESKTOP: 'GNOME' });
    const portalBus = new MemoryBus();
    const portal = new backends.XdgPortal(portalConfiguration, portals, files, portalBus);
    const kdeDialogs = Object.assign(appearances.create(), { portals: { default: 'kde', interfaces: {} } });
    portal.apply(kdeDialogs);
    const restarts = () => portalBus.calls.filter(call => call[2] === 'xdg-desktop-portal.service').length;
    portal.apply(kdeDialogs);
    check('the portal restarts only when the choice of dialogs changed', restarts() === 1, JSON.stringify(portalBus.calls));
    // Only dialogs go to KDE: screen sharing and the rest need GNOME's own backend (OBS got no screen to record).
    const written = files.readText(`${portalScratch}/.config/xdg-desktop-portal/portals.conf`);
    check('KDE draws the file dialogs and GNOME keeps the default, screen sharing included', written.includes('org.freedesktop.impl.portal.FileChooser=kde\n')
        && !written.includes('default=kde') && !written.includes('ScreenCast=kde') && written.includes('# dialogs=kde\n'), written);

    const started = [];
    new PortalWarmup(portalConfiguration, new IniEditor(files), { startService: name => started.push(name) }).warm();
    same('at login the portal and the backend that draws dialogs are started', started, ['org.freedesktop.portal.Desktop', 'org.freedesktop.impl.portal.desktop.kde']);
    files.writeText(`${portalScratch}/.config/xdg-desktop-portal/portals.conf`, '[preferred]\ndefault=gnome;gtk;\norg.freedesktop.impl.portal.FileChooser=kde\n');
    check("a backend of dialogs' own wins over the default", new PortalWarmup(portalConfiguration, new IniEditor(files), { startService: () => {} }).dialogBackend() === 'kde');
    files.writeText(`${portalScratch}/.config/xdg-desktop-portal/portals.conf`, '[preferred]\ndefault=kde/../x\n');
    check('a backend name that is not one is not started', new PortalWarmup(portalConfiguration, new IniEditor(files), { startService: () => {} }).dialogBackend() === '');

    const environment = new backends.SessionEnvironment(portalConfiguration, files, new MemoryBus(), { pluginPaths: () => [], hasDecoration: () => false });
    const toolkitsFor = appearance => synchronization.toolkits(appearance);
    check('GTK 3 apps ask the portal for dialogs when its default draws them', environment.variables(kdeDialogs, toolkitsFor(kdeDialogs)).GTK_USE_PORTAL === '1');
    const noChoice = appearances.create();
    check('and not when no backend is chosen', !('GTK_USE_PORTAL' in environment.variables(noChoice, toolkitsFor(noChoice))));
    files.removeTree(portalScratch);
}

// ── Symbolic icons KDE and Qt apps paint in the scheme's text color ─────
{
    const recolorer = new SvgRecolorer(math);
    const adwaita = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><g fill="#2e3436"><path d="M3 1h3"/></g><path style="fill:#e01b24" d="M1 1"/><path style="stroke:#888" d="M2 2"/></svg>';
    const made = recolorer.followingColorScheme(adwaita);
    check('grays become the text color under KDE\'s color scheme class, colored details stay', made !== null
        && made.includes('<style id="current-color-scheme" type="text/css">.ColorScheme-Text { color:#2e3436; }</style><g class="ColorScheme-Text">')
        && made.includes('<g fill="currentColor">') && made.includes('stroke:currentColor') && made.includes('fill:#e01b24') && made.endsWith('</g></svg>'), made);
    check('an icon that already follows the scheme, or has no gray, is left as it is',
        recolorer.followingColorScheme('<svg><style id="current-color-scheme">.ColorScheme-Text{color:#444}</style><path class="ColorScheme-Text" style="fill:currentColor"/></svg>') === null
        && recolorer.followingColorScheme('<svg><path fill="#e01b24"/></svg>') === null);

    const iconScratch = GLib.dir_make_tmp('theme-my-gnome-XXXXXX');
    const base = `${iconScratch}/.local/share/icons/Plain`;
    files.writeText(`${base}/index.theme`, '[Icon Theme]\nName=Plain\nInherits=hicolor\nDirectories=symbolic/actions,symbolic/ui,scalable/places\n\n[symbolic/actions]\nSize=16\nContext=Actions\nType=Scalable\n\n[symbolic/ui]\nSize=16\nContext=UI\nType=Scalable\n\n[scalable/places]\nSize=64\nContext=Places\nType=Scalable\n');
    files.writeText(`${base}/symbolic/ui/window-close-symbolic.svg`, adwaita);
    files.writeText(`${base}/symbolic/actions/media-playback-pause-symbolic.svg`, adwaita);
    files.writeText(`${base}/symbolic/actions/document-save.svg`, adwaita);
    const iconConfiguration = new Configuration({ HOME: iconScratch, XDG_DATA_DIRS: `${iconScratch}/none` });
    const iconCatalog = new catalogs.IconThemes(new catalogs.ThemeDirectories(iconConfiguration, files), files, new IniEditor(files), sorting);
    const { FolderThemeBuilder } = await import(`file://${root}/actions/index.js`);
    const madeTheme = new FolderThemeBuilder(iconConfiguration, iconCatalog, recolorer, { run: () => new CommandResult(0, '', '') }, files).build('Plain', '#e66100');
    const generated = `${iconScratch}/.local/share/icons/${madeTheme}`;
    check('a theme without SVG folders still gets its symbolic icons made recolorable', files.isFile(`${generated}/symbolic/actions/media-playback-pause-symbolic.svg`)
        && files.readText(`${generated}/symbolic/actions/media-playback-pause-symbolic.svg`).includes('current-color-scheme') && !files.exists(`${generated}/symbolic/actions/document-save.svg`));
    const generatedIndex = files.readText(`${generated}/index.theme`);
    check('and declares that it follows the color scheme', generatedIndex.includes('FollowsColorScheme=true') && generatedIndex.includes('[symbolic/actions]'), generatedIndex);
    check('a folder of a kind KDE does not know (Adwaita\'s UI) is declared as one it does', files.isFile(`${generated}/symbolic/ui/window-close-symbolic.svg`)
        && generatedIndex.includes('[symbolic/ui]\nSize=16\nContext=Actions\n'), generatedIndex);

    // Papirus inherits Breeze: each folder comes from the nearest theme that has it, or KDE's dialogs showed Breeze's.
    const icons = `${iconScratch}/.local/share/icons`;
    const folder = '<svg><path style="fill:#5294e2"/></svg>';
    files.writeText(`${icons}/Parent/index.theme`, '[Icon Theme]\nName=Parent\nInherits=hicolor\nDirectories=places/16\n\n[places/16]\nSize=16\nContext=Places\nType=Fixed\n');
    files.writeText(`${icons}/Parent/places/16/folder.svg`, folder);
    files.writeText(`${icons}/Parent/places/16/folder-music.svg`, folder);
    files.writeText(`${icons}/Child/index.theme`, '[Icon Theme]\nName=Child\nInherits=Parent,hicolor\nDirectories=16x16/places\n\n[16x16/places]\nSize=16\nContext=Places\nType=Fixed\n');
    files.writeText(`${icons}/Child/16x16/places/folder.svg`, folder);
    const chained = `${icons}/${new FolderThemeBuilder(iconConfiguration, iconCatalog, recolorer, { run: () => new CommandResult(0, '', '') }, files).build('Child', '#e66100')}`;
    check('a folder comes from the nearest theme that has it, and the rest from the themes it inherits',
        files.isFile(`${chained}/16x16/places/folder.svg`) && !files.exists(`${chained}/places/16/folder.svg`) && files.isFile(`${chained}/places/16/folder-music.svg`));

    // KDE's places list names Downloads folder-downloads: Adwaita lacks it, and KDE apps found Breeze's.
    files.writeText(`${icons}/breeze/index.theme`, '[Icon Theme]\nName=Breeze\nInherits=hicolor\nDirectories=places/64\n\n[places/64]\nSize=64\nContext=Places\nType=Scalable\n');
    for (const name of ['folder-downloads', 'folder-code', 'folder-red', 'folder-download', 'folder-downloads-symbolic'])
        files.writeText(`${icons}/breeze/places/64/${name}.svg`, folder);
    files.writeText(`${icons}/Gnomish/index.theme`, '[Icon Theme]\nName=Gnomish\nInherits=hicolor\nDirectories=scalable/places\n\n[scalable/places]\nSize=64\nContext=Places\nType=Scalable\n');
    files.writeText(`${icons}/Gnomish/scalable/places/folder.svg`, folder);
    files.writeText(`${icons}/Gnomish/scalable/places/folder-download.svg`, '<svg><path style="fill:#5294e2"/><path id="arrow"/></svg>');
    const gnomish = `${icons}/${new FolderThemeBuilder(iconConfiguration, iconCatalog, recolorer, { run: () => new CommandResult(0, '', '') }, files).build('Gnomish', '#e66100')}`;
    check('KDE\'s folder names the theme lacks take its recolored folders, not Breeze\'s, and colored folders stay Breeze\'s',
        files.readText(`${gnomish}/scalable/places/folder-downloads.svg`)?.includes('arrow') === true
        && files.readText(`${gnomish}/scalable/places/folder-code.svg`) === files.readText(`${gnomish}/scalable/places/folder.svg`)
        && !files.exists(`${gnomish}/scalable/places/folder-red.svg`) && !files.exists(`${gnomish}/scalable/places/folder-downloads-symbolic.svg`));

    // Each color applied made a theme: those nothing uses go, those just made or named by a backup stay.
    const cleaner = new FolderThemeBuilder(iconConfiguration, iconCatalog, recolorer, { run: () => new CommandResult(0, '', '') }, files);
    const stale = 'ThemeMyGnome-Folders-0123456789abcdef';
    const backedUp = 'ThemeMyGnome-Folders-fedcba9876543210';
    files.writeText(`${icons}/${stale}/index.theme`, '[Icon Theme]\nName=x\n');
    files.writeText(`${icons}/${backedUp}/index.theme`, '[Icon Theme]\nName=y\n');
    files.writeText(`${icons}/.theme-my-gnome-abc123/half/index.theme`, '');
    files.writeText(`${iconConfiguration.backupsDirectory}/1/settings.json`, JSON.stringify({ icon_theme: backedUp }));
    cleaner.removeUnused([chained.slice(chained.lastIndexOf('/') + 1)]);
    check('unused folder themes are removed, the one in use and those a backup names are kept',
        !files.exists(`${icons}/${stale}`) && !files.exists(`${icons}/.theme-my-gnome-abc123`) && files.isFile(`${icons}/${backedUp}/index.theme`)
        && files.isFile(`${chained}/index.theme`) && files.isFile(`${icons}/Parent/index.theme`) && files.isFile(`${generated}/index.theme`) === false);
    files.removeTree(iconScratch);
}

// ── Kvantum's color schemes, taken over once ────────────────────────────
{
    const kvScratch = GLib.dir_make_tmp('theme-my-gnome-XXXXXX');
    const kvConfiguration = new Configuration({ HOME: kvScratch, XDG_DATA_DIRS: `${system}/usr-share` });
    const kvantumTheme = (name, colors) => files.writeText(`${kvScratch}/.config/Kvantum/${name}/${name}.kvconfig`, `[%General]\nx=1\n\n[GeneralColors]\n${colors}\n`);
    kvantumTheme('KvOcean', 'window.color=#385768\nbase.color=#232332ff\ntext.color=white\nwindow.text.color=white\nhighlight.color=#007ca0');
    kvantumTheme('Kv Short', 'window.color=#fed\ntext.color=black');
    kvantumTheme('KvBroken', 'window.color=nonsense\ntext.color=white');
    kvantumTheme('ThemeMyGnome-Qt-0123456789', 'window.color=#000000\ntext.color=white');
    const profile = (name, scheme) => files.writeText(`${kvScratch}/.local/share/theme-my-gnome/profiles/${name}.json`,
        JSON.stringify({ format: 'theme-my-gnome-profile', version: 1, appearance: { name, themes: { color_scheme: scheme } } }, null, 2));
    profile('ocean', 'KvOcean');
    profile('plain', 'adwaita:dark');
    const flags = { migrated: false };
    const { MigrateKvantumSchemes } = await import(`file://${root}/actions/index.js`);
    const migration = new MigrateKvantumSchemes(kvConfiguration,
        { migratedKvantumSchemes: () => flags.migrated, setMigratedKvantumSchemes: () => { flags.migrated = true; } }, new IniEditor(files), schemes, math, files);
    const done = migration.execute();
    // The user's own two, and the system's KvGnomeDark: the system's others have no colors.
    same('Kvantum themes with colors become schemes, and their profiles follow', done, ['3 Kvantum color schemes', '1 profile pointed at it']);
    const kvSchemes = new catalogs.CustomSchemes(kvConfiguration, files, schemes, sorting);
    const ocean = kvSchemes.find('custom:kvantum-kvocean');
    same("their window, list and text colors, the window's for the header", ocean && [ocean.name, ocean.background, ocean.surface, ocean.header, ocean.text, ocean.opacity],
        ['KvOcean', '#385768', '#232332', '#385768', '#ffffff', 100]);
    check("the system's themes too", kvSchemes.find('custom:kvantum-kvgnomedark')?.background === '#353535');
    const short = kvSchemes.find('custom:kvantum-kv-short');
    same('short colors and names, and no list color', short && [short.background, short.surface, short.text], ['#ffeedd', '#ffeedd', '#000000']);
    check('themes without readable colors are left out, as is a scheme the extension made',
        !kvSchemes.available().some(scheme => scheme.name === 'KvBroken' || scheme.name.startsWith('ThemeMyGnome') || scheme.name === 'KvNord'));
    const read = name => JSON.parse(files.readText(`${kvScratch}/.local/share/theme-my-gnome/profiles/${name}.json`)).appearance.themes.color_scheme;
    same('a profile on a Kvantum scheme now names its own', [read('ocean'), read('plain')], ['custom:kvantum-kvocean', 'adwaita:dark']);
    check("the extension's own Kvantum themes are removed", !files.exists(`${kvScratch}/.config/Kvantum/ThemeMyGnome-Qt-0123456789`) && files.exists(`${kvScratch}/.config/Kvantum/KvOcean`));
    files.writeText(`${kvScratch}/.local/share/theme-my-gnome/schemes/kvantum-kvocean.json`, schemes.dumps(new CustomScheme('Mine', 'kvantum-kvocean', '#111111', '#222222', '#333333', '#eeeeee')));
    check('it runs once', flags.migrated && migration.execute().length === 0 && kvSchemes.find('custom:kvantum-kvocean').name === 'Mine');
    flags.migrated = false;
    migration.execute();
    check("a scheme the user already has is kept", kvSchemes.find('custom:kvantum-kvocean').name === 'Mine');
    const listed = new catalogs.ColorSchemes(kde, kvSchemes, math, builder).available();
    check('a KDE scheme taken over is listed once, as the user\'s own', listed.filter(entry => entry.name === 'KvNord').length <= 1);
    files.removeTree(kvScratch);
}

// ── Qt apps: Theme My GNOME's own Qt library ─────────────────────────────
{
    const { QtThemeBuilder, SubprocessRunner } = await import(`file://${root}/environment/index.js`);
    const { QtPaletteBuilder } = await import(`file://${root}/palette/index.js`);
    const ownQt = new Synchronization(colorSchemes, builder, families, new catalogs.GtkThemes(directories, files, sorting), { canBuild: () => true });
    const glassAppearance = Object.assign(appearances.create(), { themes: { colorScheme: 'custom:glass' } });
    const glassToolkits = ownQt.toolkits(glassAppearance);
    check('Qt apps use the own platform theme and style when the library can be built', glassToolkits.qtPlatformTheme === 'thememygnome' && glassToolkits.qtStyle === 'ThemeMyGnome', JSON.stringify([glassToolkits.qtPlatformTheme, glassToolkits.qtStyle]));

    const variables = (paths, decoration = false) => new backends.SessionEnvironment(new Configuration({ HOME: '/nowhere' }), files, new MemoryBus(),
        { pluginPaths: () => paths, hasDecoration: () => decoration }).variables(glassAppearance, glassToolkits);
    same('Qt apps are pointed at the built library', [variables(['/a/qt6/plugins', '/a/qt5/plugins']).QT_QPA_PLATFORMTHEME, variables(['/a/qt6/plugins', '/a/qt5/plugins']).QT_PLUGIN_PATH], ['thememygnome', '/a/qt6/plugins:/a/qt5/plugins']);
    check('not before it is built', !('QT_QPA_PLATFORMTHEME' in variables([])) && !('QT_PLUGIN_PATH' in variables([])));
    check('its title bar once built', variables(['/a/qt6/plugins'], true).QT_WAYLAND_DECORATION === 'thememygnome' && !('QT_WAYLAND_DECORATION' in variables(['/a/qt6/plugins'], false)));

    const qtScratch = GLib.dir_make_tmp('theme-my-gnome-XXXXXX');
    /** CMake and qmake as a fake: records each command and leaves the plugins a build would. */
    class FakeQt {
        constructor() { this.calls = []; this.version = { 6: '6.12.1', 5: '5.15.19' }; this.failing = null; }
        exists(program) { return ['cmake', 'qmake6', 'qmake-qt5'].includes(program); }
        run(argv) {
            this.calls.push(argv);
            if (argv[1] === '-query')
                return new CommandResult(0, `${this.version[argv[0] === 'qmake6' ? 6 : 5]}\n`, '');
            const build = argv.includes('-B') ? argv[argv.indexOf('-B') + 1] : argv[2];
            const major = build.endsWith('qt6') ? 6 : 5;
            if (this.failing === major)
                return new CommandResult(1, 'step one\nfatal error: qpa/qplatformtheme.h: No such file', '');
            if (argv[1] === '--build')
                for (const plugin of ['platformthemes/libthememygnome.so', 'styles/libthememygnome-style.so', ...(major === 6 ? ['wayland-decoration-client/libthememygnome-decoration.so'] : [])])
                    files.writeText(`${build}/plugins/${plugin}`, `qt${major} ${this.version[major]}`);
            return new CommandResult(0, '', '');
        }
    }
    const source = `${qtScratch}/source`;
    files.writeText(`${source}/CMakeLists.txt`, 'project(x)\n');
    files.writeText(`${source}/platform_theme/platform_theme.cpp`, '// one\n');
    const fakeQt = new FakeQt();
    const qtBuilder = () => new QtThemeBuilder(source, `${qtScratch}/out`, `${qtScratch}/build`, fakeQt, files);
    check('the library is built when CMake and a Qt are here', qtBuilder().canBuild() && !new QtThemeBuilder(`${qtScratch}/none`, `${qtScratch}/out`, `${qtScratch}/build`, fakeQt, files).canBuild());
    check('nothing to point Qt at before it is built', qtBuilder().pluginPaths().length === 0 && !qtBuilder().isUpToDate());
    qtBuilder().ensure();
    const built = qtBuilder();
    same('built for each Qt installed', built.pluginPaths(), [`${qtScratch}/out/qt6/plugins`, `${qtScratch}/out/qt5/plugins`]);
    check('the plugins are in the folders Qt looks in', files.readText(`${qtScratch}/out/qt6/plugins/platformthemes/libthememygnome.so`) === 'qt6 6.12.1'
        && files.readText(`${qtScratch}/out/qt5/plugins/styles/libthememygnome-style.so`) === 'qt5 5.15.19' && !files.exists(`${qtScratch}/build/qt6`));
    check('the title bar is built for Qt 6', built.hasDecoration() && files.isFile(`${qtScratch}/out/qt6/plugins/wayland-decoration-client/libthememygnome-decoration.so`)
        && !files.exists(`${qtScratch}/out/qt5/plugins/wayland-decoration-client`));
    check('built for the right Qt, in release', fakeQt.calls.some(argv => argv.includes('-DQT_MAJOR=6') && argv.includes('-DCMAKE_BUILD_TYPE=Release')) && fakeQt.calls.some(argv => argv.includes('-DQT_MAJOR=5')));
    const builds = () => fakeQt.calls.filter(argv => argv[1] === '--build').length;
    const before = builds();
    built.ensure();
    check('not built again while nothing changed', builds() === before && built.isUpToDate());
    fakeQt.version[6] = '6.13.0';
    check('Qt 6 updated: out of date', !qtBuilder().isUpToDate());
    qtBuilder().ensure();
    check('built again for the new Qt 6 only', builds() === before + 1 && files.readText(`${qtScratch}/out/qt6/plugins/platformthemes/libthememygnome.so`) === 'qt6 6.13.0');
    files.writeText(`${source}/platform_theme/platform_theme.cpp`, '// two\n');
    check('a changed library is out of date', !qtBuilder().isUpToDate());
    fakeQt.failing = 5;
    let refused = '';
    try { qtBuilder().ensure(); } catch (error) { refused = error.message; }
    check('a build that fails says why, and the other Qt is still built', refused.includes('Qt 5') && refused.includes('qplatformtheme.h') && qtBuilder().isCurrent(6, '6.13.0'), refused);

    const layouts = { now: 'appmenu:minimize,maximize,close' };
    const qtTheme = new backends.QtTheme(new Configuration({ HOME: qtScratch }), qtBuilder(), new QtPaletteBuilder(math), math, fonts, files,
        { getString: (schema, key) => schema === 'org.gnome.desktop.wm.preferences' && key === 'button-layout' ? layouts.now : null });
    const fontAppearance = Object.assign(appearances.create(), { themes: { colorScheme: 'custom:glass' } });
    fontAppearance.fonts.interface = { family: 'Inter "Display"', size: 10.5 };
    fontAppearance.fonts.monospace = { family: 'JetBrains Mono', size: 11 };
    fontAppearance.colors.accent = '#E66100';
    const conf = qtTheme.settings(fontAppearance, glassToolkits);
    const value = key => conf.match(new RegExp(`^${key}=(.*)$`, 'm'))?.[1];
    const active = value('active').split(', ');
    check('the palette has the 21 colors of each group', ['active', 'inactive', 'disabled'].every(key => value(key).split(', ').length === 21), conf);
    check('windows on the scheme background, lists on its surface, its text, the accent for selections',
        active[10] === '#10202a' && active[9] === '#162c38' && active[0] === '#e6f2f5' && active[12] === '#e66100', active.join(' '));
    same('the look: dark, accent, the scheme opacity', [value('dark'), value('accent'), value('opacity')], ['true', '#e66100', '80']);
    same('fonts both Qt versions read, quoted and escaped', [value('general'), value('fixed')], ['"Inter \\"Display\\",10.5"', '"JetBrains Mono,11"']);
    check('the icon theme and the apps kept opaque', value('theme') === glassToolkits.qtIconTheme && value('opaque_apps').includes('vlc'));
    check("the title bar has GNOME's buttons, quoted", value('buttons') === '"appmenu:minimize,maximize,close"', value('buttons'));
    layouts.now = "close'; rm -rf /";
    check("a layout that is not GNOME's gets GNOME's default", qtTheme.settings(fontAppearance, glassToolkits).includes('buttons="appmenu:close"'));
    const plain = qtTheme.settings(appearances.create(), Object.assign(Object.create(Object.getPrototypeOf(glassToolkits)), glassToolkits, { palette: null, qtDark: false }));
    check('a scheme without colors gets Adwaita light', plain.includes('active=#1f1f1f') && plain.match(/^opacity=(.*)$/m)[1] === '100', plain.slice(0, 200));
    files.removeTree(qtScratch);

    // Qt apps without Qt's development files: outside Arch, qmake and the headers come apart from Qt.
    const systemScratch = GLib.dir_make_tmp('theme-my-gnome-XXXXXX');
    const noPrograms = { exists: () => false, run: () => new CommandResult(1, '', '') };
    const onSystem = () => new QtThemeBuilder(source, `${systemScratch}/out`, `${systemScratch}/build`, noPrograms, files, systemScratch);
    const debianLib = `${systemScratch}/usr/lib/x86_64-linux-gnu`;
    const qt6Module = (name, version = '') => {
        files.writeText(`${debianLib}/cmake/Qt6${name}/Qt6${name}Config.cmake`, '#');
        if (version)
            files.writeText(`${debianLib}/cmake/Qt6${name}/Qt6${name}ConfigVersionImpl.cmake`, `set(PACKAGE_VERSION "${version}")\n`);
    };
    check('no Qt, nothing missing', onSystem().installed().size === 0 && onSystem().missingDevelopment().length === 0);
    files.writeText(`${debianLib}/libQt6Core.so.6`, 'elf');
    same('Qt 6 apps are seen without qmake, and its development files are missing', [[...onSystem().installed()], onSystem().missingDevelopment(), onSystem().versions().size], [[6], [6], 0]);
    for (const name of ['Gui', 'Widgets', 'DBus'])
        qt6Module(name);
    qt6Module('Core', '6.8.2');
    same('its CMake modules alone are not enough: the private headers are missing', onSystem().missingDevelopment(), [6]);
    files.writeText(`${systemScratch}/usr/include/x86_64-linux-gnu/qt6/QtGui/6.8.2/QtGui/qpa/qplatformtheme.h`, '#pragma once');
    same('with the private headers nothing is missing, and the version comes from CMake without qmake', [onSystem().missingDevelopment(), [...onSystem().versions()]], [[], [[6, '6.8.2']]]);
    qt6Module('Core', '6.10.1');
    files.writeText(`${systemScratch}/usr/include/x86_64-linux-gnu/qt6/QtGui/6.10.1/QtGui/qpa/qplatformtheme.h`, '#pragma once');
    same('Qt 6.10 and later also need the GuiPrivate module', onSystem().missingDevelopment(), [6]);
    qt6Module('GuiPrivate');
    same('which is enough once there', onSystem().missingDevelopment(), []);
    files.writeText(`${systemScratch}/usr/lib/libQt5Core.so.5`, 'elf');
    for (const name of ['Core', 'Gui', 'Widgets', 'DBus'])
        files.writeText(`${systemScratch}/usr/lib/cmake/Qt5${name}/Qt5${name}Config.cmake`, '#');
    files.writeText(`${systemScratch}/usr/lib/cmake/Qt5Core/Qt5CoreConfigVersion.cmake`, 'set(PACKAGE_VERSION 5.15.19)\n');
    files.writeText(`${systemScratch}/usr/include/qt/QtGui/5.15.19/QtGui/qpa/qplatformtheme.h`, '#pragma once');
    same('Qt 5 needs ThemeSupport too', onSystem().missingDevelopment(), [5]);
    files.writeText(`${systemScratch}/usr/lib/cmake/Qt5ThemeSupport/Qt5ThemeSupportConfig.cmake`, '#');
    same("Arch's Qt 5 layout is complete", [onSystem().missingDevelopment(), onSystem().versions().get(5)], [[], '5.15.19']);
    files.removeTree(systemScratch);

    // The real library, when this machine can build it: built, then loaded by a Qt 6 app (PyQt6) with a scheme.
    const realScratch = GLib.dir_make_tmp('theme-my-gnome-XXXXXX');
    const real = new QtThemeBuilder(`${root}/qt_theme`, `${realScratch}/out`, `${realScratch}/build`, new SubprocessRunner(), files);
    const hasPyQt = GLib.spawn_command_line_sync("python3 -c 'import PyQt6.QtWidgets'")[3] === 0;
    if (real.canBuild() && real.versions().has(6) && hasPyQt) {
        let failure = '';
        try { real.ensure(); } catch (error) { failure = error.message; }
        check('the real Qt library builds', failure === '' && real.pluginPaths().length === real.versions().size, failure);
        files.writeText(`${realScratch}/qt.conf`, qtTheme.settings(fontAppearance, glassToolkits));
        const launcher = new Gio.SubprocessLauncher({ flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE });
        for (const [key, setting] of Object.entries({ QT_QPA_PLATFORM: 'offscreen', QT_QPA_PLATFORMTHEME: 'thememygnome', QT_PLUGIN_PATH: real.pluginPath(6), THEME_MY_GNOME_QT_CONFIG: `${realScratch}/qt.conf` }))
            launcher.setenv(key, setting, true);
        const probe = launcher.spawnv(['python3', '-c', [
            'from PyQt6.QtWidgets import QApplication, QMainWindow, QPushButton', 'from PyQt6.QtCore import Qt', 'from PyQt6.QtGui import QPalette', 'app = QApplication([])',
            'print(app.style().name(), app.palette().color(QPalette.ColorRole.Window).name(), app.palette().color(QPalette.ColorRole.Highlight).name(), app.font().family())',
            'window = QMainWindow()', 'button = QPushButton()', 'button.setParent(window)', 'translucent = Qt.WidgetAttribute.WA_TranslucentBackground',
            'print(window.testAttribute(translucent), button.testAttribute(translucent))',
        ].join('\n')]);
        const [, stdout, stderr] = probe.communicate_utf8(null, null);
        const [look, windows] = (stdout ?? '').trim().split('\n');
        same('a Qt 6 app takes the style, the palette and the font', look, 'thememygnome #10202a #e66100 Inter "Display"', stderr);
        same('in a translucent scheme its windows are made translucent as they are built, not a button put in one', windows, 'True False', stderr);

        // A small Qt app named krita simulates its own startup palette and the main window's theme refresh slot.
        const run = argv => {
            const child = Gio.Subprocess.new(argv, Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
            const [, out, err] = child.communicate_utf8(null, null);
            return { ok: child.get_successful(), out: out ?? '', err: err ?? '' };
        };
        const probeBuild = `${realScratch}/krita-probe`;
        const configure = run(['cmake', '-S', `${project}/tests/fixtures/krita_probe`, '-B', probeBuild]);
        const compile = configure.ok ? run(['cmake', '--build', probeBuild]) : configure;
        check('the Krita palette probe builds', compile.ok, compile.err);
        if (compile.ok) {
            files.writeText(`${realScratch}/config/kdeglobals`, '[General]\nColorScheme=ThemeMyGnome-test\n');
            files.writeText(`${realScratch}/data/color-schemes/ThemeMyGnome-test.colors`, '[General]\nName=Test\n');
            launcher.setenv('XDG_CONFIG_HOME', `${realScratch}/config`, true);
            launcher.setenv('XDG_DATA_HOME', `${realScratch}/data`, true);
            const krita = launcher.spawnv([`${probeBuild}/krita`]);
            const [, output, errors] = krita.communicate_utf8(null, null);
            same('Krita follows the scheme on startup and when it changes', (output ?? '').trim(),
                'startup #10202a #10202a #10202a #10202a #e66100 #e66100 1 1 1 1\nreload #abcdef #abcdef #abcdef #abcdef #abcdef #abcdef 2 2 2 2', errors);
        }
    } else {
        print('skip the real Qt library: CMake, Qt 6 or PyQt6 missing');
    }
    files.removeTree(realScratch);
}

// ── Login screen (GDM), with the real root helper run unprivileged on a scratch system ──
/** Runs what pkexec would run, as the user, against the scratch system. */
class HelperRunner {
    constructor(systemRoot) { this.systemRoot = systemRoot; this.prompts = []; }
    exists() { return true; }
    run(argv, input) {
        if (argv[0] !== 'pkexec')
            return new CommandResult(127, '', 'not found');
        this.prompts.push(argv);
        const command = argv[1] === '/bin/sh' ? argv.slice(1) : ['/bin/sh', ...argv.slice(1)];
        const launcher = new Gio.SubprocessLauncher({ flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE });
        launcher.setenv('THEME_MY_GNOME_SYSTEM_ROOT', this.systemRoot, true);
        const process = launcher.spawnv(command);
        const [, stdout, stderr] = process.communicate_utf8(input ?? null, null);
        return new CommandResult(process.get_exit_status(), stdout ?? '', stderr ?? '');
    }
}
const scriptPath = `${root}/environment/login_screen_helper/theme-my-gnome-login-screen.sh`;
const runHelper = (systemRoot, ...argv) => new HelperRunner(systemRoot).run(['pkexec', '/bin/sh', scriptPath, ...argv]);
const gdm = new DisplayManager('gdm', 'GDM (GNOME)', true, false, '');
const loginSetup = () => {
    const loginRoot = GLib.dir_make_tmp('theme-my-gnome-XXXXXX');
    files.makeDirectories(`${loginRoot}/etc/systemd/system`);
    GLib.spawn_command_line_sync(`ln -s /usr/lib/systemd/system/gdm.service ${loginRoot}/etc/systemd/system/display-manager.service`);
    const configuration = new Configuration({ HOME: `${loginRoot}/home`, XDG_DATA_DIRS: `${system}/usr-share`, THEME_MY_GNOME_SYSTEM_ROOT: loginRoot });
    const runner = new HelperRunner(loginRoot);
    const permission = { allowed: false, loginScreenUnattended() { return this.allowed; } };
    const helper = new LoginScreenHelper(runner, files, loginRoot, scriptPath, 'tester');
    const login = new backends.LoginScreen(configuration, gdm, helper, permission, iconThemes, math, fonts, { exists: () => false, run: () => new CommandResult(1, '', '') }, files);
    return { loginRoot, runner, permission, helper, login };
};
check('GDM is detected', (() => { const { loginRoot } = loginSetup(); const found = new DisplayManagerDetector(loginRoot, files).detect(); files.removeTree(loginRoot); return found.key === 'gdm' && found.supportsAppearance && !found.supportsBackground; })());

for (const { scheme, accent, icons, cursor, arguments: wanted } of parity.login_requests) {
    const { loginRoot, login } = loginSetup();
    const appearance = appearances.create();
    appearance.themes.colorScheme = scheme;
    appearance.colors.accent = accent;
    appearance.icons.theme = icons;
    appearance.cursors.theme = cursor;
    appearance.fonts.interface = { family: 'NoSuchFamilyAnywhere', size: 10.5 };
    same(`login request for ${scheme}`, login.request(appearance, synchronization.toolkits(appearance)), wanted);
    files.removeTree(loginRoot);
}

{
    const { loginRoot, runner, login } = loginSetup();
    const originalLogin = login.snapshotSettings();
    files.writeText(`${loginRoot}/etc/dconf/db/gdm.d/90-chameleon`, "[org/gnome/desktop/interface]\naccent-color='red'\n");
    const appearance = appearances.create();
    appearance.themes.colorScheme = 'adwaita:dark';
    appearance.colors.accent = '#e66100';
    appearance.cursors.theme = 'Bibata';
    appearance.cursors.size = 32;
    appearance.icons.theme = 'Papirus';
    const choices = synchronization.toolkits(appearance);
    login.apply(appearance, choices);
    const dconf = files.readText(`${loginRoot}/etc/dconf/db/gdm.d/90-theme-my-gnome`) ?? '';
    check('GDM gets accent, style, cursor, icons and font', ["accent-color='orange'", "color-scheme='prefer-dark'", "cursor-theme='Bibata'", 'cursor-size=32', "icon-theme='Papirus-Dark'", "font-name='Cantarell 11'"].every(line => dconf.includes(line)), dconf);
    check("Chameleon's GDM settings are taken away", !files.exists(`${loginRoot}/etc/dconf/db/gdm.d/90-chameleon`));
    check('GDM gets a system database', (files.readText(`${loginRoot}/etc/dconf/profile/gdm`) ?? '').includes('system-db:gdm'));
    check('asked with the password', runner.prompts.length === 1 && runner.prompts[0][1] === '/bin/sh' && runner.prompts[0][4] === 'theme-my-gnome-login-screen');
    login.apply(appearance, choices);
    check('nothing asked again when nothing changed', runner.prompts.length === 1 && !login.hasChanges(appearance, choices));
    const themedLogin = login.snapshotSettings();
    login.restoreSettings(originalLogin);
    check('restoring the original removes the GDM override', !files.exists(`${loginRoot}/etc/dconf/db/gdm.d/90-theme-my-gnome`));
    check('restoring GDM invalidates the apply fingerprint', login.hasChanges(appearance, choices));
    login.restoreSettings(themedLogin);
    same('themed GDM settings round trip through a backup', files.readText(`${loginRoot}/etc/dconf/db/gdm.d/90-theme-my-gnome`), dconf);
    const prompts = runner.prompts.length;
    login.restoreSettings(themedLogin);
    check('restoring the same GDM state does not ask for authorization', runner.prompts.length === prompts);
    files.removeTree(loginRoot);
}

{
    const { loginRoot, runner, permission, helper, login } = loginSetup();
    for (const legacy of ['usr/local/libexec/chameleon-login-screen', 'etc/polkit-1/rules.d/50-chameleon-login-screen.rules'])
        files.writeText(`${loginRoot}/${legacy}`, 'legacy\n');
    helper.authorize();
    permission.allowed = true;
    const rule = files.readText(`${loginRoot}/etc/polkit-1/rules.d/50-theme-my-gnome-login-screen.rules`) ?? '';
    check('the rule lets this user run only the installed helper', rule.includes('"/usr/local/libexec/theme-my-gnome-login-screen"') && rule.includes('subject.user == "tester"') && rule.includes('subject.active'), rule);
    check('the installed helper is this one', files.readText(`${loginRoot}/usr/local/libexec/theme-my-gnome-login-screen`) === files.readText(scriptPath));
    check("Chameleon's helper and rule are gone with the permission given", !files.exists(`${loginRoot}/usr/local/libexec/chameleon-login-screen`) && !files.exists(`${loginRoot}/etc/polkit-1/rules.d/50-chameleon-login-screen.rules`));
    check('no password needed once allowed', !login.needsPassword());
    login.apply(appearances.create(), synchronization.toolkits(appearances.create()));
    check('runs the installed helper', runner.prompts[runner.prompts.length - 1][1] === `${loginRoot}/usr/local/libexec/theme-my-gnome-login-screen`);
    files.writeText(`${loginRoot}/usr/local/libexec/chameleon-login-screen`, 'legacy\n');
    helper.revoke();
    check('taking the permission back removes every helper and rule',
        ['usr/local/libexec/theme-my-gnome-login-screen', 'etc/polkit-1/rules.d/50-theme-my-gnome-login-screen.rules', 'usr/local/libexec/chameleon-login-screen'].every(path => !files.exists(`${loginRoot}/${path}`)));
    files.removeTree(loginRoot);
}

{
    const refusalRoot = GLib.dir_make_tmp('theme-my-gnome-XXXXXX');
    const base = ['apply', '--manager', 'gdm', '--accent', '#3584e4', '--accent-foreground', '#ffffff', '--gnome-accent', 'blue'];
    for (const extra of [['--manager', 'sddm'], ['--image', '/tmp/beach.png'], ['--cursor-theme', '../../etc'], ['--font-name', 'Inter 12\n[Extra]'], ['--accent', 'red'],
        ['--gdm-colors', '#10202a,#162c38,#22394a,#2b4557,#e6f2f5,red/g;s/x/y'], ['--color-scheme', 'light; rm -rf /']]) {
        const done = runHelper(refusalRoot, ...base, ...extra);
        check(`helper refuses ${extra.join(' ')}`, done.exitCode !== 0 && !files.exists(`${refusalRoot}/etc`), done.stderr);
    }
    files.removeTree(refusalRoot);
}

// ── Actions: folder colors, capturing the current look, schemes, backups and profiles ──
const actions = await import(`file://${root}/actions/index.js`);
const { Logger } = await import(`file://${root}/logger/index.js`);
{
    const home = GLib.dir_make_tmp('theme-my-gnome-XXXXXX');
    const actionConfiguration = new Configuration({ HOME: home, XDG_DATA_DIRS: `${system}/usr-share` });
    const commands = [];
    const folderBuilder = new actions.FolderThemeBuilder(actionConfiguration, iconThemes, recolorer, { run: argv => { commands.push(argv); return new CommandResult(0, '', ''); } }, files);
    const name = folderBuilder.build('Folders', '#e66100');
    check('folder theme named after its base, color and format', name === parity.folder_theme.name, name);
    const themeDirectory = `${home}/.local/share/icons/${name}`;
    same('folder theme files', Object.fromEntries(walk(themeDirectory).map(([file, path]) => [file, files.readText(path)])), Object.fromEntries(Object.entries(parity.folder_theme.files).sort()));
    check('icon cache refreshed', commands.length === 1 && commands[0][0] === 'gtk-update-icon-cache' && commands[0][3].endsWith(`/${name}`));
    check('built once', folderBuilder.build('Folders', '#e66100') === name && commands.length === 1);
    check('no staging left', files.list(`${home}/.local/share/icons`).length === 1);
    let refused = false;
    try { folderBuilder.build(name, '#e66100'); } catch (error) { refused = error.message.includes('regular icon theme'); }
    check('a folder theme is not a base', refused);
    files.removeTree(home);
}
{
    const home = GLib.dir_make_tmp('theme-my-gnome-XXXXXX');
    for (const [relativePath, text] of Object.entries(parity.capture_seeds))
        files.writeText(`${home}/${relativePath}`, text);
    files.writeText(`${home}/.local/share/icons/Chameleon-Folders-0123456789abcdef/index.theme`, '[Icon Theme]\nX-Chameleon-Base=Papirus-Dark\nDirectories=48x48/places\n');
    const captureConfiguration = new Configuration({ HOME: home, XDG_DATA_DIRS: `${system}/usr-share` });
    const captureSettings = new MemorySettings();
    const captureTiling = new MemoryTiling();
    for (const [key, value] of Object.entries(parity.capture_settings)) {
        if (key.startsWith('org.gnome.shell.extensions.tile-my-gnome/'))
            captureTiling.values[key.split('/')[1]] = value;
        else
            captureSettings.values[key] = value;
    }
    const captureDirectories = new catalogs.ThemeDirectories(captureConfiguration, files);
    const captureIcons = new catalogs.IconThemes(captureDirectories, files, ini, sorting);
    const captureOwnSettings = new MemoryTiling();
    const capture = new actions.CaptureAppearance(captureConfiguration, captureSettings, captureOwnSettings, captureTiling, ini, captureIcons,
        new catalogs.IconFamilies(captureIcons, captureDirectories, files, sorting), fonts, gradient, appearances, files);
    same('captures the current look like Chameleon', JSON.parse(codec.dumps(capture.execute())).appearance, {
        ...parity.captured,
        applications: { ...parity.captured.applications, dock_radius: 0 },
    });
    // A scheme with its own generated theme carries the accent, and leaves it out of GTK 3's gtk.css.
    files.writeText(`${home}/.config/gtk-3.0/gtk.css`, '/* >>> theme-my-gnome >>> */\n/* theme-my-gnome-scheme: custom:glass */\n/* <<< theme-my-gnome <<< */\n');
    files.writeText(`${home}/.config/gtk-4.0/gtk.css`, '/* >>> theme-my-gnome >>> */\n@media (prefers-color-scheme: dark) {\n  :root { --accent-color: #f2391f; --accent-bg-color: #f2391f; --accent-fg-color: #ffffff; }\n}\n/* <<< theme-my-gnome <<< */\n');
    check('the exact accent is read from GTK 4 when GTK 3 leaves it out', capture.execute().colors.accent === '#f2391f');
    files.removeTree(home);
}
{
    const home = GLib.dir_make_tmp('theme-my-gnome-XXXXXX');
    const schemeConfiguration = new Configuration({ HOME: home });
    const saver = new actions.SaveCustomScheme(schemeConfiguration, new catalogs.CustomSchemes(schemeConfiguration, files, schemes, sorting), schemes, builder, math, files);
    const first = saver.execute({ name: 'My Glass!', background: '#10202A', surface: '#162c38', header: '#0b1820', text: '#e6f2f5', opacity: 75, blur: 30 });
    const second = saver.execute({ name: 'My Glass!', background: '#f4efe6', surface: '#fffaf2', header: '#e8dfd0', text: '#2b2620' });
    same('saved scheme slugs', [first.slug, second.slug], parity.saved_schemes.slugs);
    // The files are Chameleon's, but for the original every scheme now keeps, which is checked apart.
    const withoutOriginal = text => { const data = JSON.parse(text); delete data.original; return `${JSON.stringify(data, null, 2)}\n`; };
    same('saved scheme files', Object.fromEntries(walk(home).map(([file, path]) => [file, file.endsWith('.json') ? withoutOriginal(files.readText(path)) : files.readText(path)]).sort()), Object.fromEntries(Object.entries(parity.saved_schemes.files).sort()));
    check('a saved scheme keeps what it was made as', first.original.background === '#10202a' && first.original.opacity === 75 && second.original.background === '#f4efe6');
    const edited = saver.execute({ name: 'My Glass!', background: '#000000', surface: '#111111', header: '#222222', text: '#ffffff' }, first);
    check('editing keeps the original', edited.background === '#000000' && edited.original.background === '#10202a' && edited.original.blur === 30 && edited.slug === first.slug);
    const copied = saver.execute({ name: 'Breeze Dark', background: '#222222', surface: '#333333', header: '#444444', text: '#ffffff', original: { background: '#31363b', surface: '#232629', header: '#3b4045', text: '#eff0f1', opacity: 100, blur: 0 } });
    check('a copy of another scheme goes back to it', copied.original.background === '#31363b' && copied.background === '#222222');
    let unreadable = false;
    try { saver.execute({ name: 'Bad', background: '#ffffff', surface: '#ffffff', header: '#ffffff', text: '#eeeeee' }); } catch (error) { unreadable = error.message.includes('contrast'); }
    check('unreadable schemes are refused', unreadable);
    new actions.DeleteCustomScheme(schemeConfiguration, new catalogs.CustomSchemes(schemeConfiguration, files, schemes, sorting), files).execute(first);
    check('deleting a scheme takes its KDE scheme too', !files.exists(`${home}/.local/share/color-schemes/Custom-my-glass.colors`) && !files.exists(`${home}/.local/share/theme-my-gnome/schemes/my-glass.json`));
    files.removeTree(home);
}
{
    const home = GLib.dir_make_tmp('theme-my-gnome-XXXXXX');
    const backupConfiguration = new Configuration({ HOME: home });
    const managed = `${home}/.config/example.conf`;
    const missing = `${home}/.config/later.conf`;
    const settingsSeen = [];
    const fake = (key, available = true) => ({
        key, label: key, description: '', isAvailable: () => available, managedFiles: () => [managed, missing],
        snapshotSettings: () => ({ [`${key}/value`]: 'old' }), restoreSettings: values => settingsSeen.push([key, values]),
        apply: appearance => { if (key === 'broken') throw new Error('boom'); files.writeText(managed, `applied ${appearance.icons.theme}\n`); files.writeText(missing, 'new\n'); },
    });
    const backendsUsed = [fake('first'), fake('broken'), fake('away', false)];
    files.writeText(managed, 'before\n');
    const history = new actions.BackupHistory(backupConfiguration, files);
    const create = new actions.CreateBackup(backupConfiguration, backendsUsed, files, history);
    history.prune();
    same('a new installation has no backups', history.list(), []);
    const logger = new Logger('test');
    logger.error = () => {};
    const apply = new actions.ApplyAppearance(backendsUsed, synchronization, { build: (variant, color) => `${variant}+${color}` }, create, appearances, logger);
    const look = appearances.create();
    look.name = 'Glass';
    look.icons.theme = 'Papirus';
    const report = apply.execute(look);
    const backups = history.list();
    check('the first apply makes exactly one automatic backup', backups.length === 1
        && backups[0].label === 'Before applying “Glass”' && report.backupIdentifier === backups[0].identifier
        && !files.exists(`${backupConfiguration.backupsDirectory}/original`), JSON.stringify(backups));
    same('each target reported', report.results.map(result => [result.target, result.succeeded]), [['folder_colors', true], ['first', true], ['broken', false]]);
    check('targets get the recolored folders', (files.readText(managed) ?? '').startsWith('applied Papirus'), files.readText(managed));
    const manifest = JSON.parse(files.readText(`${backups[0].path}/manifest.json`));
    same('the snapshot records the files and settings before applying', [manifest.automatic, manifest.files, Object.keys(manifest.settings)],
        [true, [{ path: managed, existed: true, stored: '0000' }, { path: missing, existed: false, stored: '0001' }], ['first', 'broken']]);
    const restore = new actions.RestoreBackup(backupConfiguration, backendsUsed, files, logger, history);
    restore.execute(backups[0].identifier);
    same('restoring does not create another backup', history.list().map(entry => entry.identifier), [backups[0].identifier]);
    check('restoring brings files back and takes new ones away', files.readText(managed) === 'before\n' && !files.exists(missing));
    same('restoring gives targets their settings', settingsSeen.map(([key]) => key), ['first', 'broken']);
    const prepared = apply.backup(look);
    apply.execute(look, new Set(), prepared);
    same('applying with a backup taken before the GDM prompt does not take a second backup',
        history.list().map(backup => backup.identifier), [prepared, backups[0].identifier]);
    {
        // Backups made while the extension was still called Tiling My GNOME keep its settings under the old key.
        const legacy = `${backupConfiguration.backupsDirectory}/legacy-tiling`;
        files.writeText(`${legacy}/manifest.json`, JSON.stringify({ identifier: 'legacy-tiling', automatic: true, files: [], settings: { tiling_my_gnome: { 'border-radius': '14' } } }));
        const tile = new MemoryTiling();
        new actions.RestoreBackup(backupConfiguration, [new backends.TileMyGnome(tile, gradient)], files, logger, history).execute('legacy-tiling');
        check('a backup from before the Tile My GNOME rename restores its window borders', tile.values['border-radius'] === '14', JSON.stringify(tile.values));
        files.removeTree(legacy);
    }
    const directory = backupConfiguration.backupsDirectory;
    files.writeText(`${directory}/original/manifest.json`, JSON.stringify({ is_original: true, automatic: false, files: [] }));
    files.writeText(`${directory}/manual/manifest.json`, JSON.stringify({ automatic: false, files: [] }));
    files.writeText(`${directory}/unrecognized/notes.txt`, 'Leave this alone');
    for (let index = 1; index <= 12; index++) {
        const day = String(index).padStart(2, '0');
        files.writeText(`${directory}/old-${day}/manifest.json`, JSON.stringify({
            automatic: true, files: [], created_at: `2020-01-${day}T00:00:00`, label: `Old ${index}`,
        }));
    }
    for (const retired of ['original', 'manual', 'old-01']) {
        let refused = false;
        try { restore.execute(retired); } catch (error) { refused = error.message.includes('does not exist'); }
        check(`retired backup ${retired} cannot be restored even before startup cleanup`, refused);
    }
    history.prune();
    check('the upgrade retires original, manual and excess automatic backups',
        ['original', 'manual', 'old-01', 'old-02', 'old-03'].every(name => !files.exists(`${directory}/${name}`))
        && files.isFile(`${directory}/unrecognized/notes.txt`) && history.list().length === 10);
    for (let index = 1; index <= 12; index++)
        create.execute(`Automatic ${index}`);
    same('each apply rotates the history to the ten newest automatic backups',
        history.list().map(backup => backup.label), Array.from({ length: 10 }, (_, index) => `Automatic ${12 - index}`));
    check('the limit applies to the saved files, not only the list',
        files.list(directory).filter(name => name !== 'unrecognized').length === 10);
    const gtk = new backends.GtkSchemeTheme(backupConfiguration, gtkThemes, builder, accentRules, files);
    let stylesheet = '';
    let blur = '{"radius":12}';
    const styles = { load: path => stylesheet = path, clear: () => stylesheet = '', current: () => stylesheet };
    const shell = new backends.GnomeShellTheme(backupConfiguration, `${root}/backends/gnome_shell_theme/overview.css.in`,
        `${root}/backends/gnome_shell_theme/shell.css.in`, math, files, styles, { shellBlur: () => blur, setShellBlur: value => blur = value });
    shell.apply(look, synchronization.toolkits(look));
    const savedStylesheet = stylesheet;
    const gtkAsset = `${backupConfiguration.dataHome}/themes/ThemeMyGnome-GTK-saved/gtk-3.0/base/gtk.css`;
    files.writeText(gtkAsset, '/* saved base */');
    const visualTargets = [gtk, shell];
    const visual = new actions.CreateBackup(backupConfiguration, visualTargets, files, history).execute('Visual settings');
    files.removeTree(savedStylesheet);
    files.removeTree(gtkAsset);
    styles.clear();
    blur = '';
    const restored = new actions.RestoreBackup(backupConfiguration, visualTargets, files, logger, history).execute(visual.identifier);
    check('a backup restores the generated GTK assets and the Shell stylesheet and blur',
        restored.failures.length === 0 && files.readText(gtkAsset) === '/* saved base */'
        && stylesheet === savedStylesheet && files.isFile(stylesheet) && blur === '{"radius":12}');
    files.removeTree(home);
}
{
    const home = GLib.dir_make_tmp('theme-my-gnome-XXXXXX');
    const profileConfiguration = new Configuration({ HOME: home });
    const save = new actions.SaveProfile(profileConfiguration, codec, files);
    const look = appearances.create();
    look.name = 'Évening Glow!';
    look.colors.accent = '#e66100';
    const saved = save.execute(look);
    check('profiles are named by slug', saved.path.endsWith('/theme-my-gnome/profiles/vening-glow.json'), saved.path);
    const exported = new actions.ExportProfile(codec, files).execute(look, `${home}/out/share.txt`);
    check('exports end in .json', exported === `${home}/out/share.json`);
    const untitled = appearances.create();
    files.writeText(`${home}/Night Owl.json`, codec.dumps(untitled));
    const imported = new actions.ImportProfile(codec, save, files).execute(`${home}/Night Owl.json`);
    check('imported untitled profiles take the file name', imported.name === 'Night Owl');
    const listed = new actions.ListProfiles(profileConfiguration, files).execute();
    // Sorted as Chameleon sorted them: by code point, so accented names come last.
    same('profiles listed by name', listed.map(profile => profile.name), ['Night Owl', 'Évening Glow!']);
    check('a profile loads back', new actions.LoadProfile(codec, files).execute(listed[1]).colors.accent === '#e66100');
    new actions.DeleteProfile(files).execute(listed[0]);
    check('a profile can be deleted', new actions.ListProfiles(profileConfiguration, files).execute().length === 1);
    files.removeTree(home);
}

// ── Reopening apps around a change: desktop entries, /proc, windows ──────
const { AppProcesses } = await import(`file://${root}/environment/index.js`);
{
    const home = GLib.dir_make_tmp('theme-my-gnome-XXXXXX');
    const reopenConfiguration = new Configuration({ HOME: home, XDG_DATA_DIRS: `${home}/none` });
    const entryFile = (name, text) => files.writeText(`${home}/.local/share/applications/${name}`, `[Desktop Entry]\nType=Application\n${text}`);
    entryFile('org.gnome.Calculator.desktop', 'Name=Calculator\nExec=gnome-calculator %U\nCategories=GNOME;Utility;\n');
    entryFile('firefox.desktop', 'Name=Firefox\nExec=firefox %u\nStartupWMClass=Navigator\n');
    entryFile('org.gnome.Console.desktop', 'Name=Console\nExec=kgx\nCategories=System;TerminalEmulator;\n');
    entryFile('org.gnome.Nautilus.desktop', 'Name=Files\nExec=nautilus --new-window\n');
    entryFile('org.kde.dolphin.desktop', 'Name=Dolphin\nExec=dolphin %u\n');
    entryFile('bitwarden.desktop', 'Name=Bitwarden\nExec=bitwarden\n');
    entryFile('org.gnome.Software.desktop', 'Name=Software\nExec=gnome-software %U\n');
    entryFile('org.keepassxc.KeePassXC.desktop', 'Name=KeePassXC\nExec=keepassxc\n');
    entryFile('org.gnome.Ptyxis.desktop', 'Name=Ptyxis\nExec=ptyxis\nCategories=TerminalEmulator;\n');
    const entries = new catalogs.DesktopEntries(reopenConfiguration, ini, files);
    const calculator = entries.find('org.gnome.Calculator.desktop');
    check('desktop entries by id', calculator?.name === 'Calculator' && eq(calculator.command, ['gnome-calculator']));
    check('desktop entries without the suffix', entries.find('org.gnome.Calculator')?.path === calculator.path);
    check('desktop entries by window class', entries.find('Navigator')?.name === 'Firefox');
    check('desktop entries keep categories', entries.find('org.gnome.Console').categories.includes('TerminalEmulator'));
    check('unknown apps have no entry', entries.find('no.such.App') === null);

    const proc = `${home}/proc`;
    const processFolder = (pid, libraries, unit = `app-gnome-x-${pid}.scope`, command = 'x', executable = '') => {
        files.writeText(`${proc}/${pid}/maps`, `/usr/lib/${libraries}.so\n`);
        files.writeText(`${proc}/${pid}/cgroup`, `0::/user.slice/user@1000.service/app.slice/${unit}\n`);
        files.writeText(`${proc}/${pid}/cmdline`, `${command.split(' ').join('\0')}\0`);
        files.writeText(`${proc}/${pid}/stat`, `${pid} (x y) S 1 2 3\n`);
        if (executable)
            Gio.File.new_for_path(`${proc}/${pid}/exe`).make_symbolic_link(executable, null);
    };
    /** Virtual time: every wait passes at once. */
    class FakeClock {
        constructor() { this.time = 0; }
        now() { return this.time; }
        sleep(milliseconds) { this.time += milliseconds; return Promise.resolve(); }
    }
    /** Kills by taking the process's folder away, unless it is stuck. */
    class FakeControl {
        constructor(stuck = new Set()) { this.stuck = stuck; this.calls = []; this.killed = []; this.terminated = []; }
        kill(pids) { this.killed.push(...pids); for (const pid of pids) if (!this.stuck.has(pid)) files.removeTree(`${proc}/${pid}`); }
        terminate(pids) { this.terminated.push(...pids); for (const pid of pids) if (!this.stuck.has(pid)) files.removeTree(`${proc}/${pid}`); }
        stopUnit(unit) { this.calls.push(['stop', unit]); }
        startUnit(unit) { this.calls.push(['start', unit]); }
        resetFailedUnit(unit) { this.calls.push(['reset-failed', unit]); }
    }
    class FakeWindows {
        constructor(listed) { this.listed = listed; this.closed = []; this.placed = []; this.cancelled = []; this.ready = new Set(); }
        windows() { return this.listed; }
        close(apps) { this.closed.push([...apps]); }
        place(plan) {
            this.placed.push(plan.map(window => window.app));
            let cancelled = false;
            return {
                placed: () => plan.every(saved => this.ready.has(saved)),
                cancel: () => {
                    if (!cancelled)
                        this.cancelled.push(...plan.filter(saved => !this.ready.has(saved)));
                    cancelled = true;
                },
            };
        }
    }
    class FakeLauncher {
        constructor(windows) { this.windows = windows; this.opened = []; this.started = []; this.commands = []; }
        open(relaunch) {
            this.opened.push(relaunch.app);
            this.commands.push([...relaunch.command]);
            for (const saved of relaunch.windows)
                this.windows.ready.add(saved);
        }
        startInBackground(command) { this.started.push([...command]); }
    }
    const window = (app, pid) => ({ app, pid, x: 10, y: 20, width: 300, height: 200, workspace: 1, maximized: false, fullscreen: false, minimized: false });
    const uid = new Gio.Credentials().get_unix_user();
    const setup = ({ listed = [], stuck = new Set(), autostart = [], firefox = null, chromium = null, restartRules = [] } = {}) => {
        const clock = new FakeClock();
        const control = new FakeControl(stuck);
        const windows = new FakeWindows(listed);
        const launcher = new FakeLauncher(windows);
        const processes = new AppProcesses(files, control, clock, uid, -1, proc);
        return { clock, control, windows, launcher, processes, reopen: new actions.ReopenApps(windows, entries, processes, launcher, clock, files, autostart, firefox, chromium, () => restartRules) };
    };

    {
        entryFile('chatgpt.desktop', 'Name=ChatGPT\nExec=chatgpt %U\nStartupWMClass=ChatGPT\n');
        const picker = `${home}/picker/index.mjs`;
        const wrapper = `${home}/run-picker.sh`;
        files.writeText(wrapper, '#!/usr/bin/bash\n');
        GLib.spawn_sync(null, ['/usr/bin/chmod', '+x', wrapper], null, 0, null);
        const worker = `${home}/worker.sh`;
        const restartRules = [
            { app: 'chatgpt.desktop', process: picker, command: `${wrapper} picker`, background: false },
            { app: '', process: worker, command: '/usr/bin/true background', background: true },
            { app: 'bitwarden.desktop', process: '', command: '/usr/bin/true bitwarden', background: false },
        ];
        processFolder(201, 'electron', 'session.scope', 'ChatGPT', '/opt/chatgpt/ChatGPT');
        processFolder(202, 'node', 'session.scope', 'node picker/index.mjs', '/usr/bin/node');
        Gio.File.new_for_path(`${proc}/202/cwd`).make_symbolic_link(home, null);
        processFolder(203, 'node', 'session.scope', 'node other.mjs', '/usr/bin/node');
        processFolder(204, 'bash', 'session.scope', `bash ${worker}`, '/usr/bin/bash');
        processFolder(205, 'bash', 'session.scope', `bash ${wrapper} picker`, '/usr/bin/bash');
        processFolder(206, 'bash', 'session.scope', `bash ${wrapper} other`, '/usr/bin/bash');
        const saved = window('ChatGPT', 201);
        const { reopen, windows, launcher, control } = setup({ listed: [saved], restartRules });
        const noWindow = reopen.candidates(false, [], true);
        same('background rules preserve ChatGPT window state and find scripts outside desktop scopes',
            noWindow.map(plan => [plan.app, plan.pids, plan.command]),
            [['chatgpt.desktop', [201, 202, 205], []], [worker, [204], ['/usr/bin/true', 'background']]]);
        const plans = reopen.candidates(false, [saved], true);
        same('custom rules skip closed apps and pick the correct processes', plans.map(plan => [plan.app, plan.pids]),
            [['chatgpt.desktop', [201, 202, 205]], [worker, [204]]]);
        check('the configured wrapper takes precedence over the desktop entry', plans[0].desktopFile === '' && plans[0].windows[0] === saved);
        await reopen.around(plans, async () => {
            same('custom processes and a still-starting wrapper are stopped before the theme changes', control.killed, [201, 202, 205, 204]);
            same('the wrapper has not started while applying the theme', launcher.commands, []);
        });
        same('the wrapper opens once and restores the previous window', [launcher.commands, windows.placed],
            [[[wrapper, 'picker']], [['ChatGPT']]]);
        same('the running script starts again without a window', launcher.started, [['/usr/bin/true', 'background']]);
        files.removeTree(`${proc}/203`);
        files.removeTree(`${proc}/206`);
    }

    processFolder(1, 'libadwaita-1');
    processFolder(2, 'libQt6Widgets');
    processFolder(3, 'libadwaita-1');
    processFolder(4, 'libgtk-3');
    processFolder(6, 'libadwaita-1');
    // A process under another: what a terminal runs.
    const childProcess = (pid, name, parent) => files.writeText(`${proc}/${pid}/stat`, `${pid} (${name}) S ${parent} 2 3\n`);
    childProcess(30, 'bash', 3);
    childProcess(31, 'cargo', 30);
    {
        const { reopen } = setup({ listed: [window('org.gnome.Nautilus.desktop', 1), window('org.kde.dolphin', 2), window('org.gnome.Console.desktop', 3),
            window('bitwarden.desktop', 4), window('unknown.App', 6)] });
        same('only apps that need a restart and can come back are offered, and no terminal running a command',
            reopen.candidates().filter(relaunch => !relaunch.background).map(relaunch => [relaunch.app, relaunch.name, relaunch.pids]),
            [['org.gnome.Nautilus.desktop', 'Files', [1]], ['org.kde.dolphin', 'Dolphin', [2]]]);
    }
    files.removeTree(`${proc}/31`);
    processFolder(7, 'libadwaita-1');
    childProcess(32, 'ptyxis-agent', 7);
    childProcess(33, 'zsh', 32);
    {
        const { reopen } = setup({ listed: [window('org.gnome.Console.desktop', 3), window('org.gnome.Ptyxis.desktop', 7)] });
        same('terminals whose shells only wait for a command are reopened',
            reopen.candidates().filter(relaunch => !relaunch.background).map(relaunch => relaunch.app), ['org.gnome.Console.desktop', 'org.gnome.Ptyxis.desktop']);
    }
    files.removeTree(proc);

    // OBS must finish its normal shutdown so it does not report a crash at the next start.
    entryFile('com.obsproject.Studio.desktop', 'Name=OBS Studio\nExec=obs\n');
    processFolder(70, 'libQt6Widgets', 'app-gnome-com.obsproject.Studio-70.scope', 'obs', '/usr/bin/obs');
    {
        const { reopen, control, launcher } = setup({ listed: [window('com.obsproject.Studio.desktop', 70)] });
        let endedBeforeApply = false;
        await reopen.around(reopen.candidates(), async () => { endedBeforeApply = !files.exists(`${proc}/70`); });
        check('OBS: gracefully ends before applying and reopens without a forced kill', endedBeforeApply
            && eq(control.terminated, [70]) && control.killed.length === 0 && eq(launcher.opened, ['com.obsproject.Studio.desktop']));
        processFolder(72, 'other', 'app-gnome-obs-cli-72.scope', 'obs-cli', '/usr/bin/obs-cli');
        check('OBS: does not match a missing process or an unrelated tool', !reopen.isObs(70)
            && !reopen.isObs(72) && !reopen.isObs(0));
        processFolder(71, 'libQt6Widgets', 'app-gnome-com.obsproject.Studio-71.scope', 'obs', '/app/bin/obs (deleted)');
        check('OBS: recognizes an updated Flatpak binary', reopen.isObs(71));
        const stuck = setup({ listed: [window('com.obsproject.Studio.desktop', 71)], stuck: new Set([71]) });
        await stuck.reopen.around(stuck.reopen.candidates(), async () => {});
        check('OBS: an unresponsive instance is not killed or reopened twice', eq(stuck.control.terminated, [71])
            && stuck.control.killed.length === 0 && stuck.launcher.opened.length === 0);
    }
    files.removeTree(proc);

    // Chromium must save its session before reopening with the newly generated theme.
    entryFile('chromium.desktop', 'Name=Chromium\nExec=chromium %U\n');
    processFolder(60, 'chromium', 'app-gnome-chromium-60.scope', 'chromium --user-data-dir=/tmp/chromium-profile --load-extension=/tmp/other', '/usr/lib/chromium/chromium');
    {
        const session = new actions.ChromiumSession('/tmp/theme');
        const { reopen, control, launcher, windows: shown } = setup({ listed: [window('chromium.desktop', 60), window('chromium.desktop', 60)], chromium: session });
        const relaunches = reopen.candidates();
        check('chromium: groups all browser windows for one restart', relaunches.length === 1 && relaunches[0].windows.length === 2);
        await reopen.around(relaunches, async () => {});
        same('chromium: terminates gracefully and reopens with session and both extensions',
            [control.terminated, control.killed, launcher.commands, shown.placed],
            [[60], [], [['chromium', '--user-data-dir=/tmp/chromium-profile', '--restore-last-session', '--load-extension=/tmp/other,/tmp/theme']], [['chromium.desktop', 'chromium.desktop']]]);
        check('chromium: ignores other browsers and sandboxed installations', !session.isChromium('/usr/lib/firefox/firefox') && !session.isChromium('/app/chromium/chromium'));
        processFolder(61, 'chromium', 'app-gnome-chromium-61.scope', 'chromium --user-data-dir=/tmp/second', '/usr/lib/chromium/chromium');
        processFolder(62, 'chromium', 'app-gnome-chromium-62.scope', 'chromium --user-data-dir=/tmp/third', '/usr/lib/chromium/chromium');
        const separate = setup({ listed: [window('chromium.desktop', 61), window('chromium.desktop', 62)], chromium: session });
        const separateRelaunches = separate.reopen.candidates();
        check('chromium: independent browser instances retain their own data directories', separateRelaunches.length === 2
            && separateRelaunches[0].command.includes('--user-data-dir=/tmp/second') && separateRelaunches[1].command.includes('--user-data-dir=/tmp/third'));
        files.removeTree(`${proc}/62`);
        const stuck = setup({ listed: [window('chromium.desktop', 61)], stuck: new Set([61]), chromium: session });
        await stuck.reopen.around(stuck.reopen.candidates(), async () => {});
        check('chromium: an unresponsive browser is never killed or opened a second time',
            eq(stuck.control.terminated, [61]) && stuck.control.killed.length === 0 && stuck.launcher.opened.length === 0);
    }
    files.removeTree(proc);

    const autostart = `${home}/autostart`;
    files.writeText(`${autostart}/org.keepassxc.KeePassXC.desktop`, '[Desktop Entry]\nExec=keepassxc\n');
    processFolder(10, 'libadwaita-1', 'app-gnome-org.gnome.Software-10.scope', 'gnome-software --gapplication-service');
    processFolder(11, 'libadwaita-1', 'dbus-:1.2-org.gnome.Nautilus@0.service', 'nautilus --gapplication-service');
    processFolder(12, 'libQt6Widgets', 'app-flatpak-org.keepassxc.KeePassXC-12.scope', 'keepassxc');
    processFolder(13, 'libadwaita-1', 'app-gnome-org.gnome.Calculator-13.scope', 'gnome-calculator');
    processFolder(14, 'libadwaita-1', 'app-org.gnome.Ptyxis-14.scope', 'ptyxis --gapplication-service');
    processFolder(15, 'libgtk-3.so.0', 'app-gnome-org.gnome.Evolution\\x2dalarm\\x2dnotify-15.scope', 'evolution-alarm-notify');
    processFolder(16, 'libadwaita-1', 'xdg-desktop-portal-gnome.service', 'xdg-desktop-portal-gnome');
    processFolder(17, 'libQt6Widgets', 'app-org.kde.dolphin@autostart.service', 'dolphin --daemon');
    processFolder(18, 'libadwaita-1', 'app-gnome-org.gnome.Software-10.scope', 'gnome-software-helper');
    processFolder(19, 'libadwaita-1', 'org.gnome.Shell.Extensions.service', 'gjs');
    processFolder(20, 'libadwaita-1', 'dbus-:1.2-org.gnome.Shell.Extensions@3.service', 'gjs -m prefs');
    {
        const { reopen } = setup({ listed: [window('org.gnome.Calculator.desktop', 13)], autostart: [autostart] });
        // Software and Dolphin come back in the background as they ran; KeePassXC as it starts at login; Files when
        // D-Bus next needs it. The calculator has a window; terminals, GTK 3 apps and desktop services are left alone.
        same('apps in the background are found through their systemd unit',
            reopen.candidates().filter(relaunch => relaunch.background).map(relaunch => [relaunch.name, relaunch.pids, relaunch.command]),
            [['Software', [10, 18], ['gnome-software', '--gapplication-service']], ['Files', [11], []], ['KeePassXC', [12], ['keepassxc']], ['Dolphin', [17], ['dolphin', '--daemon']]]);
    }
    files.removeTree(proc);

    // GNOME Software as systemd runs it at login: a service of its own, known by its program, started again by systemd.
    processFolder(21, 'libadwaita-1', 'gnome-software.service', '/usr/bin/gnome-software --gapplication-service');
    {
        const { reopen, control, launcher } = setup();
        const relaunches = reopen.candidates();
        same('an app running as its own service is found by its program',
            relaunches.map(relaunch => [relaunch.name, relaunch.pids, relaunch.command, relaunch.service]), [['Software', [21], [], 'gnome-software.service']]);
        await reopen.around(relaunches, async () => {});
        same('and its service is stopped, then started again', [control.calls, launcher.started],
            [[['stop', 'gnome-software.service'], ['reset-failed', 'gnome-software.service'], ['start', 'gnome-software.service']], []]);
    }
    files.removeTree(proc);

    // EasyEffects with its window closed, started by a bare command: its unit names no app, so it is known by its program,
    // and comes back as it starts at login, in the background, rather than with the window its menu command opens.
    entryFile('com.github.wwmm.easyeffects.desktop', 'Name=Easy Effects\nExec=easyeffects\n');
    processFolder(50, 'libQt6Widgets', "app-gnome-\\x27\\x2fusr\\x2fbin\\x2feasyeffects\\x27-50.scope", '/usr/bin/easyeffects');
    processFolder(51, 'libQt6Widgets', 'app-gnome-python3-51.scope', 'python3 /usr/bin/easyeffects');
    entryFile('org.gnome.goa-daemon.desktop', 'Name=Online Accounts\nExec=/usr/lib/goa-daemon\nNoDisplay=true\n');
    processFolder(53, 'libgtk-4.so', 'dbus-:1.2-org.gnome.OnlineAccounts@0.service', '/usr/lib/goa-daemon');
    {
        const atLogin = `${home}/autostart-easyeffects`;
        files.writeText(`${atLogin}/com.github.wwmm.easyeffects.desktop`, '[Desktop Entry]\nExec=easyeffects --hide-window --service-mode\n');
        const { reopen, control, launcher } = setup({ autostart: [atLogin] });
        const relaunches = reopen.candidates();
        same('an app in the background in a unit that names no app is known by its program, never through an interpreter nor for D-Bus',
            relaunches.map(relaunch => [relaunch.name, relaunch.pids, relaunch.command, relaunch.background]),
            [['Easy Effects', [50], ['easyeffects', '--hide-window', '--service-mode'], true]]);
        await reopen.around(relaunches, async () => {});
        same('and it is ended and started again in the background, as at login', [control.killed, launcher.started],
            [[50], [['easyeffects', '--hide-window', '--service-mode']]]);
        files.writeText(`${home}/autostart-off/com.github.wwmm.easyeffects.desktop`, '[Desktop Entry]\nExec=easyeffects --hide-window\nHidden=true\n');
        processFolder(52, 'libQt6Widgets', 'app-gnome-com.github.wwmm.easyeffects-52.scope', 'easyeffects');
        same('a start at login the user turned off is not used, nor the command that opens its window',
            setup({ autostart: [`${home}/autostart-off`, atLogin] }).reopen.candidates().map(relaunch => [relaunch.name, relaunch.command]), [['Easy Effects', []]]);
        files.removeTree(atLogin);
        files.removeTree(`${home}/autostart-off`);
    }
    files.removeTree(proc);

    // Firefox reads its stylesheets once: it is ended and opened again, told to restore its windows and tabs.
    processFolder(40, 'libxul', 'app-gnome-firefox-40.scope', 'firefox', '/usr/lib/firefox/firefox');
    processFolder(41, 'libxul', 'app-gnome-firefox-40.scope', 'firefox -contentproc', '/usr/lib/firefox/firefox');
    processFolder(42, 'libxul', 'app-gnome-thunderbird-42.scope', 'thunderbird', '/usr/lib/thunderbird/thunderbird');
    {
        const running = `${home}/firefox/running`;
        const closed = `${home}/firefox/closed`;
        files.writeText(`${running}/prefs.js`, 'user_pref("browser.startup.page", 1);');
        Gio.File.new_for_path(`${running}/lock`).make_symbolic_link('127.0.0.1:+40', null);
        files.writeText(`${closed}/prefs.js`, 'user_pref("browser.startup.page", 1);\n');
        const session = new actions.FirefoxSession({ directories: () => [running, closed] }, files);
        check('Firefox is known by its program wherever it is installed, also once updated', session.isFirefox('/usr/lib/firefox/firefox')
            && session.isFirefox('/app/lib/firefox/firefox (deleted)') && session.isFirefox('/snap/firefox/5000/usr/lib/firefox/firefox') && !session.isFirefox('/usr/lib/thunderbird/thunderbird'));
        const { reopen, control, windows: shown, launcher } = setup({ listed: [window('firefox.desktop', 40), window('firefox.desktop', 40)], firefox: session });
        const relaunches = reopen.candidates();
        same('Firefox is reopened with its windows, other Gecko apps are not',
            relaunches.map(relaunch => [relaunch.name, relaunch.pids, relaunch.windows.length, relaunch.background]), [['Firefox', [40], 2, false]]);
        same('without a session, Firefox is left open', setup({ listed: [window('firefox.desktop', 40)] }).reopen.candidates(), []);
        await reopen.around(relaunches, async () => {});
        same('Firefox is ended with what it left running, then opened once to restore both its windows in place', [control.killed, launcher.opened, shown.placed],
            [[40, 41], ['firefox.desktop'], [['firefox.desktop', 'firefox.desktop']]]);
        check('the profile it had open restores its session once, the closed one is left alone',
            files.readText(`${running}/prefs.js`) === 'user_pref("browser.startup.page", 1);\nuser_pref("browser.sessionstore.resume_session_once", true);\n'
            && files.readText(`${closed}/prefs.js`) === 'user_pref("browser.startup.page", 1);\n', files.readText(`${running}/prefs.js`));
        files.removeTree(`${home}/firefox`);
    }
    files.removeTree(proc);

    // The preferences service is managed through GNOME Shell and may have no launchable desktop entry.
    processFolder(22, 'libadwaita-1', 'dbus-:1.2-org.gnome.Shell.Extensions@3.service', 'gjs -m prefs');
    processFolder(24, 'libadwaita-1');
    {
        const saved = { ...window('org.gnome.Shell.Extensions.desktop', 22), title: 'Example preferences' };
        const normal = window('org.gnome.Calculator.desktop', 24);
        const { reopen, windows, launcher } = setup({ listed: [saved, window('gjs', 22), normal] });
        same('the preferences process is kept when excluded', reopen.candidates().map(relaunch => relaunch.app), [normal.app]);
        const relaunches = reopen.candidates(true);
        check('the preferences candidate keeps the saved window without a desktop entry', relaunches[0]?.windows[0] === saved);
        const preferences = relaunches.filter(relaunch => relaunch.app === saved.app);
        await reopen.around(preferences, async () => {}, () => null);
        check('unidentified preferences stay open', reopen.isRunning(preferences[0]));
        const open = launcher.open.bind(launcher);
        launcher.open = () => {};
        const pendingTitles = [];
        const switching = reopen.around(relaunches, async () => {}, window => async () => {
            pendingTitles.push(window.title);
            windows.ready.add(saved);
            return true;
        });
        for (let turn = 0; turn < 10; turn++)
            await Promise.resolve();
        same('preferences launch while normal windows are still pending', pendingTitles, [saved.title]);
        open(relaunches.find(relaunch => relaunch.app === normal.app));
        await switching;
        same('preferences placement uses the captured window and only the Shell launcher', [windows.placed, launcher.opened], [[[saved.app], [normal.app]], [normal.app]]);
        windows.ready.delete(saved);
        await reopen.around(preferences, async () => {}, () => async () => false);
        same('a rejected request cancels the unused preferences placement', windows.cancelled, [saved]);
    }
    files.removeTree(proc);

    processFolder(1, 'libadwaita-1');
    processFolder(2, 'libQt6Widgets');
    processFolder(3, 'libadwaita-1', 'gnome-software.service');
    processFolder(4, 'libadwaita-1');
    {
        const { reopen, clock, control, windows, launcher } = setup({ stuck: new Set([2]) });
        const relaunch = (app, pid, extra = {}) => ({ app, name: app, desktopFile: `/${app}.desktop`, command: ['x'], windows: [window(app, pid)], pids: pid ? [pid] : [], background: false, ...extra });
        const relaunches = [relaunch('quick', 1), relaunch('stuck', 2),
            relaunch('software', 3, { command: ['gnome-software', '--gapplication-service'], windows: [], background: true }),
            relaunch('files', 4, { command: [], windows: [], background: true }), relaunch('no-pid', 0)];
        const steps = [];
        const sleep = clock.sleep.bind(clock);
        clock.sleep = milliseconds => {
            if (clock.now() === 1250)
                files.removeTree(`${proc}/2`);
            return sleep(milliseconds);
        };
        const result = await reopen.around(relaunches, async () => { steps.push('applied'); return 'report'; });
        check('the change runs between ending and reopening', result === 'report' && eq(steps, ['applied']));
        same('apps are killed and windows without a process closed', [control.killed, windows.closed], [[1, 2, 3, 4], [['no-pid']]]);
        same('a service is stopped before the kill and forgiven after', control.calls, [['stop', 'gnome-software.service'], ['reset-failed', 'gnome-software.service']]);
        same('windows are put back, background apps started as they ran', [windows.placed, launcher.opened, launcher.started],
            [[['quick'], ['no-pid'], ['stuck']], ['quick', 'no-pid', 'stuck'], [['gnome-software', '--gapplication-service']]]);
        check('the watcher waits for a process that takes longer to exit and reopen', clock.now() >= 1400 && clock.now() < 1600, String(clock.now()));
    }
    files.removeTree(proc);

    processFolder(1, 'libadwaita-1', 'app-gnome-x-1.scope', 'x', '/usr/bin/gnome-software');
    processFolder(2, 'libadwaita-1', 'app-gnome-x-2.scope', 'x', '/usr/bin/python3.14');
    processFolder(7, 'libadwaita-1', 'app-gnome-x-7.scope', 'x', '/usr/bin/gnome-software');
    processFolder(8, 'libadwaita-1', 'app-gnome-x-8.scope', 'x', '/usr/bin/python3.14');
    {
        const { reopen, control } = setup();
        const background = (app, pid) => ({ app, name: app, desktopFile: `/${app}.desktop`, command: [], windows: [], pids: [pid], background: true });
        await reopen.around([background('software', 1), background('script', 2)], async () => {
            files.removeTree(`${proc}/1`);
            files.removeTree(`${proc}/2`);
        });
        // The new Software is ended; a Python process is not taken for the Python app that was closed.
        same('apps started again meanwhile are ended before reopening', control.killed, [1, 2, 7]);
    }
    files.removeTree(proc);

    {
        const { reopen, clock, windows, launcher } = setup();
        const first = window('files', 30);
        const second = window('files', 31);
        const preferences = window('org.gnome.Shell.Extensions.desktop', 32);
        const relaunch = (app, windows, pids = []) => ({ app, name: app, desktopFile: '/x', command: ['x'], windows, pids, background: false });
        launcher.open = () => {};
        const sleep = clock.sleep.bind(clock);
        clock.sleep = milliseconds => {
            if (clock.now() === 50)
                windows.ready.add(first);
            if (clock.now() === 1400)
                windows.listed.push({ ...second, pid: 40, x: 500 });
            if (clock.now() === 1850)
                windows.ready.add(second);
            return sleep(milliseconds);
        };
        await reopen.reopen([relaunch('files', [first, second]), relaunch(preferences.app, [preferences])], async () => {
            windows.ready.add(preferences);
            return true;
        });
        check('the watcher waits for every window to arrive and settle in its saved position', clock.now() >= 1950 && clock.now() < 2100, String(clock.now()));
        clock.sleep = sleep;
        clock.time = 0;
        await reopen.reopen([relaunch('never', [window('never', 35)])]);
        check('an app that never shows a window cannot hold the screen', clock.now() >= 8000 && clock.now() < 8200, String(clock.now()));
        processFolder(36, 'libadwaita-1');
        launcher.open = relaunch => launcher.opened.push(relaunch.app);
        await reopen.reopen([relaunch('still-running', [window('still-running', 36)], [36])]);
        files.removeTree(`${proc}/36`);
        await Promise.resolve();
        same('foreground relaunch retries stop when the screen is shown', launcher.opened, []);
    }
    {
        const unreaped = `${proc}/40`;
        files.writeText(`${unreaped}/stat`, '40 (gone) Z 1 2 3\n');
        check('unreaped processes count as gone', !new AppProcesses(files, new FakeControl(), new FakeClock(), uid, -1, proc).isRunning(40));
        files.writeText(`${unreaped}/cgroup`, '0::/user.slice/user@1000.service/app.slice/org.gnome.Shell@user.service\n');
        check("the desktop's own services are never stopped", new AppProcesses(files, new FakeControl(), new FakeClock(), uid, -1, proc).service(40) === '');
    }
    files.removeTree(home);
}

// ── App grid order after GNOME updates the visible icons ─────────────────
{
    const { AppGridOrder } = await import(`file://${root}/shell_environment/app_grid_order/index.js`);
    const signals = () => ({
        handlers: new Map(),
        connect(name, callback) { this.handlers.set(name, callback); return name; },
        disconnect(name) { this.handlers.delete(name); },
        emit(name) { this.handlers.get(name)?.(); },
    });
    const app = name => ({ name, visible: true });
    const atlas = app('Atlas');
    const browser = app('Browser');
    const calendar = app('Calendar');
    const files = app('Files');
    const notes = app('Notes');
    let pages = [[atlas, browser], [calendar, files], [notes]];
    const display = {
        ...signals(),
        _redisplayWorkId: 'apps',
        _grid: {
            itemsPerPage: 2,
            get nPages() { return pages.length; },
            getItemsAtPage: page => pages[page],
        },
        getAllItems: () => pages.flat(),
        _moveItem(item, page, position) {
            const source = pages.find(items => items.includes(item));
            source.splice(source.indexOf(item), 1);
            pages = pages.filter(items => items.length > 0);
            pages[page] ??= [];
            pages[page].splice(position, 0, item);
            for (let next = page; pages[next].length > 2; next++) {
                pages[next + 1] ??= [];
                pages[next + 1].unshift(...pages[next].splice(2));
            }
        },
    };
    let alphabetical = true;
    const settings = { ...signals(), get_string: () => alphabetical ? 'saved layout' : '' };
    const overview = { ...signals(), _overview: { controls: { appDisplay: display } }, _inItemDrag: false };
    const queued = [];
    const order = new AppGridOrder(settings, overview, workId => queued.push(workId));
    const names = () => pages.map(items => items.map(item => item.name));

    order.enable();
    pages[0].shift();
    display.emit('view-loaded');
    same('pinning an app fills the gap with the next alphabetical icons across pages', names(),
        [['Browser', 'Calendar'], ['Files', 'Notes']]);
    pages.push([atlas]);
    display.emit('view-loaded');
    same('unpinning an app moves it back to its alphabetical position on the first page', names(),
        [['Atlas', 'Browser'], ['Calendar', 'Files'], ['Notes']]);
    overview._inItemDrag = true;
    pages = [[calendar, atlas], [browser, files], [notes]];
    display.emit('view-loaded');
    check('alphabetical order lets GNOME show the position during a drag', pages[0][0] === calendar);
    overview.emit('item-drag-end');
    same('finishing the drag queues the native refresh', queued, ['apps']);
    overview._inItemDrag = false;
    display.emit('view-loaded');
    check('the refresh after dragging sorts the grid again', pages[0][0] === atlas);
    alphabetical = false;
    pages = [[calendar, atlas], [browser, files], [notes]];
    display.emit('view-loaded');
    check('the manual layout stays in place when alphabetical order is off', pages[0][0] === calendar);
    order.disable();
    check('disabling the controller disconnects its signals', [display, overview, settings].every(actor => actor.handlers.size === 0));
}

// ── The worker, end to end ───────────────────────────────────────────────
{
    const { WorkerClient } = await import(`file://${root}/environment/index.js`);
    const home = GLib.dir_make_tmp('theme-my-gnome-XXXXXX');
    const profile = appearances.create();
    profile.name = 'Glass';
    profile.colors.accent = '#e66100';
    profile.wallpaper.desktop = '/pictures/glass.png';
    files.writeText(`${home}/.local/share/theme-my-gnome/profiles/glass.json`, codec.dumps(profile));
    files.writeText(`${home}/.local/share/theme-my-gnome/profiles/broken.json`, '{');
    GLib.setenv('XDG_DATA_HOME', `${home}/.local/share`, true);
    GLib.setenv('XDG_CONFIG_HOME', `${home}/.config`, true);
    GLib.setenv('XDG_DATA_DIRS', `${system}/usr-share`, true);
    const quiet = { info: () => {}, warn: () => {}, error: () => {} };
    const described = await new WorkerClient(`${root}/worker.js`, quiet).run({ command: 'describe' });
    same('the worker describes the profiles for the switcher', described.profiles.map(summary => [summary.name, summary.accent, summary.wallpaper, summary.dark]),
        [['Glass', '#e66100', '/pictures/glass.png', false]]);
    const draft = appearances.copy(profile);
    draft.name = 'Custom profile';
    const client = new WorkerClient(`${root}/worker.js`, quiet);
    const summarized = await client.run({ command: 'summarize', profile: codec.dumps(draft) });
    check('applying a draft identifies a matching saved profile in the worker',
        summarized.profile.path === described.profiles[0]?.path && summarized.profile.look === described.profiles[0]?.look);
    draft.colors.accent = '#3584e4';
    const customized = await client.run({ command: 'summarize', profile: codec.dumps(draft) });
    check('a modified draft has no matching saved profile', customized.profile.path === '');
    let refused = '';
    try { await new WorkerClient(`${root}/worker.js`, quiet).run({ command: 'prepare-apply', profile: '{' }); } catch (error) { refused = error.message; }
    check('the worker reports what went wrong', refused.length > 0, refused);
    files.removeTree(home);
}

// ── Blur: Theme My GNOME's own, from the scheme ──────────────────────────
{
    const { ShellBlurStyle } = await import(`file://${root}/palette/index.js`);
    const blurStyle = new ShellBlurStyle();
    const scheme = (background, opacity, blur) => new CustomScheme('Glass', 'glass', background, '#162c38', '#0b1820', '#e6f2f5', opacity, blur);
    check('no blur without a custom scheme', blurStyle.look(null) === null);
    check('no blur when the scheme asks for none', blurStyle.look(scheme('#10202a', 75, 0)) === null);
    check('no blur where nothing shows through', blurStyle.look(scheme('#f4efe6', 100, 50)) === null);
    const glass = blurStyle.look(scheme('#10202A', 75, 30));
    same('a translucent scheme blurs wherever the desktop shows through', glass, { blur: 30 });
    check('blur radius grows with the scheme', blurStyle.radius(glass) === 36 && blurStyle.radius({ ...glass, blur: 100 }) === 120 && blurStyle.radius({ ...glass, blur: 1 }) === 2);
    const total = radii => Math.sqrt(radii.reduce((sum, radius) => sum + radius * radius, 0));
    const strongest = blurStyle.cascade(120);
    check('a strong blur is a cascade of doubling blurs, as strong in all', strongest.length > 2 && strongest[0] === 12 && strongest[1] === 24
        && strongest.slice(0, -1).every((radius, index) => index === 0 || radius === strongest[index - 1] * 2) && Math.abs(total(strongest) - 120) < 1, JSON.stringify(strongest));
    // GNOME Shell shrinks a blur of radius r about r / 12 times: what came before must already have smoothed that much.
    check('each blur of a cascade shrinks only what the blurs before smoothed', strongest.every((radius, index) => index === 0 || total(strongest.slice(0, index)) >= radius / 4), JSON.stringify(strongest));
    same('a light blur is one blur', blurStyle.cascade(20), [20]);
    same('the lightest blur is one blur', blurStyle.cascade(2), [2]);
}

// ── The preferences window's draft ───────────────────────────────────────
{
    const { Draft } = await import(`file://${root}/preferences_window/draft/index.js`);
    const start = appearances.create();
    const draft = new Draft(appearances, start);
    const heard = [];
    draft.connect('changed', () => heard.push('changed'));
    draft.connect('replaced', () => heard.push('replaced'));
    check('a new draft has nothing to apply', !draft.pending);
    draft.edit(appearance => { appearance.colors.accent = '#e66100'; });
    check('editing leaves changes to apply', draft.pending && start.colors.accent === '#3584e4');
    draft.markApplied();
    check('applying clears them', !draft.pending);
    const loaded = appearances.create();
    loaded.name = 'Loaded';
    draft.replace(loaded);
    check('a loaded profile is not applied yet', draft.pending && draft.appearance.name === 'Loaded' && draft.appearance !== loaded);
    draft.replace(appearances.create(), true);
    check('what the system wears is', !draft.pending);
    same('listeners hear each change', heard, ['changed', 'changed', 'replaced', 'changed', 'replaced', 'changed']);
}

// ── Taking over from Chameleon ───────────────────────────────────────────
{
    const home = GLib.dir_make_tmp('theme-my-gnome-XXXXXX');
    const legacy = `${home}/.local/share/chameleon`;
    files.writeText(`${legacy}/profiles/red.json`, codec.dumps(appearances.create()));
    files.writeText(`${legacy}/profiles/blue.json`, 'chameleon blue\n');
    files.writeText(`${home}/.local/share/theme-my-gnome/profiles/blue.json`, 'already here\n');
    files.writeText(`${legacy}/schemes/glass.json`, '{"format": "chameleon-color-scheme"}\n');
    files.writeText(`${legacy}/backups/original/manifest.json`, '{}\n');
    files.writeText(`${legacy}/backups/original/files/0000`, 'kept\n');
    files.writeText(`${legacy}/login-screen.sha256`, 'abc\n');
    files.writeText(`${legacy}/chameleon.log`, 'log\n');
    files.writeText(`${legacy}/preferences.json`, JSON.stringify({
        quick_switch: { enabled: true, shortcut: 'Meta+Alt+P' }, current_profile: `${legacy}/profiles/red.json`,
        login_screen_unattended: true, reopen_apps: 'always', declined_add_ons: ['kvantum'],
    }));
    files.writeText(`${home}/.config/autostart/io.github.chameleon.switcher.desktop`, '[Desktop Entry]\n');
    files.writeText(`${home}/.local/share/backgrounds/chameleon/road.jpg`, 'picture');
    files.writeText(`${legacy}/profiles/road.json`, `{"appearance": {"wallpaper": {"desktop": "${home}/.local/share/backgrounds/chameleon/road.jpg"}}}`);
    const settingsStore = new MemorySettings();
    settingsStore.values['org.gnome.desktop.background/picture-uri'] = `'file://${home}/.local/share/backgrounds/chameleon/road.jpg'`;
    settingsStore.values['org.gnome.desktop.screensaver/picture-uri'] = "'file:///usr/share/backgrounds/other.jpg'";
    settingsStore.values['org.gnome.settings-daemon.plugins.media-keys/custom-keybindings'] =
        "['/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/custom0/', '/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/chameleon-switcher/']";
    settingsStore.values['org.gnome.shell.extensions.user-theme/name'] = "'Chameleon-Shell-1a2b'";
    const remembered = { migrated: false };
    const fakePreferences = {
        migratedFromChameleon: () => remembered.migrated, setMigratedFromChameleon: () => { remembered.migrated = true; },
        setCurrentProfile: path => { remembered.current = path; }, setReopenApps: choice => { remembered.reopen = choice; },
        setLoginScreenUnattended: allowed => { remembered.unattended = allowed; }, declineAddOns: keys => { remembered.declined = keys; },
        setQuickSwitch: (enabled, shortcut) => { remembered.quick = [enabled, shortcut]; },
    };
    const migration = new actions.MigrateFromChameleon(new Configuration({ HOME: home }), fakePreferences, settingsStore, files);
    const done = migration.execute();
    same('what is taken over is told', done, ['2 profiles', '1 color scheme', '1 wallpaper', 'settings', "Chameleon's switcher shortcut", "Chameleon's switcher at login", "Chameleon's Shell theme"]);
    const data = `${home}/.local/share/theme-my-gnome`;
    check('profiles are copied, never over newer ones', files.isFile(`${data}/profiles/red.json`) && files.readText(`${data}/profiles/blue.json`) === 'already here\n' && files.isFile(`${legacy}/profiles/red.json`));
    check('schemes and the login screen state come too', files.isFile(`${data}/schemes/glass.json`)
        && files.readText(`${data}/login-screen.sha256`) === 'abc\n' && !files.exists(`${data}/chameleon.log`));
    check('Chameleon backups stay in Chameleon and the new list is empty',
        files.isFile(`${legacy}/backups/original/manifest.json`) && !files.exists(`${data}/backups`));
    same('settings are taken over', [remembered.current, remembered.reopen, remembered.unattended, remembered.declined, remembered.quick],
        [`${data}/profiles/red.json`, 'always', true, ['kvantum'], [true, '<Super><Alt>p']]);
    check("Chameleon's shortcut is removed, others kept", settingsStore.values['org.gnome.settings-daemon.plugins.media-keys/custom-keybindings'] === "['/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/custom0/']");
    check("Chameleon's switcher no longer starts at login", !files.exists(`${home}/.config/autostart/io.github.chameleon.switcher.desktop`));
    check("Chameleon's Shell theme is let go", settingsStore.values['org.gnome.shell.extensions.user-theme/name'] === "''");
    check('wallpapers move with the profiles', files.readText(`${data}/profiles/road.json`).includes(`${home}/.local/share/backgrounds/theme-my-gnome/road.jpg`)
        && files.isFile(`${home}/.local/share/backgrounds/theme-my-gnome/road.jpg`));
    check('the desktop shows the copy, other pictures stay', settingsStore.values['org.gnome.desktop.background/picture-uri'] === `'file://${home}/.local/share/backgrounds/theme-my-gnome/road.jpg'`
        && settingsStore.values['org.gnome.desktop.screensaver/picture-uri'] === "'file:///usr/share/backgrounds/other.jpg'");
    check('it runs once', remembered.migrated && migration.execute().length === 0);
    same('shortcuts in Qt notation', ['Meta+Alt+P', 'Ctrl+Shift+F5', 'Alt+Space', 'Hyper+X'].map(shortcut => migration.accelerator(shortcut)), ['<Super><Alt>p', '<Control><Shift>F5', '<Alt>space', '']);
    files.removeTree(home);
}

// ── Interface language ───────────────────────────────────────────────────
{
    const translation = await import(`file://${root}/translation/index.js`);
    same('the languages of the other My GNOME extensions', [...translation.LANGUAGES], ['', 'en', 'pt_BR', 'pt', 'es', 'fr', 'it', 'ru']);
    const spoken = code => {
        translation.useLanguage(`${root}/locale`, code);
        return [translation._('Apply'), translation.ngettext('%s profile', '%s profiles', 1), translation.ngettext('%s profile', '%s profiles', 5)];
    };
    same('a language picked is read from its own catalog, plurals included',
        ['en', 'pt_BR', 'pt', 'es', 'fr', 'it', 'ru'].map(spoken), [
            ['Apply', '%s profile', '%s profiles'], ['Aplicar', '%s perfil', '%s perfis'], ['Aplicar', '%s perfil', '%s perfis'],
            ['Aplicar', '%s perfil', '%s perfiles'], ['Appliquer', '%s profil', '%s profils'], ['Applica', '%s profilo', '%s profili'],
            ['Применить', '%s профиль', '%s профилей'],
        ]);
    translation.useLanguage(`${root}/locale`, 'ru');
    check('Russian takes its few and many forms', translation.ngettext('%s profile', '%s profiles', 3) === '%s профиля' && translation.ngettext('%s profile', '%s profiles', 21) === '%s профиль');
    const schema = files.readText(`${root}/schemas/org.gnome.shell.extensions.theme-my-gnome.gschema.xml`) ?? '';
    check('the settings offer every language there is a catalog for', translation.LANGUAGES.filter(code => code !== '' && code !== 'en').every(code => files.isFile(`${root}/locale/${code}/LC_MESSAGES/theme-my-gnome.mo`))
        && translation.LANGUAGES.every(code => schema.includes(`<choice value="${code}"/>`)));
    translation.useLanguage(`${root}/locale`, '');
}

// ── Add-ons ──────────────────────────────────────────────────────────────
{
    const { PackageInstaller, ExtensionInstaller } = await import(`file://${root}/environment/index.js`);
    const { AddOns } = await import(`file://${root}/catalog/index.js`);
    const { CommandResult: Result } = await import(`file://${root}/models/index.js`);
    const rootDirectory = GLib.dir_make_tmp('theme-my-gnome-XXXXXX');
    class FakeRunner {
        constructor(exitCode = 0, stderr = '') { this.calls = []; this.exitCode = exitCode; this.stderr = stderr; }
        exists() { return true; }
        async run(argv) { this.calls.push([...argv]); return new Result(this.exitCode, '', this.stderr); }
    }
    const installerFor = (osRelease, runner = new FakeRunner()) => {
        files.writeText(`${rootDirectory}/etc/os-release`, osRelease);
        return new PackageInstaller(runner, files, rootDirectory);
    };
    same('distribution families, derivatives included', ['ID=arch\n', 'ID=manjaro\nID_LIKE=arch\n', 'ID=linuxmint\nID_LIKE="ubuntu debian"\n', 'ID="opensuse-tumbleweed"\n', 'ID=gentoo\n']
        .map(text => installerFor(text).family()), ['arch', 'arch', 'debian', 'suse', '']);
    check('adw-gtk3 is not offered where the distribution has none', !installerFor('ID=debian\n').canInstall('adw-gtk3') && installerFor('ID=fedora\n').canInstall('adw-gtk3'));
    const runner = new FakeRunner();
    await installerFor('ID=arch\n', runner).install(['adw-gtk3']);
    same('packages install through pkexec', runner.calls, [['pkexec', 'pacman', '-S', '--needed', '--noconfirm', 'adw-gtk-theme']]);
    check('Kvantum, qt6ct and Breeze are add-ons no more', ['kvantum', 'qt6ct', 'breeze'].every(key => !installerFor('ID=arch\n').canInstall(key)));

    const missingTiling = { isInstalled: () => false };
    const noQtApps = { installed: () => new Set(), missingDevelopment: () => [] };
    const addOns = new AddOns(installerFor('ID=arch\n'), { find: () => null }, missingTiling, noQtApps);
    same('every missing add-on is offered', addOns.missing().map(addOn => addOn.key), ['adw-gtk3', 'tile-my-gnome@augvic', 'tray-my-gnome@augvic', 'grid-my-gnome@augvic']);
    const nothingMissing = new AddOns(installerFor('ID=arch\n'), { find: () => ({}) }, { isInstalled: () => true }, noQtApps);
    same('nothing is offered when all is there', nothingMissing.missing(), []);

    same("Qt's development files, per family", ['ID=ubuntu\n', 'ID=fedora\n', 'ID=opensuse-tumbleweed\n'].map(text => installerFor(text).packages('qt6-dev')), [
        ['qt6-base-dev', 'qt6-base-private-dev', 'qt6-wayland-dev', 'qt6-wayland-private-dev'],
        ['qt6-qtbase-devel', 'qt6-qtbase-private-devel', 'qt6-qtwayland-devel'],
        ['qt6-base-devel', 'qt6-base-private-devel']]);
    same("and Qt 5's", ['ID=debian\n', 'ID=fedora\n', 'ID=opensuse-leap\n'].map(text => installerFor(text).packages('qt5-dev')), [
        ['qtbase5-dev', 'qtbase5-private-dev'],
        ['qt5-qtbase-devel', 'qt5-qtbase-private-devel'],
        ['cmake(Qt5Core)', 'cmake(Qt5Gui)', 'cmake(Qt5Widgets)', 'cmake(Qt5DBus)', 'libQt5Gui-private-headers-devel', 'libQt5PlatformSupport-private-headers-devel']]);
    check('they come with Qt on Arch: never offered there', !installerFor('ID=arch\n').canInstall('qt6-dev') && installerFor('ID=fedora\n').canInstall('qt6-dev'));
    const several = new FakeRunner();
    await installerFor('ID=fedora\n', several).install(['cmake', 'qt5-dev']);
    same('an add-on of several packages installs them all at once', several.calls, [['pkexec', 'dnf', 'install', '-y', 'cmake', 'qt5-qtbase-devel', 'qt5-qtbase-private-devel']]);
    const qtWithoutHeaders = { installed: () => new Set([6, 5]), missingDevelopment: () => [6] };
    same('Qt apps without development files get the tools and the missing files offered', new AddOns(installerFor('ID=fedora\n', Object.assign(new FakeRunner(), { exists: program => ['pkexec', 'dnf'].includes(program) })), { find: () => ({}) }, { isInstalled: () => true }, qtWithoutHeaders)
        .missing().map(addOn => addOn.key).filter(key => !['fontconfig', 'gtk-update-icon-cache'].includes(key)), ['cmake', 'cxx-compiler', 'qt6-dev']);

    const refused = new FakeRunner(126);
    const install = new actions.InstallAddOns(installerFor('ID=arch\n', refused), new ExtensionInstaller(refused, files, `${rootDirectory}/downloads`));
    const results = await install.execute([{ key: 'adw-gtk3', name: 'adw-gtk3', description: '', kind: 'package' }, { key: 'tile-my-gnome@augvic', name: 'Tile My GNOME', description: '', kind: 'release' }]);
    same('each add-on gets its own result', results.map(result => [result.label, result.succeeded, result.message]),
        [['adw-gtk3', false, 'The administrator password was not given.'], ['Tile My GNOME', false, 'Could not download it: no release found.']]);
    const fetched = new FakeRunner();
    await new ExtensionInstaller(fetched, files, `${rootDirectory}/downloads`).installRelease('tile-my-gnome@augvic', 'https://example.invalid/x.zip');
    const { InstalledExtensions } = await import(`file://${root}/environment/index.js`);
    files.writeText(`${rootDirectory}/share/gnome-shell/extensions/grid-my-gnome@augvic/metadata.json`, '{}');
    const installedOnly = new AddOns(installerFor('ID=arch\n'), { find: () => ({}) }, new InstalledExtensions([`${rootDirectory}/home`, `${rootDirectory}/share`], files), noQtApps);
    same('the extensions made to go with it, found where they are installed', installedOnly.extensionStates().map(({ addOn, installed }) => [addOn.key, installed]),
        [['tile-my-gnome@augvic', false], ['tray-my-gnome@augvic', false], ['grid-my-gnome@augvic', true]]);
    const tray = new FakeRunner();
    await new actions.InstallAddOns(installerFor('ID=arch\n', tray), new ExtensionInstaller(tray, files, `${rootDirectory}/downloads`)).execute([installedOnly.extensionStates()[1].addOn]);
    check('each extension comes from its own latest release', tray.calls[0].at(-1) === 'https://github.com/augvic/tray-my-gnome/releases/latest/download/tray-my-gnome@augvic.shell-extension.zip', tray.calls[0].at(-1));
    same('a release is downloaded, installed and enabled', fetched.calls.map(call => call.slice(0, 2)), [['curl', '--fail'], ['gnome-extensions', 'install'], ['gnome-extensions', 'enable']]);
    files.removeTree(rootDirectory);
}

const canRebuild = GLib.find_program_in_path('glib-compile-resources') !== null
    && GLib.spawn_command_line_sync("python3 -c 'from gi.repository import Gio'")[3] === 0;
if (canRebuild) {
    // The state Chameleon left: GNOME Shell's theme rebuilt with its login rules, the original and the stamp beside it.
    const themeRoot = GLib.dir_make_tmp('theme-my-gnome-XXXXXX');
    const resourcePath = `${themeRoot}/usr/share/gnome-shell/gnome-shell-theme.gresource`;
    const compile = (darkCss, target) => {
        const source = `${themeRoot}/source`;
        files.writeText(`${source}/gnome-shell-dark.css`, darkCss);
        files.writeText(`${source}/gnome-shell-light.css`, '#lockDialogGroup { background-color: #222226; }\n');
        files.writeText(`${source}/theme.xml`, '<?xml version="1.0"?><gresources><gresource prefix="/org/gnome/shell/theme"><file>gnome-shell-dark.css</file><file>gnome-shell-light.css</file></gresource></gresources>');
        files.makeDirectories(GLib.path_get_dirname(target));
        GLib.spawn_command_line_sync(`glib-compile-resources --sourcedir=${source} --target=${target} ${source}/theme.xml`);
        files.removeTree(source);
    };
    const original = '#lockDialogGroup { background-color: #222226; }\n.button.default, .default.login-dialog-button.next-button { color: -st-accent-fg-color; background-color: -st-accent-color; }\n';
    compile(original, `${resourcePath}.chameleon-original`);
    compile(`${original}\n/* >>> chameleon login >>> */\n.login-dialog { color: #ff0000; }\n`, resourcePath);
    const [, digest] = GLib.spawn_command_line_sync(`sha256sum ${resourcePath}`);
    files.writeText(`${themeRoot}/var/lib/chameleon/gdm-theme.sha256`, `${new TextDecoder().decode(digest).split(' ')[0]}\n`);
    const done = runHelper(themeRoot, 'apply', '--manager', 'gdm', '--accent', '#f2391f', '--accent-foreground', '#ffffff', '--gnome-accent', 'red',
        '--color-scheme', 'dark', '--gdm-colors', '#10202a,#162c38,#22394a,#2b4557,#e6f2f5,#a6b3b8');
    const css = new TextDecoder().decode(Gio.Resource.load(resourcePath).lookup_data('/org/gnome/shell/theme/gnome-shell-dark.css', 0).toArray());
    check('GDM theme rebuilt from what Chameleon left', done.exitCode === 0, done.stderr);
    check("Chameleon's original is adopted as GNOME's own", files.isFile(`${resourcePath}.theme-my-gnome-original`) && !files.exists(`${resourcePath}.chameleon-original`));
    const added = css.slice(css.indexOf('/* >>> theme-my-gnome login >>> */'));
    check('the login screen, its menus and calendar take the exact accent, beyond the few GNOME names',
        added.includes('.default.login-dialog-button.next-button { color: #ffffff; background-color: #f2391f; }')
        && !/-st-accent-(fg-)?color/.test(added), added.slice(0, 600));
    check('one set of login rules, in the scheme', !css.includes('chameleon login') && !css.includes('#ff0000') && css.split('/* >>> theme-my-gnome login >>> */').length === 2 && css.includes('#10202a'), css.slice(-400));
    const { GdmBackup } = await import(`file://${root}/backends/login_screen/gdm_backup/index.js`);
    const gdmBackup = new GdmBackup(new Configuration({ THEME_MY_GNOME_SYSTEM_ROOT: themeRoot }), files, math);
    const saved = gdmBackup.capture();
    const reset = runHelper(themeRoot, 'restore', '--manager', 'gdm');
    const stockCss = new TextDecoder().decode(Gio.Resource.load(resourcePath).lookup_data('/org/gnome/shell/theme/gnome-shell-dark.css', 0).toArray());
    check('restoring stock GDM brings back the packaged resource', reset.succeeded && stockCss === original, reset.stderr);
    const restored = runHelper(themeRoot, 'restore', '--manager', 'gdm', ...saved);
    const restoredCss = new TextDecoder().decode(Gio.Resource.load(resourcePath).lookup_data('/org/gnome/shell/theme/gnome-shell-dark.css', 0).toArray());
    check('restoring a custom GDM backup recreates the exact login stylesheet', restored.succeeded && restoredCss === css, restored.stderr);
    same('restoring custom GDM preserves all saved options', gdmBackup.capture(), saved);
    compile(css.replace(/^\/\* theme-my-gnome palette: .*\*\/\n/m, ''), resourcePath);
    same('GDM themes made before backup support expose their palette through the existing rules', gdmBackup.capture(), saved);
    files.removeTree(themeRoot);

    // GDM's menus and dialogs: the helper colors GNOME's dark rules as tools/shell_template.js and the extension do.
    const sample = [
        'stage { color: #ffffff; font-size: 11pt; }',
        '.popup-menu-content, .candidate-popup-content { padding: 6px; background-color: #36363a; border: 1px solid #424247; box-shadow: 0 2px 4px 0 rgba(0, 0, 0, 0.2); }',
        '.button, .icon-button { color: #ffffff; background-color: st-mix(#ffffff, #36363a, 9%); }',
        '.button:hover { background-color: st-lighten(st-mix(#ffffff, #36363a, 9%), 4%); }',
        '.button:insensitive { color: st-transparentize(#ffffff, 0.5); background-color: st-darken(#2e2e33, 3%); }',
        '.quick-toggle:checked { color: -st-accent-fg-color; background-color: -st-accent-color; box-shadow: inset 0 0 0 2px st-transparentize(st-mix(-st-accent-color, #ffffff, 60%), 0.2) !important; }',
        '.modal-dialog { background-color: #36363a; border-radius: 18px; }',
        '.calendar { background-color: #47474c; }',
        '.calendar { background-color: transparent; }',
        '.message { background-color: rgba(54, 54, 58, 0.25); color: #c01c28; }',
        '#panel { background-color: #000000; }',
        '.dash-label, .window-caption { background-color: rgba(0, 0, 0, 0.9); border: 1px solid rgba(255, 255, 255, 0.1); color: #ffffff; }',
        '.check-box:focus StBin { background-color: rgba(0, 0, 0, 0.01); box-shadow: 0 1px 2px rgba(0, 0, 0, 0.6); }',
        '.login-dialog .login-dialog-button { color: #fff; }',
        '#dash .dash-background { background-color: #38383b; }',
        '/* a comment, { with braces } */ .slider { -barlevel-background-color: rgba(255, 255, 255, 0.1); color: #eee; }',
    ].join('\n');
    const parity = (darkCss, label, scheme, colors) => {
        const parityRoot = GLib.dir_make_tmp('theme-my-gnome-XXXXXX');
        const resource = `${parityRoot}/usr/share/gnome-shell/gnome-shell-theme.gresource`;
        const source = `${parityRoot}/source`;
        files.writeText(`${source}/gnome-shell-dark.css`, darkCss);
        files.writeText(`${source}/gnome-shell-light.css`, darkCss);
        files.writeText(`${source}/theme.xml`, '<?xml version="1.0"?><gresources><gresource prefix="/org/gnome/shell/theme"><file>gnome-shell-dark.css</file><file>gnome-shell-light.css</file></gresource></gresources>');
        files.makeDirectories(GLib.path_get_dirname(resource));
        GLib.spawn_command_line_sync(`glib-compile-resources --sourcedir=${source} --target=${resource} ${source}/theme.xml`);
        const template = `${parityRoot}/shell.css.in`;
        const [, , toolErrors, toolStatus] = GLib.spawn_sync(null, ['gjs', '-m', `${GLib.get_current_dir()}/tools/shell_template.js`, resource, template], null, GLib.SpawnFlags.SEARCH_PATH, null);
        const ran = runHelper(parityRoot, 'apply', '--manager', 'gdm', '--accent', '#3584e4', '--accent-foreground', '#ffffff', '--gnome-accent', 'blue',
            '--color-scheme', scheme, '--gdm-colors', colors.join(','));
        const marker = '/* >>> theme-my-gnome login >>> */';
        const results = ['dark', 'light'].map(variant => {
            const built = new TextDecoder().decode(Gio.Resource.load(resource).lookup_data(`/org/gnome/shell/theme/gnome-shell-${variant}.css`, 0).toArray());
            const block = built.split(marker)[1] ?? '';
            return block.slice(0, block.indexOf('.login-dialog')).trim();
        });
        const theme = new backends.GnomeShellTheme(new Configuration({ HOME: parityRoot }), `${root}/backends/gnome_shell_theme/overview.css.in`, template, math, files, shellStyles);
        const extension = theme.widgetsStylesheet(new CustomScheme('Login', 'login', colors[0], colors[1], colors[1], colors[4]), scheme === 'dark')
            .replace(/^\s*\/\*[\s\S]*?\*\/\s*/, '').trim();
        // GDM's menus take the exact accent, which a session's stylesheet leaves to GNOME's accent setting.
        const expected = `${extension}\n\n.popup-menu-content {\n  background-color: ${colors[0].toLowerCase()}; }`
            .replaceAll('-st-accent-fg-color', '#ffffff').replaceAll('-st-accent-color', '#3584e4');
        check(`${label}: the template is built`, toolStatus === 0 && files.isFile(template), new TextDecoder().decode(toolErrors));
        check(`${label}: GDM rebuilt with its menus and dialogs`, ran.exitCode === 0 && results[0].length > 0, ran.stderr);
        const firstDifference = [...results[0]].findIndex((character, index) => character !== expected[index]);
        check(`${label}: GDM's menus and dialogs match the session's`, results[0] === expected && results[1] === expected,
            `at ${firstDifference}:\n--- helper\n${results[0].slice(Math.max(0, firstDifference - 200), firstDifference + 200)}\n--- extension\n${expected.slice(Math.max(0, firstDifference - 200), firstDifference + 200)}`);
        files.removeTree(parityRoot);
        return results[0];
    };
    const sampleWidgets = parity(sample, 'sample theme', 'dark', ['#10202a', '#162c38', '#22394a', '#2b4557', '#e6f2f5', '#a6b3b8']);
    check('GDM keeps its lock screen, top bar and overview rules, and colors the rest', !/login-dialog|#panel|#dash/.test(sampleWidgets)
        && sampleWidgets.includes('stage {\n  color: #e6f2f5; }') && sampleWidgets.includes('.modal-dialog {\n  background-color: #10202a; }')
        && sampleWidgets.includes('color: #c01c28;') && sampleWidgets.includes('.window-caption {\n  background-color: rgba(16, 32, 42, 0.9);')
        && sampleWidgets.includes('background-color: rgba(0, 0, 0, 0.01);\n  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.6); }') && /\.calendar \{\n {2}background-color: transparent; \}$/m.test(sampleWidgets), sampleWidgets);
    parity(sample, 'sample theme, light scheme', 'light', ['#F4EFE6', '#ffffff', '#e8e0d0', '#ddd4c0', '#2B2620', '#6b6359']);
    const installedTheme = '/usr/share/gnome-shell/gnome-shell-theme.gresource';
    if (files.isFile(installedTheme)) {
        const installedDark = new TextDecoder().decode(Gio.Resource.load(installedTheme).lookup_data('/org/gnome/shell/theme/gnome-shell-dark.css', 0).toArray());
        parity(installedDark, "the installed GNOME Shell's theme", 'dark', ['#363b4a', '#2c303c', '#3a3f4e', '#444958', '#e6e9f0', '#b0b4bc']);
    }
} else {
    print('skip GDM theme rebuild: glib-compile-resources or PyGObject missing');
}

print(`${passed} passed, ${failures} failed`);
if (failures > 0)
    System.exit(1);
