import Clutter from 'gi://Clutter';
import type Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import type GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const FLOATING = 'top-bar-floating';
const RADIUS = 'top-bar-radius';
const HEIGHT = 'top-bar-height';
const ISLANDS = 'top-bar-islands';
/** The height that keeps GNOME's own (2.2em of the interface font). */
const DEFAULT_HEIGHT = 32;
/** How far a floating bar is held in from the screen's top and sides. */
const GAP = 8;
/** How long the bar takes to settle on the top edge or float off it: as long as the overview takes to come and go. */
const SETTLE_TIME = 250;
/** The slide updates every frame. Geometry changes less often because each change lays out and repaints the panel. */
const GEOMETRY_STEPS = 2;
const ISLAND_STEPS = 4;
/** Room an island keeps at its sides, around its first and last items. */
const ISLAND_PADDING = 4;
/** On the bar while it draws islands: SurfaceBlur blurs the islands then, and not the whole bar. */
export const ISLANDS_CLASS = 'theme-my-gnome-islands';
/** On each group of the bar drawn as an island. */
export const ISLAND_CLASS = 'theme-my-gnome-island';

/** The groups of the bar, as GNOME's panel.js names them: Activities and the like, the clock, the status icons. */
interface PanelGroups {
    _leftBox?: St.BoxLayout;
    _centerBox?: St.BoxLayout;
    _rightBox?: St.BoxLayout;
}

interface PanelStyle {
    readonly bar: string;
    readonly group: string;
}

/**
 * Shapes GNOME Shell's top bar from the extension's settings, live: floating clear of the screen's edges with rounded
 * corners, its height, and floating islands, a background only behind each group of the bar in the bar's own color
 * (read from the theme, so it follows the scheme and its opacity). Islands are left out on the lock and login screens,
 * whose bar is see-through. Everything is inline style on the bar and its groups, taken off when disabled. Other
 * extensions style them inline too (Tray My GNOME the gap between icons): only this one's own part is ever replaced.
 * GNOME itself sets the bar's inline style while the overview comes and goes, and clears it whole once it is gone:
 * this one's part is put back whenever it goes missing.
 *
 * A floating bar (or its islands, which become one bar again there) goes back to the screen's top edge while a window
 * on the bar's screen is maximized or fullscreen, and floats again once none is, as on the desktop the overview leaves,
 * keeping its height. The room it takes from the windows is its own height either way, so a window being maximized is
 * sized once, not again as the bar settles: floating, it is drawn lower by the gap, over the top of the windows' area
 * (Tile My GNOME's gaps leave room for it). It moves there smoothly, sliding as its sides and corners narrow or grow.
 */
export class TopBar {
    private readonly signals: [GObject.Object, number][] = [];
    /** What this class added to each actor's inline style, to take off again and nothing else. */
    private readonly own = new Map<St.Widget, string>();
    /** Each window watched for being maximized, fullscreen or moved, with its signals. */
    private readonly windows = new Map<Meta.Window, number[]>();
    /** A window on the bar's screen is maximized or fullscreen: the bar sits on the top edge. */
    private attached = false;
    /** Between the overview's `showing` and `hiding`: the bar floats over it whatever the windows are. */
    private overviewOpen = false;
    /** How far the bar floats now, from 0 (on the top edge) to 1, part way while it moves. */
    private floatAmount = 1;
    private settle: Clutter.Timeline | null = null;
    /** The look at the windows queued for the next frame. */
    private syncLater = 0;
    private styles: PanelStyle[] = [];
    private appliedStyle: PanelStyle | undefined;

    constructor(private readonly settings: Gio.Settings) {}

    enable(): void {
        for (const key of [FLOATING, RADIUS, HEIGHT, ISLANDS])
            this.connect(this.settings, `changed::${key}`, () => this.update());
        this.connect(Main.sessionMode as unknown as GObject.Object, 'updated', () => this.update());
        // A new stylesheet (another scheme or opacity) changes the bar's color, which the islands take.
        this.connect(St.ThemeContext.get_for_stage(global.stage), 'changed', () => this.update());
        for (const actor of [Main.panel, ...this.groups()])
            this.connect(actor, 'notify::style', () => this.restoreOwnStyle(actor));
        const overview = Main.overview as unknown as GObject.Object;
        this.overviewOpen = Main.overview.visible;
        this.connect(overview, 'showing', () => {
            this.overviewOpen = true;
            this.syncAttached();
        });
        this.connect(overview, 'hiding', () => {
            this.overviewOpen = false;
            this.syncAttached();
        });
        this.connect(global.display, 'window-created', (_display: Meta.Display, window: Meta.Window) => {
            this.watchWindow(window);
            this.syncAttached();
        });
        this.connect(global.display, 'restacked', () => this.queueSync());
        this.connect(global.workspace_manager, 'active-workspace-changed', () => this.syncAttached());
        this.connect(Main.layoutManager as unknown as GObject.Object, 'monitors-changed', () => this.syncAttached());
        for (const window of global.display.get_tab_list(Meta.TabList.NORMAL_ALL, null))
            this.watchWindow(window);
        this.attached = this.hasMaximizedWindow();
        this.floatAmount = this.attached ? 0 : 1;
        this.update();
    }

    disable(): void {
        for (const [object, id] of this.signals)
            object.disconnect(id);
        this.signals.length = 0;
        for (const [window, ids] of this.windows)
            ids.forEach(id => window.disconnect(id));
        this.windows.clear();
        if (this.syncLater !== 0)
            global.compositor.get_laters().remove(this.syncLater);
        this.syncLater = 0;
        this.stopSettling();
        this.reset();
    }

    private watchWindow(window: Meta.Window): void {
        if (this.windows.has(window))
            return;
        const target = window as unknown as { connect(signal: string, callback: () => void): number };
        const ids = ['notify::maximized-vertically', 'notify::fullscreen', 'notify::minimized', 'workspace-changed']
            .map(signal => target.connect(signal, () => this.queueSync()));
        ids.push(target.connect('position-changed', () => {
            if (window.maximized_vertically || window.is_fullscreen())
                this.queueSync();
        }));
        ids.push(window.connect('unmanaged', () => {
            this.windows.get(window)?.forEach(id => window.disconnect(id));
            this.windows.delete(window);
            this.syncAttached();
        }));
        this.windows.set(window, ids);
    }

    /** A window shown on the bar's screen and workspace is maximized (to the top edge) or fullscreen. */
    private hasMaximizedWindow(): boolean {
        if (this.overviewOpen)
            return false;
        const monitor = Main.layoutManager.primaryIndex;
        const workspace = global.workspace_manager.get_active_workspace();
        return global.display.get_tab_list(Meta.TabList.NORMAL_ALL, null).some(window =>
            !window.minimized && (window.maximized_vertically || window.is_fullscreen()) && window.get_monitor() === monitor
            && window.located_on_workspace(workspace) && window.showing_on_its_workspace());
    }

    /** Looks again once, before the next frame: a window dragged or animated moves on every frame. */
    private queueSync(): void {
        if (this.syncLater !== 0)
            return;
        this.syncLater = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            this.syncLater = 0;
            this.syncAttached();
            return GLib.SOURCE_REMOVE;
        });
    }

    private syncAttached(): void {
        const attached = this.hasMaximizedWindow();
        if (attached === this.attached)
            return;
        this.attached = attached;
        this.settleTo(attached ? 0 : 1);
    }

    /** Moves the bar from where it is now (part way, if it was moving) to floating or onto the top edge. */
    private settleTo(target: number): void {
        this.stopSettling();
        const from = this.floatAmount;
        if (from === target || !Main.panel.mapped || this.styles.length === 1) {
            this.floatAmount = target;
            this.render();
            return;
        }
        const settle = new Clutter.Timeline({ actor: Main.panel, duration: SETTLE_TIME });
        settle.set_progress_mode(Clutter.AnimationMode.EASE_OUT_QUAD);
        settle.connect('new-frame', () => {
            this.floatAmount = from + (target - from) * settle.get_progress();
            this.render();
        });
        settle.connect('stopped', () => {
            if (this.settle !== settle)
                return;
            this.settle = null;
            this.floatAmount = target;
            this.render();
        });
        this.settle = settle;
        settle.start();
    }

    private stopSettling(): void {
        const settle = this.settle;
        this.settle = null;
        settle?.stop();
    }

    /** Puts this class's part of the actor's inline style back when something replaced the style whole. */
    private restoreOwnStyle(actor: St.Widget): void {
        const own = this.own.get(actor);
        const current = actor.get_style() ?? '';
        if (own !== undefined && !current.includes(own))
            actor.set_style(`${current.trim()} ${own}`.trim());
    }

    private connect(object: GObject.Object, signal: string, callback: (...args: any[]) => void): void {
        this.signals.push([object, (object as unknown as { connect(signal: string, callback: (...args: any[]) => void): number }).connect(signal, callback)]);
    }

    private groups(): St.BoxLayout[] {
        const panel = Main.panel as unknown as PanelGroups;
        return [panel._leftBox, panel._centerBox, panel._rightBox].filter((box): box is St.BoxLayout => box !== undefined);
    }

    private reset(): void {
        this.appliedStyle = undefined;
        this.styles = [];
        Main.panel.translation_y = 0;
        this.setOwnStyle(Main.panel, '');
        Main.panel.remove_style_class_name(ISLANDS_CLASS);
        for (const group of this.groups()) {
            this.setOwnStyle(group, '');
            group.remove_style_class_name(ISLAND_CLASS);
        }
    }

    /** Replaces this class's part of the actor's inline style, after what others put there, so it wins for its own. */
    private setOwnStyle(actor: St.Widget, style: string): void {
        const previous = this.own.get(actor) ?? '';
        let others = actor.get_style() ?? '';
        // A new style restyles the actor and all it holds (the bar's every button): only a real change is made.
        if (style === previous && (style === '' || others.includes(style)))
            return;
        if (previous !== '' && others.includes(previous))
            others = others.replace(previous, '');
        const next = `${others.trim()} ${style}`.trim();
        // Before the style changes: the change is watched, and puts back what is recorded as this class's.
        if (style === '')
            this.own.delete(actor);
        else
            this.own.set(actor, style);
        actor.set_style(next === '' ? null : next);
    }

    /**
     * The bar's own color, as the theme draws it on the desktop. Read from a hidden stand-in with the bar's name and
     * classes, beside it: the bar itself is see-through while the overview is shown (its :overview state), which it is
     * as the session starts, and the islands took that and showed no background until something read it again.
     */
    private barColor(): { red: number; green: number; blue: number; alpha: number } {
        const standIn = new St.Widget({ name: Main.panel.name ?? 'panel', visible: false });
        for (const name of (Main.panel.get_style_class_name() ?? '').split(/\s+/))
            if (name !== '' && name !== ISLANDS_CLASS)
                standIn.add_style_class_name(name);
        Main.layoutManager.panelBox.add_child(standIn);
        standIn.ensure_style();
        const color = standIn.get_theme_node().get_background_color();
        standIn.destroy();
        return color;
    }

    /** Prepare every style when the appearance changes, including the first trip away from the screen edge. */
    private update(): void {
        const floating = this.settings.get_boolean(FLOATING);
        const radius = Math.max(0, this.settings.get_int(RADIUS));
        const height = this.settings.get_int(HEIGHT);
        const session = Main.sessionMode as unknown as { isLocked: boolean; isGreeter: boolean };
        const islands = this.settings.get_boolean(ISLANDS) && !session.isLocked && !session.isGreeter;
        const color = islands ? this.barColor() : null;
        const steps = islands ? ISLAND_STEPS : floating ? GEOMETRY_STEPS : 0;
        this.styles = Array.from({ length: steps + 1 }, (_unused, step) => {
            const bar: string[] = [];
            let group = '';
            if (height !== DEFAULT_HEIGHT)
                bar.push(`height: ${height}px;`);
            if (steps > 0) {
                const geometry = Math.round(step * GEOMETRY_STEPS / steps) / GEOMETRY_STEPS;
                bar.push(`margin: 0 ${Math.round(GAP * geometry)}px; border-radius: ${Math.round(radius * geometry)}px;`);
            }
            if (color !== null && step > 0) {
                const rgba = (alpha: number) => `rgba(${color.red}, ${color.green}, ${color.blue}, ${alpha.toFixed(4)})`;
                const alpha = color.alpha / 255;
                const fill = alpha * (1 - step / steps);
                // The group is drawn over the fill. Keep their combined alpha equal to the theme's alpha.
                const island = (alpha - fill) / (1 - fill);
                bar.push(`background-color: ${rgba(fill)}; box-shadow: none;`);
                group = `background-color: ${rgba(island)}; border-radius: ${radius}px; padding: 0 ${ISLAND_PADDING}px;`;
            }
            return { bar: bar.join(' '), group };
        });
        this.render();
    }

    private render(): void {
        const last = this.styles.length - 1;
        // This transform leaves the height reserved for maximized windows fixed.
        Main.panel.translation_y = last > 0 ? GAP * this.floatAmount : 0;
        const step = Math.round(this.floatAmount * last);
        const style = this.styles[step]!;
        const previous = this.appliedStyle;
        if (style === previous)
            return;
        this.appliedStyle = style;
        this.setOwnStyle(Main.panel, style.bar);
        if (previous?.group !== style.group) {
            const islands = style.group !== '';
            const changedMode = islands !== Boolean(previous?.group);
            for (const group of this.groups()) {
                this.setOwnStyle(group, style.group);
                if (changedMode) {
                    if (islands)
                        group.add_style_class_name(ISLAND_CLASS);
                    else
                        group.remove_style_class_name(ISLAND_CLASS);
                }
            }
            if (changedMode) {
                if (islands)
                    Main.panel.add_style_class_name(ISLANDS_CLASS);
                else
                    Main.panel.remove_style_class_name(ISLANDS_CLASS);
            }
        }
    }
}
