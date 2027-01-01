import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import { colorPicker } from '../color_picker/index.js';
import type { ColorPickerControl } from '../color_picker/index.js';
import type { Draft } from '../draft/index.js';

/** What every page shares: the draft, applying it, and telling the user about problems. */
export interface PageContext {
    readonly draft: Draft;
    apply(): void;
    toast(message: string): void;
    /** Runs an action, turning its failure into a toast instead of an exception. */
    attempt<Result>(action: () => Result): Result | undefined;
    readonly window: Gtk.Window;
    /** Something to undo when the pages are built again (in another language): a signal of the page's, say. */
    onRebuild(cleanup: () => void): void;
}

/** A page of the window; applying the draft is the window's own button, always in reach. */
export function draftPage(_context: PageContext, title: string, iconName: string): Adw.PreferencesPage {
    return new Adw.PreferencesPage({ title, icon_name: iconName });
}

/** The scrolled window inside a page, which holds where the user has scrolled to. */
function scroller(widget: Gtk.Widget): Gtk.ScrolledWindow | null {
    if (widget instanceof Gtk.ScrolledWindow)
        return widget;
    for (let child = widget.get_first_child(); child !== null; child = child.get_next_sibling()) {
        const found = scroller(child);
        if (found !== null)
            return found;
    }
    return null;
}

/**
 * A window's bottom bar holding its main action at the right, held well in from the window's rounded corner, so
 * nothing that fills the corner (window borders that square it off) is drawn over it.
 */
export function actionBar(action: Gtk.Widget): Gtk.Widget {
    const bar = new Gtk.Box({ halign: Gtk.Align.END, margin_top: 12, margin_bottom: 12, margin_start: 12, margin_end: 12 });
    bar.append(action);
    return bar;
}

/** Back to the top of a page, as it opens. */
export function scrollToTop(page: Gtk.Widget): void {
    const adjustment = scroller(page)?.vadjustment;
    if (adjustment)
        adjustment.value = 0;
}

/** Runs a change that rebuilds a page's rows and leaves the page where the user had scrolled it. */
export function keepScroll(page: Gtk.Widget, change: () => void): void {
    const adjustment = scroller(page)?.vadjustment;
    const position = adjustment?.value ?? 0;
    change();
    if (adjustment)
        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            adjustment.value = position;
            return GLib.SOURCE_REMOVE;
        });
}

/** One choice of a radio list. */
export interface RadioChoice {
    readonly value: string;
    readonly title: string;
    /** A picture shown before the title. */
    readonly thumbnail?: () => Gtk.Widget;
}

/** A list of rows of which exactly one is chosen, as radio buttons. */
export interface RadioList {
    readonly rows: Adw.ActionRow[];
    /** Shows a value as the chosen one, without calling back. */
    select(value: string): void;
}

/** Radio rows over the choices, calling back with the value the user picks. */
export function radioList(choices: readonly RadioChoice[], selected: string, chosen: (value: string) => void): RadioList {
    let silent = false;
    let leader: Gtk.CheckButton | null = null;
    const checks = new Map<string, Gtk.CheckButton>();
    const rows = choices.map(choice => {
        const row = new Adw.ActionRow({ title: choice.title });
        const check = new Gtk.CheckButton({ valign: Gtk.Align.CENTER });
        if (leader !== null)
            check.set_group(leader);
        leader ??= check;
        check.connect('toggled', () => {
            if (check.active && !silent)
                chosen(choice.value);
        });
        row.add_prefix(check);
        if (choice.thumbnail !== undefined)
            row.add_prefix(choice.thumbnail());
        row.activatable_widget = check;
        checks.set(choice.value, check);
        return row;
    });
    const select = (value: string) => {
        silent = true;
        const check = checks.get(value);
        if (check !== undefined)
            check.active = true;
        else
            for (const other of checks.values())
                other.set_active(false);
        silent = false;
    };
    select(selected);
    return { rows, select };
}

const choiceSetters = new WeakMap<Adw.ComboRow, (value: string) => void>();

/** Shows a value in a combo row made by choiceRow, without calling back. */
export function showChoice(row: Adw.ComboRow, value: string): void {
    choiceSetters.get(row)?.(value);
}

/** A combo row over labelled values, calling back with the value chosen. */
export function choiceRow(title: string, choices: readonly (readonly [string, string])[], selected: string, chosen: (value: string) => void): Adw.ComboRow {
    const row = new Adw.ComboRow({ title, model: Gtk.StringList.new(choices.map(([, label]) => label)) });
    row.selected = Math.max(0, choices.findIndex(([value]) => value === selected));
    choiceSetters.set(row, value => {
        selected = value;
        row.selected = Math.max(0, choices.findIndex(([candidate]) => candidate === value));
    });
    row.connect('notify::selected', () => {
        const choice = choices[row.selected];
        if (choice !== undefined && choice[0] !== selected) {
            selected = choice[0];
            chosen(choice[0]);
        }
    });
    return row;
}

/** Replaces a group's rows, for pages whose lists change. */
export function refill(group: Adw.PreferencesGroup, rows: readonly Gtk.Widget[], previous: Gtk.Widget[]): Gtk.Widget[] {
    for (const row of previous)
        group.remove(row);
    for (const row of rows)
        group.add(row);
    return [...rows];
}

/** A color button showing a #rrggbb color, calling back with the one picked; the same editor everywhere. */
export function colorButton(color: string, title: string, picked: (color: string) => void): ColorPickerControl {
    return colorPicker.create(color, title, picked);
}

/** A round patch of color. */
export function swatch(color: string, size: number): Gtk.DrawingArea {
    const rgba = new Gdk.RGBA();
    rgba.parse(color);
    const area = new Gtk.DrawingArea({ content_width: size, content_height: size, valign: Gtk.Align.CENTER, tooltip_text: color });
    area.set_draw_func((_area, cr: CairoContext, width: number, height: number) => {
        cr.arc(width / 2, height / 2, Math.min(width, height) / 2 - 0.5, 0, 2 * Math.PI);
        cr.setSourceRGBA(rgba.red, rgba.green, rgba.blue, 1);
        cr.fillPreserve();
        cr.setSourceRGBA(0.5, 0.5, 0.5, 0.35);
        cr.setLineWidth(1);
        cr.stroke();
        cr.$dispose();
    });
    return area;
}

/** The part of a cairo context drawing a swatch uses. */
interface CairoContext {
    arc(x: number, y: number, radius: number, start: number, end: number): void;
    setSourceRGBA(red: number, green: number, blue: number, alpha: number): void;
    fillPreserve(): void;
    setLineWidth(width: number): void;
    stroke(): void;
    $dispose(): void;
}
