import type Gio from 'gi://Gio';
import type { AppDisplay } from 'resource:///org/gnome/shell/ui/appDisplay.js';
import type { Overview } from 'resource:///org/gnome/shell/ui/overview.js';

import { ORIGINAL_LAYOUT } from '../../backends/applications/index.js';

/** Keeps the visible app grid in order after GNOME adds or removes icons. */
export class AppGridOrder {
    private disconnect: (() => void) | null = null;

    constructor(
        private readonly settings: Gio.Settings,
        private readonly overview: Overview,
        private readonly queueRedisplay: (workId: string) => void,
    ) {}

    enable(): void {
        const display = this.overview._overview?.controls.appDisplay;
        if (!display || this.disconnect)
            return;
        // GNOME emits this after updating membership, including when favorites change.
        const loaded = display.connect('view-loaded', () => this.sort(display));
        const changed = this.settings.connect(`changed::${ORIGINAL_LAYOUT}`, () => this.sort(display));
        // Dragging changes icon positions directly. Sort after GNOME finishes the drop.
        const dragEnd = this.overview.connect('item-drag-end', () => {
            if (this.alphabetical())
                this.queueRedisplay(display._redisplayWorkId);
        });
        this.disconnect = () => {
            display.disconnect(loaded);
            this.settings.disconnect(changed);
            this.overview.disconnect(dragEnd);
        };
        this.sort(display);
    }

    disable(): void {
        this.disconnect?.();
        this.disconnect = null;
    }

    private alphabetical(): boolean {
        return this.settings.get_string(ORIGINAL_LAYOUT) !== '';
    }

    private sort(display: AppDisplay): void {
        const grid = display._grid;
        const capacity = grid.itemsPerPage;
        if (!this.alphabetical() || this.overview._inItemDrag || capacity < 1)
            return;
        const sorted = display.getAllItems().filter(item => item.visible).sort((a, b) => a.name.localeCompare(b.name));
        for (const [index, item] of sorted.entries()) {
            const page = Math.floor(index / capacity);
            const position = index % capacity;
            if (page >= grid.nPages || grid.getItemsAtPage(page)[position] !== item)
                display._moveItem(item, page, position);
        }
    }
}
