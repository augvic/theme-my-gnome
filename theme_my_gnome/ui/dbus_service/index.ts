import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import type { Logger } from '../../logger/index.js';
import type { ProfileSwitcher } from '../profile_switcher/index.js';

const OBJECT_PATH = '/io/github/augvic/ThemeMyGnome';
const INTERFACE = `<node>
  <interface name="io.github.augvic.ThemeMyGnome">
    <method name="ApplyProfile"><arg type="s" direction="in" name="path"/></method>
    <method name="CreateBackup"><arg type="s" direction="out" name="report"/></method>
    <method name="RestoreBackup">
      <arg type="s" direction="in" name="identifier"/>
      <arg type="s" direction="out" name="report"/>
    </method>
    <method name="ApplyAppearance">
      <arg type="s" direction="in" name="profile"/>
      <arg type="s" direction="out" name="report"/>
    </method>
  </interface>
</node>`;

/**
 * What Theme My GNOME's preferences window asks of the Shell, on GNOME Shell's own D-Bus connection: switching to a
 * profile goes through the same dark screen and reopening of apps as the quick switcher.
 */
export class DBusService {
    private exported: Gio.DBusExportedObject | null = null;

    constructor(private readonly switcher: ProfileSwitcher, private readonly logger: Logger) {}

    enable(): void {
        this.exported = Gio.DBusExportedObject.wrapJSObject(INTERFACE, {
            ApplyProfile: (path: string) => {
                this.switcher.switchTo(path).catch(error => this.logger.error(`Could not switch to ${path}`, error));
            },
            CreateBackupAsync: (_parameters: [], invocation: Gio.DBusMethodInvocation) => {
                this.switcher.createBackup().then(reply => {
                    invocation.return_value(new GLib.Variant('(s)', [JSON.stringify(reply)]));
                }).catch(error => {
                    this.logger.error('Could not create the backup', error);
                    invocation.return_dbus_error('org.freedesktop.DBus.Error.Failed', error instanceof Error ? error.message : String(error));
                });
            },
            RestoreBackupAsync: ([identifier]: [string], invocation: Gio.DBusMethodInvocation) => {
                this.switcher.restoreBackup(identifier).then(reply => {
                    invocation.return_value(new GLib.Variant('(s)', [JSON.stringify(reply)]));
                }).catch(error => {
                    this.logger.error('Could not restore the backup', error);
                    invocation.return_dbus_error('org.freedesktop.DBus.Error.Failed', error instanceof Error ? error.message : String(error));
                });
            },
            // The report as JSON: the targets' outcomes, or {"cancelled": true} when the user cancelled.
            ApplyAppearanceAsync: ([profile]: [string], invocation: Gio.DBusMethodInvocation) => {
                this.switcher.applyDraft(profile).then(reply => {
                    invocation.return_value(new GLib.Variant('(s)', [JSON.stringify(reply ?? { cancelled: true })]));
                }).catch(error => {
                    this.logger.error('Could not apply the look', error);
                    invocation.return_dbus_error('org.freedesktop.DBus.Error.Failed', error instanceof Error ? error.message : String(error));
                });
            },
        });
        this.exported.export(Gio.DBus.session, OBJECT_PATH);
    }

    disable(): void {
        this.exported?.unexport();
        this.exported = null;
    }
}
