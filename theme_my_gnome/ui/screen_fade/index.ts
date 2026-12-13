import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const FRAME_TIMEOUT_MILLISECONDS = 250;

/**
 * A black layer over the whole screen, the top bar and every window included, so a new look is applied unseen: panels
 * and apps reload behind it, and it fades away once everything has settled.
 */
export class ScreenFade {
    private veil: St.Widget | null = null;

    async down(milliseconds: number): Promise<void> {
        const veil = this.ensure();
        // Clutter can skip the first implicit transition before the new actor has been laid out.
        await this.waitForFrame(veil);
        if (this.veil === veil)
            await this.ease(veil, 255, milliseconds, Clutter.AnimationMode.EASE_OUT_CUBIC);
    }

    async up(milliseconds: number): Promise<void> {
        if (this.veil === null)
            return;
        await this.ease(this.veil, 0, milliseconds);
        this.destroy();
    }

    destroy(): void {
        const veil = this.veil;
        this.veil = null;
        veil?.destroy();
    }

    private ensure(): St.Widget {
        if (this.veil !== null)
            return this.veil;
        const veil = new St.Widget({ style: 'background-color: black;', opacity: 0, reactive: true });
        veil.add_constraint(new Clutter.BindConstraint({ source: global.stage, coordinate: Clutter.BindCoordinate.ALL }));
        Main.uiGroup.add_child(veil);
        Main.uiGroup.set_child_above_sibling(veil, null);
        this.veil = veil;
        return veil;
    }

    private waitForFrame(veil: St.Widget): Promise<void> {
        return new Promise(resolve => {
            const stage = global.stage;
            const finish = () => {
                stage.disconnect(updated);
                veil.disconnect(destroyed);
                if (timeout !== 0)
                    GLib.source_remove(timeout);
                resolve();
            };
            const updated = stage.connect('after-update', finish);
            const destroyed = veil.connect('destroy', finish);
            // A sleeping display may have no frame clock updates.
            let timeout = GLib.timeout_add(GLib.PRIORITY_DEFAULT, FRAME_TIMEOUT_MILLISECONDS, () => {
                timeout = 0;
                finish();
                return GLib.SOURCE_REMOVE;
            });
            stage.queue_redraw();
        });
    }

    private ease(veil: St.Widget, opacity: number, milliseconds: number, mode = Clutter.AnimationMode.EASE_IN_OUT_CUBIC): Promise<void> {
        return new Promise(resolve => {
            veil.remove_all_transitions();
            veil.ease({ opacity, duration: milliseconds, mode, onStopped: () => resolve() });
        });
    }
}
