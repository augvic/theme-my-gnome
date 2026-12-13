#!/bin/sh
# theme-my-gnome-login-screen: applies the user's appearance to the login screen.
#
# Written by Theme My GNOME (https://github.com/augvic/chameleon) for GDM, GNOME's login screen. It runs as root through
# pkexec, and once the user allows it, without a password. So it trusts none of its arguments: every value is checked
# against a strict pattern, it writes only the files named below, it generates their contents itself, and it reads
# the user's own files (icon and cursor themes, and fonts) with that user's permissions.
#
#   theme-my-gnome-login-screen version
#   theme-my-gnome-login-screen apply --manager gdm
#       --accent '#rrggbb' --accent-foreground '#rrggbb' --gnome-accent NAME
#       [--cursor-theme NAME --cursor-size N] [--icon-theme NAME] [--font-name FONT]
#       [--copy-icon-theme FOLDER]... [--copy-font FILE]... [--color-scheme light|dark]
#       [--gdm-colors BACKGROUND,SURFACE,ENTRY,ENTRY-HOVER,TEXT,DIM-TEXT]
#   theme-my-gnome-login-screen uninstall
#
# It takes over from chameleon-login-screen, the same helper under the name of the app Theme My GNOME grew from: its
# files are adopted or removed, so neither its permission nor its changes to the login screen are left behind.
set -eu
umask 022
HELPER_VERSION=6
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
export PATH
NL='
'
INSTALLED_HELPER=/usr/local/libexec/theme-my-gnome-login-screen
POLKIT_RULE=/etc/polkit-1/rules.d/50-theme-my-gnome-login-screen.rules
LEGACY_HELPER=/usr/local/libexec/chameleon-login-screen
LEGACY_RULE=/etc/polkit-1/rules.d/50-chameleon-login-screen.rules
NAME_PATTERN='[A-Za-z0-9][A-Za-z0-9._+-]{0,127}'
COLOR_PATTERN='#[0-9A-Fa-f]{6}'
GNOME_ACCENTS='blue|teal|green|yellow|orange|red|pink|purple|slate'
MAX_THEME_BYTES=209715200
MAX_FONT_BYTES=67108864

fail() {
    printf 'theme-my-gnome-login-screen: %s\n' "$*" >&2
    exit 1
}

matches() {
    case "$1" in *"$NL"* | "") return 1 ;; esac
    printf '%s\n' "$1" | grep -Eq "^($2)\$"
}

# As root it always works on the real system, for the user pkexec names. Unprivileged it works on a scratch copy of
# a system, for the tests.
if [ "$(id -u)" -eq 0 ]; then
    ROOT=""
    CALLER="${PKEXEC_UID:-}"
    matches "$CALLER" '[0-9]+' || fail "must be started through pkexec"
else
    ROOT="${THEME_MY_GNOME_SYSTEM_ROOT:-}"
    [ -n "$ROOT" ] || fail "must run as root"
    CALLER="$(id -u)"
fi

is_root() {
    [ -z "$ROOT" ]
}

# passwd_field USER-OR-UID FIELD: a field of the user's passwd entry, empty when there is none.
passwd_field() {
    if is_root; then
        getent passwd "$1" | cut -d: -f"$2"
    elif [ -f "$ROOT/etc/passwd" ]; then
        awk -F: -v who="$1" -v field="$2" '$1 == who || $3 == who { print $field; exit }' "$ROOT/etc/passwd"
    fi
}

as_caller() {
    if is_root; then
        setpriv --reuid="$CALLER" --regid="$(passwd_field "$CALLER" 4)" --init-groups -- "$@"
    else
        "$@"
    fi
}

# write_file PATH: replaces a root-owned file with stdin, all at once.
write_file() {
    mkdir -p "$(dirname "$1")"
    temporary="$(mktemp "$1.XXXXXX")"
    cat >"$temporary"
    chmod 644 "$temporary"
    mv -f "$temporary" "$1"
}

escape_backslashes() {
    printf '%s' "$1" | sed 's/\\/\\\\/g'
}

# copy_icon_theme FOLDER: an icon or cursor theme copied where the login screen can read it.
copy_icon_theme() {
    name="$(basename "$1")"
    matches "$name" "$NAME_PATTERN" || fail "invalid icon theme folder: $1"
    icons="$ROOT/usr/share/icons"
    target="$icons/$name"
    # Never replaces a theme the system installed: only an earlier copy made here (or by chameleon-login-screen).
    if [ -e "$target" ] && [ ! -f "$target/.theme-my-gnome-copy" ] && [ ! -f "$target/.chameleon-copy" ]; then
        return 0
    fi
    mkdir -p "$icons"
    work="$(mktemp -d "$icons/.theme-my-gnome.XXXXXX")"
    # Read as the user, links followed, so the copy holds only regular files the user can read anyway.
    { as_caller tar -C "$1" --hard-dereference --exclude=icon-theme.cache -chf - . || : >"$work/unreadable"; } |
        head -c "$((MAX_THEME_BYTES + 1))" >"$work/theme.tar"
    if [ -e "$work/unreadable" ]; then
        rm -rf "$work"
        fail "cannot read the icon theme $name"
    fi
    if [ "$(wc -c <"$work/theme.tar")" -gt "$MAX_THEME_BYTES" ]; then
        rm -rf "$work"
        fail "the icon theme $name is larger than 200 MB"
    fi
    # Reject special files before extraction. The archive must contain only directories and regular files.
    if ! tar --quoting-style=escape -tvf "$work/theme.tar" | awk '!/^[-d]/ { invalid = 1 } END { exit invalid }'; then
        rm -rf "$work"
        fail "the icon theme $name contains files that are not plain files"
    fi
    mkdir "$work/theme"
    if ! tar -C "$work/theme" --no-same-owner --no-same-permissions -xf "$work/theme.tar"; then
        rm -rf "$work"
        fail "cannot unpack the icon theme $name"
    fi
    chmod -R u=rwX,go=rX "$work/theme"
    : >"$work/theme/.theme-my-gnome-copy"
    rm -rf "$target"
    mv "$work/theme" "$target"
    rm -rf "$work"
}

# Read and inspect the font as the caller. A content hash confines writes to managed font files.
copy_font() (
    as_caller test -f "$1" || fail "the login screen font is not a regular file"
    folder="$ROOT/usr/local/share/fonts/theme-my-gnome-login"
    mkdir -p "$folder"
    temporary="$(mktemp "$folder/.font.XXXXXX")"
    trap 'rm -f "$temporary"' 0
    as_caller timeout 10 head -c "$((MAX_FONT_BYTES + 1))" -- "$1" >"$temporary" || fail "cannot read the login screen font"
    [ "$(wc -c <"$temporary")" -le "$MAX_FONT_BYTES" ] || fail "the login screen font is larger than 64 MB"
    case "$(head -c 4 "$temporary" | od -An -tx1 | tr -d ' \n')" in
        00010000|74727565) extension=ttf ;;
        4f54544f) extension=otf ;;
        74746366) extension=ttc ;;
        *) fail "the login screen font must be a TrueType or OpenType font" ;;
    esac
    digest="$(sha256sum "$temporary")"
    target="$folder/${digest%% *}.$extension"
    if [ ! -f "$target" ]; then
        chmod 644 "$temporary"
        as_caller timeout 10 fc-scan "$temporary" >/dev/null || fail "cannot use the login screen font"
        mv -f "$temporary" "$target"
    fi
)

# GDM draws the login screen with GNOME Shell's built-in theme, which no setting recolors: the theme itself is rebuilt
# with the scheme's colors laid over its login rules, menus, dialogs and popups. The original is kept beside it, and taken again
# whenever a GNOME Shell update replaces the rebuilt one.
THEME_RESOURCE="$ROOT/usr/share/gnome-shell/gnome-shell-theme.gresource"
THEME_BACKUP="$THEME_RESOURCE.theme-my-gnome-original"
THEME_STAMP="$ROOT/var/lib/theme-my-gnome/gdm-theme.sha256"
LOGIN_MARKER='/* >>> theme-my-gnome login >>> */'
# chameleon-login-screen's names for the same things.
LEGACY_THEME_BACKUP="$THEME_RESOURCE.chameleon-original"
LEGACY_THEME_STAMP="$ROOT/var/lib/chameleon/gdm-theme.sha256"
LEGACY_LOGIN_MARKER='/* >>> chameleon login >>> */'

hex_rgb() {
    printf '%d, %d, %d' "0x$(printf '%s' "$1" | cut -c2-3)" "0x$(printf '%s' "$1" | cut -c4-5)" "0x$(printf '%s' "$1" | cut -c6-7)"
}

# login_css: GNOME Shell's login screen rules, its neutral grays replaced by the scheme's colors. Kept inside GDM's
# login dialog: the lock screen of a session draws over the blurred wallpaper and keeps GNOME's own colors.
login_css() {
    IFS=, read -r bg surface entry entry_hover ink dim <<GDM_COLORS_END
$GDM_COLORS
GDM_COLORS_END
    shade=st-lighten
    [ "${THEME_SCHEME:-$SCHEME}" != light ] || shade=st-darken
    sed -e "s/@BG_RGB@/$(hex_rgb "$bg")/g" -e "s/@SURFACE_RGB@/$(hex_rgb "$surface")/g" -e "s/@INK_RGB@/$(hex_rgb "$ink")/g" \
        -e "s/@BG@/$bg/g" -e "s/@SURFACE@/$surface/g" -e "s/@ENTRY_HOVER@/$entry_hover/g" -e "s/@ENTRY@/$entry/g" \
        -e "s/@INK@/$ink/g" -e "s/@DIM@/$dim/g" -e "s/@SHADE@/$shade/g" <<'THEME_MY_GNOME_LOGIN_CSS'
.login-dialog .login-dialog-button.next-button, .login-dialog .login-dialog-button.a11y-button, .login-dialog .login-dialog-button.cancel-button, .login-dialog .login-dialog-button.switch-user-button, .login-dialog .login-dialog-button.login-dialog-auth-menu-button, .login-dialog .login-dialog-button.login-dialog-session-list-button { color: @INK@; background-color: st-mix(@INK@, @SURFACE@, 9%); }
.login-dialog .login-dialog-button.next-button:focus, .login-dialog .login-dialog-button.a11y-button:focus, .login-dialog .login-dialog-button.cancel-button:focus, .login-dialog .login-dialog-button.switch-user-button:focus, .login-dialog .login-dialog-button.login-dialog-auth-menu-button:focus, .login-dialog .login-dialog-button.login-dialog-session-list-button:focus { color: @INK@; box-shadow: inset 0 0 0 2px st-transparentize(st-mix(-st-accent-color, #ffffff, 60%), 0.2) !important; background-color: st-mix(st-mix(-st-accent-color, #ffffff, 60%), st-mix(@INK@, @SURFACE@, 9%), 5%); }
.login-dialog .login-dialog-button.next-button:focus:hover, .login-dialog .login-dialog-button.a11y-button:focus:hover, .login-dialog .login-dialog-button.cancel-button:focus:hover, .login-dialog .login-dialog-button.switch-user-button:focus:hover, .login-dialog .login-dialog-button.login-dialog-auth-menu-button:focus:hover, .login-dialog .login-dialog-button.login-dialog-session-list-button:focus:hover { background-color: st-mix(st-mix(-st-accent-color, #ffffff, 60%), @SHADE@(st-mix(@INK@, @SURFACE@, 9%), 4%), 5%); }
.login-dialog .login-dialog-button.next-button:hover, .login-dialog .login-dialog-button.a11y-button:hover, .login-dialog .login-dialog-button.cancel-button:hover, .login-dialog .login-dialog-button.switch-user-button:hover, .login-dialog .login-dialog-button.login-dialog-auth-menu-button:hover, .login-dialog .login-dialog-button.login-dialog-session-list-button:hover { color: @INK@; background-color: @SHADE@(st-mix(@INK@, @SURFACE@, 9%), 4%); }
.login-dialog .login-dialog-button.next-button:insensitive, .login-dialog .login-dialog-button.a11y-button:insensitive, .login-dialog .login-dialog-button.cancel-button:insensitive, .login-dialog .login-dialog-button.switch-user-button:insensitive, .login-dialog .login-dialog-button.login-dialog-auth-menu-button:insensitive, .login-dialog .login-dialog-button.login-dialog-session-list-button:insensitive { color: st-transparentize(#ffffff, 0.5); background-color: st-darken(st-mix(@INK@, @SURFACE@, 9%), 3%); }
.login-dialog .login-dialog-button.next-button:selected, .login-dialog .login-dialog-button.a11y-button:selected, .login-dialog .login-dialog-button.cancel-button:selected, .login-dialog .login-dialog-button.switch-user-button:selected, .login-dialog .login-dialog-button.login-dialog-auth-menu-button:selected, .login-dialog .login-dialog-button.login-dialog-session-list-button:selected, .login-dialog .login-dialog-button.next-button:active, .login-dialog .login-dialog-button.a11y-button:active, .login-dialog .login-dialog-button.cancel-button:active, .login-dialog .login-dialog-button.switch-user-button:active, .login-dialog .login-dialog-button.login-dialog-auth-menu-button:active, .login-dialog .login-dialog-button.login-dialog-session-list-button:active { color: @INK@; background-color: @SHADE@(st-mix(@INK@, @SURFACE@, 9%), 9%); }
.login-dialog .login-dialog-button.next-button:selected:hover, .login-dialog .login-dialog-button.a11y-button:selected:hover, .login-dialog .login-dialog-button.cancel-button:selected:hover, .login-dialog .login-dialog-button.switch-user-button:selected:hover, .login-dialog .login-dialog-button.login-dialog-auth-menu-button:selected:hover, .login-dialog .login-dialog-button.login-dialog-session-list-button:selected:hover, .login-dialog .login-dialog-button.next-button:active:hover, .login-dialog .login-dialog-button.a11y-button:active:hover, .login-dialog .login-dialog-button.cancel-button:active:hover, .login-dialog .login-dialog-button.switch-user-button:active:hover, .login-dialog .login-dialog-button.login-dialog-auth-menu-button:active:hover, .login-dialog .login-dialog-button.login-dialog-session-list-button:active:hover { background-color: @SHADE@(@SHADE@(st-mix(@INK@, @SURFACE@, 9%), 9%), 4%); }
.login-dialog .login-dialog-button.next-button:selected:focus, .login-dialog .login-dialog-button.a11y-button:selected:focus, .login-dialog .login-dialog-button.cancel-button:selected:focus, .login-dialog .login-dialog-button.switch-user-button:selected:focus, .login-dialog .login-dialog-button.login-dialog-auth-menu-button:selected:focus, .login-dialog .login-dialog-button.login-dialog-session-list-button:selected:focus, .login-dialog .login-dialog-button.next-button:active:focus, .login-dialog .login-dialog-button.a11y-button:active:focus, .login-dialog .login-dialog-button.cancel-button:active:focus, .login-dialog .login-dialog-button.switch-user-button:active:focus, .login-dialog .login-dialog-button.login-dialog-auth-menu-button:active:focus, .login-dialog .login-dialog-button.login-dialog-session-list-button:active:focus { background-color: st-mix(st-mix(-st-accent-color, #ffffff, 60%), @SHADE@(st-mix(@INK@, @SURFACE@, 9%), 9%), 5%); }
.login-dialog .login-dialog-button.next-button:checked, .login-dialog .login-dialog-button.a11y-button:checked, .login-dialog .login-dialog-button.cancel-button:checked, .login-dialog .login-dialog-button.switch-user-button:checked, .login-dialog .login-dialog-button.login-dialog-auth-menu-button:checked, .login-dialog .login-dialog-button.login-dialog-session-list-button:checked { color: @INK@; background-color: @SHADE@(st-mix(@INK@, @SURFACE@, 9%), 8%); }
.login-dialog .login-dialog-button.next-button:checked:hover, .login-dialog .login-dialog-button.a11y-button:checked:hover, .login-dialog .login-dialog-button.cancel-button:checked:hover, .login-dialog .login-dialog-button.switch-user-button:checked:hover, .login-dialog .login-dialog-button.login-dialog-auth-menu-button:checked:hover, .login-dialog .login-dialog-button.login-dialog-session-list-button:checked:hover { background-color: @SHADE@(@SHADE@(st-mix(@INK@, @SURFACE@, 9%), 8%), 4%); }
.login-dialog .login-dialog-button.next-button:checked:active, .login-dialog .login-dialog-button.a11y-button:checked:active, .login-dialog .login-dialog-button.cancel-button:checked:active, .login-dialog .login-dialog-button.switch-user-button:checked:active, .login-dialog .login-dialog-button.login-dialog-auth-menu-button:checked:active, .login-dialog .login-dialog-button.login-dialog-session-list-button:checked:active { background-color: @SHADE@(@SHADE@(st-mix(@INK@, @SURFACE@, 9%), 8%), 9%); }
.login-dialog .flat.login-dialog-button.next-button, .login-dialog .flat.login-dialog-button.a11y-button, .login-dialog .flat.login-dialog-button.cancel-button, .login-dialog .flat.login-dialog-button.switch-user-button, .login-dialog .flat.login-dialog-button.login-dialog-auth-menu-button, .login-dialog .flat.login-dialog-button.login-dialog-session-list-button { color: @INK@; background-color: @SURFACE@; }
.login-dialog .flat.login-dialog-button.next-button:focus, .login-dialog .flat.login-dialog-button.a11y-button:focus, .login-dialog .flat.login-dialog-button.cancel-button:focus, .login-dialog .flat.login-dialog-button.switch-user-button:focus, .login-dialog .flat.login-dialog-button.login-dialog-auth-menu-button:focus, .login-dialog .flat.login-dialog-button.login-dialog-session-list-button:focus { color: @INK@; box-shadow: inset 0 0 0 2px st-transparentize(st-mix(-st-accent-color, #ffffff, 60%), 0.2) !important; background-color: st-mix(st-mix(-st-accent-color, #ffffff, 60%), rgba(@SURFACE_RGB@, 0.25), 5%); }
.login-dialog .flat.login-dialog-button.next-button:focus:hover, .login-dialog .flat.login-dialog-button.a11y-button:focus:hover, .login-dialog .flat.login-dialog-button.cancel-button:focus:hover, .login-dialog .flat.login-dialog-button.switch-user-button:focus:hover, .login-dialog .flat.login-dialog-button.login-dialog-auth-menu-button:focus:hover, .login-dialog .flat.login-dialog-button.login-dialog-session-list-button:focus:hover { background-color: st-mix(st-mix(-st-accent-color, #ffffff, 60%), @SHADE@(@SURFACE@, 7%), 5%); }
.login-dialog .flat.login-dialog-button.next-button:hover, .login-dialog .flat.login-dialog-button.a11y-button:hover, .login-dialog .flat.login-dialog-button.cancel-button:hover, .login-dialog .flat.login-dialog-button.switch-user-button:hover, .login-dialog .flat.login-dialog-button.login-dialog-auth-menu-button:hover, .login-dialog .flat.login-dialog-button.login-dialog-session-list-button:hover { color: @INK@; background-color: @SHADE@(@SURFACE@, 7%); }
.login-dialog .flat.login-dialog-button.next-button:insensitive, .login-dialog .flat.login-dialog-button.a11y-button:insensitive, .login-dialog .flat.login-dialog-button.cancel-button:insensitive, .login-dialog .flat.login-dialog-button.switch-user-button:insensitive, .login-dialog .flat.login-dialog-button.login-dialog-auth-menu-button:insensitive, .login-dialog .flat.login-dialog-button.login-dialog-session-list-button:insensitive { color: st-transparentize(#ffffff, 0.5); background-color: @SURFACE@; }
.login-dialog .flat.login-dialog-button.next-button:selected, .login-dialog .flat.login-dialog-button.a11y-button:selected, .login-dialog .flat.login-dialog-button.cancel-button:selected, .login-dialog .flat.login-dialog-button.switch-user-button:selected, .login-dialog .flat.login-dialog-button.login-dialog-auth-menu-button:selected, .login-dialog .flat.login-dialog-button.login-dialog-session-list-button:selected, .login-dialog .flat.login-dialog-button.next-button:active, .login-dialog .flat.login-dialog-button.a11y-button:active, .login-dialog .flat.login-dialog-button.cancel-button:active, .login-dialog .flat.login-dialog-button.switch-user-button:active, .login-dialog .flat.login-dialog-button.login-dialog-auth-menu-button:active, .login-dialog .flat.login-dialog-button.login-dialog-session-list-button:active { color: @INK@; background-color: @SHADE@(@SURFACE@, 9%); }
.login-dialog .flat.login-dialog-button.next-button:selected:hover, .login-dialog .flat.login-dialog-button.a11y-button:selected:hover, .login-dialog .flat.login-dialog-button.cancel-button:selected:hover, .login-dialog .flat.login-dialog-button.switch-user-button:selected:hover, .login-dialog .flat.login-dialog-button.login-dialog-auth-menu-button:selected:hover, .login-dialog .flat.login-dialog-button.login-dialog-session-list-button:selected:hover, .login-dialog .flat.login-dialog-button.next-button:active:hover, .login-dialog .flat.login-dialog-button.a11y-button:active:hover, .login-dialog .flat.login-dialog-button.cancel-button:active:hover, .login-dialog .flat.login-dialog-button.switch-user-button:active:hover, .login-dialog .flat.login-dialog-button.login-dialog-auth-menu-button:active:hover, .login-dialog .flat.login-dialog-button.login-dialog-session-list-button:active:hover { background-color: @SHADE@(@SHADE@(@SURFACE@, 9%), 7%); }
.login-dialog .flat.login-dialog-button.next-button:selected:focus, .login-dialog .flat.login-dialog-button.a11y-button:selected:focus, .login-dialog .flat.login-dialog-button.cancel-button:selected:focus, .login-dialog .flat.login-dialog-button.switch-user-button:selected:focus, .login-dialog .flat.login-dialog-button.login-dialog-auth-menu-button:selected:focus, .login-dialog .flat.login-dialog-button.login-dialog-session-list-button:selected:focus, .login-dialog .flat.login-dialog-button.next-button:active:focus, .login-dialog .flat.login-dialog-button.a11y-button:active:focus, .login-dialog .flat.login-dialog-button.cancel-button:active:focus, .login-dialog .flat.login-dialog-button.switch-user-button:active:focus, .login-dialog .flat.login-dialog-button.login-dialog-auth-menu-button:active:focus, .login-dialog .flat.login-dialog-button.login-dialog-session-list-button:active:focus { background-color: st-mix(st-mix(-st-accent-color, #ffffff, 60%), @SHADE@(@SURFACE@, 9%), 5%); }
.login-dialog .flat.login-dialog-button.next-button:checked, .login-dialog .flat.login-dialog-button.a11y-button:checked, .login-dialog .flat.login-dialog-button.cancel-button:checked, .login-dialog .flat.login-dialog-button.switch-user-button:checked, .login-dialog .flat.login-dialog-button.login-dialog-auth-menu-button:checked, .login-dialog .flat.login-dialog-button.login-dialog-session-list-button:checked { color: @INK@; background-color: @SHADE@(@SURFACE@, 8%); }
.login-dialog .flat.login-dialog-button.next-button:checked:hover, .login-dialog .flat.login-dialog-button.a11y-button:checked:hover, .login-dialog .flat.login-dialog-button.cancel-button:checked:hover, .login-dialog .flat.login-dialog-button.switch-user-button:checked:hover, .login-dialog .flat.login-dialog-button.login-dialog-auth-menu-button:checked:hover, .login-dialog .flat.login-dialog-button.login-dialog-session-list-button:checked:hover { background-color: @SHADE@(@SHADE@(@SURFACE@, 8%), 7%); }
.login-dialog .flat.login-dialog-button.next-button:checked:active, .login-dialog .flat.login-dialog-button.a11y-button:checked:active, .login-dialog .flat.login-dialog-button.cancel-button:checked:active, .login-dialog .flat.login-dialog-button.switch-user-button:checked:active, .login-dialog .flat.login-dialog-button.login-dialog-auth-menu-button:checked:active, .login-dialog .flat.login-dialog-button.login-dialog-session-list-button:checked:active { background-color: @SHADE@(@SHADE@(@SURFACE@, 8%), 9%); }
.login-dialog .default.login-dialog-button.next-button:focus:hover, .login-dialog .default.login-dialog-button.a11y-button:focus:hover, .login-dialog .default.login-dialog-button.cancel-button:focus:hover, .login-dialog .default.login-dialog-button.switch-user-button:focus:hover, .login-dialog .default.login-dialog-button.login-dialog-auth-menu-button:focus:hover, .login-dialog .default.login-dialog-button.login-dialog-session-list-button:focus:hover { background-color: st-mix(st-mix(-st-accent-color, #ffffff, 60%), @SHADE@(-st-accent-color, 4%), 5%); }
.login-dialog .default.login-dialog-button.next-button:active:focus, .login-dialog .default.login-dialog-button.a11y-button:active:focus, .login-dialog .default.login-dialog-button.cancel-button:active:focus, .login-dialog .default.login-dialog-button.switch-user-button:active:focus, .login-dialog .default.login-dialog-button.login-dialog-auth-menu-button:active:focus, .login-dialog .default.login-dialog-button.login-dialog-session-list-button:active:focus { background-color: st-mix(st-mix(-st-accent-color, #ffffff, 60%), @SHADE@(-st-accent-color, 9%), 5%); }
.login-dialog .login-dialog-prompt-entry { background-color: @ENTRY@; color: rgba(@INK_RGB@, 0.7); }
.login-dialog .login-dialog-prompt-entry:hover { background-color: @ENTRY_HOVER@; color: @INK@; }
.login-dialog .login-dialog-prompt-entry:focus { box-shadow: inset 0 0 0 2px st-transparentize(st-mix(-st-accent-color, #ffffff, 60%), 0.2) !important; background-color: st-mix(st-mix(-st-accent-color, #ffffff, 60%), @ENTRY@, 5%); color: @INK@; }
.login-dialog .login-dialog-prompt-entry:insensitive { background-color: @SURFACE@; color: rgba(@INK_RGB@, 0.5); }
.login-dialog .login-dialog-prompt-entry StLabel.hint-text { color: rgba(@INK_RGB@, 0.7); }
.login-dialog .login-dialog-button.next-button, .login-dialog .login-dialog-button.a11y-button, .login-dialog .login-dialog-button.cancel-button, .login-dialog .login-dialog-button.switch-user-button, .login-dialog .login-dialog-button.login-dialog-auth-menu-button, .login-dialog .login-dialog-button.login-dialog-session-list-button { color: @INK@; background-color: st-mix(@INK@, @SURFACE@, 9%); }
.login-dialog .login-dialog-button.next-button:insensitive, .login-dialog .login-dialog-button.a11y-button:insensitive, .login-dialog .login-dialog-button.cancel-button:insensitive, .login-dialog .login-dialog-button.switch-user-button:insensitive, .login-dialog .login-dialog-button.login-dialog-auth-menu-button:insensitive, .login-dialog .login-dialog-button.login-dialog-session-list-button:insensitive { color: st-transparentize(@INK@, 0.5); background-color: st-darken(st-mix(@INK@, @SURFACE@, 9%), 3%); }
.login-dialog .login-dialog-button.next-button:focus, .login-dialog .login-dialog-button.a11y-button:focus, .login-dialog .login-dialog-button.cancel-button:focus, .login-dialog .login-dialog-button.switch-user-button:focus, .login-dialog .login-dialog-button.login-dialog-auth-menu-button:focus, .login-dialog .login-dialog-button.login-dialog-session-list-button:focus { color: @INK@; box-shadow: inset 0 0 0 2px st-transparentize(st-mix(-st-accent-color, #ffffff, 60%), 0.2) !important; background-color: st-mix(st-mix(-st-accent-color, #ffffff, 60%), st-mix(@INK@, @SURFACE@, 9%), 5%); }
.login-dialog .login-dialog-button.next-button:focus:hover, .login-dialog .login-dialog-button.a11y-button:focus:hover, .login-dialog .login-dialog-button.cancel-button:focus:hover, .login-dialog .login-dialog-button.switch-user-button:focus:hover, .login-dialog .login-dialog-button.login-dialog-auth-menu-button:focus:hover, .login-dialog .login-dialog-button.login-dialog-session-list-button:focus:hover { background-color: st-mix(st-mix(-st-accent-color, #ffffff, 60%), @SHADE@(st-mix(@INK@, @SURFACE@, 9%), 4%), 5%); }
.login-dialog .login-dialog-button.next-button:hover, .login-dialog .login-dialog-button.a11y-button:hover, .login-dialog .login-dialog-button.cancel-button:hover, .login-dialog .login-dialog-button.switch-user-button:hover, .login-dialog .login-dialog-button.login-dialog-auth-menu-button:hover, .login-dialog .login-dialog-button.login-dialog-session-list-button:hover { color: @INK@; background-color: @SHADE@(st-mix(@INK@, @SURFACE@, 9%), 4%); }
.login-dialog .login-dialog-button.next-button:active, .login-dialog .login-dialog-button.a11y-button:active, .login-dialog .login-dialog-button.cancel-button:active, .login-dialog .login-dialog-button.switch-user-button:active, .login-dialog .login-dialog-button.login-dialog-auth-menu-button:active, .login-dialog .login-dialog-button.login-dialog-session-list-button:active { color: @INK@; background-color: @SHADE@(st-mix(@INK@, @SURFACE@, 9%), 9%); }
.login-dialog .login-dialog-button.next-button:active:hover, .login-dialog .login-dialog-button.a11y-button:active:hover, .login-dialog .login-dialog-button.cancel-button:active:hover, .login-dialog .login-dialog-button.switch-user-button:active:hover, .login-dialog .login-dialog-button.login-dialog-auth-menu-button:active:hover, .login-dialog .login-dialog-button.login-dialog-session-list-button:active:hover { background-color: @SHADE@(@SHADE@(st-mix(@INK@, @SURFACE@, 9%), 9%), 4%); }
.login-dialog .login-dialog-button.next-button:active:focus, .login-dialog .login-dialog-button.a11y-button:active:focus, .login-dialog .login-dialog-button.cancel-button:active:focus, .login-dialog .login-dialog-button.switch-user-button:active:focus, .login-dialog .login-dialog-button.login-dialog-auth-menu-button:active:focus, .login-dialog .login-dialog-button.login-dialog-session-list-button:active:focus { background-color: st-mix(st-mix(-st-accent-color, #ffffff, 60%), @SHADE@(st-mix(@INK@, @SURFACE@, 9%), 9%), 5%); }
.login-dialog .login-dialog-button.next-button:checked, .login-dialog .login-dialog-button.a11y-button:checked, .login-dialog .login-dialog-button.cancel-button:checked, .login-dialog .login-dialog-button.switch-user-button:checked, .login-dialog .login-dialog-button.login-dialog-auth-menu-button:checked, .login-dialog .login-dialog-button.login-dialog-session-list-button:checked { color: @INK@; background-color: @SHADE@(st-mix(@INK@, @SURFACE@, 9%), 8%); }
.login-dialog .login-dialog-button.next-button:checked:hover, .login-dialog .login-dialog-button.a11y-button:checked:hover, .login-dialog .login-dialog-button.cancel-button:checked:hover, .login-dialog .login-dialog-button.switch-user-button:checked:hover, .login-dialog .login-dialog-button.login-dialog-auth-menu-button:checked:hover, .login-dialog .login-dialog-button.login-dialog-session-list-button:checked:hover { background-color: @SHADE@(@SHADE@(st-mix(@INK@, @SURFACE@, 9%), 8%), 4%); }
.login-dialog .login-dialog-button.next-button:checked:active, .login-dialog .login-dialog-button.a11y-button:checked:active, .login-dialog .login-dialog-button.cancel-button:checked:active, .login-dialog .login-dialog-button.switch-user-button:checked:active, .login-dialog .login-dialog-button.login-dialog-auth-menu-button:checked:active, .login-dialog .login-dialog-button.login-dialog-session-list-button:checked:active { background-color: @SHADE@(@SHADE@(st-mix(@INK@, @SURFACE@, 9%), 8%), 9%); }
#panel.login-screen .panel-button.screen-recording-indicator { color: @INK@; box-shadow: inset 0 0 0 100px #c01c28; }
#panel.login-screen .panel-button.screen-sharing-indicator { color: @INK@; box-shadow: inset 0 0 0 100px #ff7800; }
#panel.login-screen .panel-button { color: @INK@; }
#panel.login-screen .panel-button:focus, #panel.login-screen .panel-button:hover { box-shadow: inset 0 0 0 100px rgba(@INK_RGB@, 0.17); }
#panel.login-screen .panel-button:active, #panel.login-screen .panel-button:checked { box-shadow: inset 0 0 0 100px rgba(@INK_RGB@, 0.28); }
#panel.login-screen .panel-button:active:hover, #panel.login-screen .panel-button:checked:hover { box-shadow: inset 0 0 0 100px rgba(@INK_RGB@, 0.32); }
#panel.login-screen .panel-button.clock-display { color: @INK@; }
#panel.login-screen .panel-button.clock-display:focus, #panel.login-screen .panel-button.clock-display:hover { box-shadow: inset 0 0 0 100px rgba(@INK_RGB@, 0.17); }
#panel.login-screen .panel-button.clock-display:active, #panel.login-screen .panel-button.clock-display:checked { box-shadow: inset 0 0 0 100px rgba(@INK_RGB@, 0.28); }
#panel.login-screen .panel-button.clock-display:active:hover, #panel.login-screen .panel-button.clock-display:checked:hover { box-shadow: inset 0 0 0 100px rgba(@INK_RGB@, 0.32); }
#panel.login-screen .panel-button.clock-display:focus .clock, #panel.login-screen .panel-button.clock-display:hover .clock { box-shadow: inset 0 0 0 100px rgba(@INK_RGB@, 0.17); }
#panel.login-screen .panel-button.clock-display:active .clock, #panel.login-screen .panel-button.clock-display:checked .clock { box-shadow: inset 0 0 0 100px rgba(@INK_RGB@, 0.28); }
#panel.login-screen .panel-button.clock-display:active .clock:hover, #panel.login-screen .panel-button.clock-display:checked .clock:hover { box-shadow: inset 0 0 0 100px rgba(@INK_RGB@, 0.32); }
.login-dialog .background-app-item .login-dialog-button.next-button, .login-dialog .background-app-item .login-dialog-button.a11y-button, .login-dialog .background-app-item .login-dialog-button.cancel-button, .login-dialog .background-app-item .login-dialog-button.switch-user-button, .login-dialog .background-app-item .login-dialog-button.login-dialog-auth-menu-button, .login-dialog .background-app-item .login-dialog-button.login-dialog-session-list-button { background-color: rgba(@INK_RGB@, 0.13); }
.login-dialog .background-app-item .login-dialog-button.next-button:hover, .login-dialog .background-app-item .login-dialog-button.a11y-button:hover, .login-dialog .background-app-item .login-dialog-button.cancel-button:hover, .login-dialog .background-app-item .login-dialog-button.switch-user-button:hover, .login-dialog .background-app-item .login-dialog-button.login-dialog-auth-menu-button:hover, .login-dialog .background-app-item .login-dialog-button.login-dialog-session-list-button:hover { background-color: rgba(@INK_RGB@, 0.22); }
.login-dialog .background-app-item .login-dialog-button.next-button:active, .login-dialog .background-app-item .login-dialog-button.a11y-button:active, .login-dialog .background-app-item .login-dialog-button.cancel-button:active, .login-dialog .background-app-item .login-dialog-button.switch-user-button:active, .login-dialog .background-app-item .login-dialog-button.login-dialog-auth-menu-button:active, .login-dialog .background-app-item .login-dialog-button.login-dialog-session-list-button:active { background-color: rgba(@INK_RGB@, 0.31); }
.login-dialog .app-folder-dialog .login-dialog-button.next-button, .login-dialog .app-folder-dialog .login-dialog-button.a11y-button, .login-dialog .app-folder-dialog .login-dialog-button.cancel-button, .login-dialog .app-folder-dialog .login-dialog-button.switch-user-button, .login-dialog .app-folder-dialog .login-dialog-button.login-dialog-auth-menu-button, .login-dialog .app-folder-dialog .login-dialog-button.login-dialog-session-list-button { color: @INK@; background-color: st-mix(@INK@, @SURFACE@, 9%); }
.login-dialog .app-folder-dialog .login-dialog-button.next-button:hover, .login-dialog .app-folder-dialog .login-dialog-button.a11y-button:hover, .login-dialog .app-folder-dialog .login-dialog-button.cancel-button:hover, .login-dialog .app-folder-dialog .login-dialog-button.switch-user-button:hover, .login-dialog .app-folder-dialog .login-dialog-button.login-dialog-auth-menu-button:hover, .login-dialog .app-folder-dialog .login-dialog-button.login-dialog-session-list-button:hover { color: @INK@; background-color: @SHADE@(st-mix(@INK@, @SURFACE@, 9%), 4%); }
.login-dialog .app-folder-dialog .login-dialog-button.next-button:active, .login-dialog .app-folder-dialog .login-dialog-button.a11y-button:active, .login-dialog .app-folder-dialog .login-dialog-button.cancel-button:active, .login-dialog .app-folder-dialog .login-dialog-button.switch-user-button:active, .login-dialog .app-folder-dialog .login-dialog-button.login-dialog-auth-menu-button:active, .login-dialog .app-folder-dialog .login-dialog-button.login-dialog-session-list-button:active { color: @INK@; background-color: @SHADE@(st-mix(@INK@, @SURFACE@, 9%), 9%); }
.login-dialog .app-folder-dialog .login-dialog-button.next-button:active:hover, .login-dialog .app-folder-dialog .login-dialog-button.a11y-button:active:hover, .login-dialog .app-folder-dialog .login-dialog-button.cancel-button:active:hover, .login-dialog .app-folder-dialog .login-dialog-button.switch-user-button:active:hover, .login-dialog .app-folder-dialog .login-dialog-button.login-dialog-auth-menu-button:active:hover, .login-dialog .app-folder-dialog .login-dialog-button.login-dialog-session-list-button:active:hover { background-color: @SHADE@(@SHADE@(st-mix(@INK@, @SURFACE@, 9%), 9%), 4%); }
.login-dialog .app-folder-dialog .login-dialog-button.next-button:active:focus, .login-dialog .app-folder-dialog .login-dialog-button.a11y-button:active:focus, .login-dialog .app-folder-dialog .login-dialog-button.cancel-button:active:focus, .login-dialog .app-folder-dialog .login-dialog-button.switch-user-button:active:focus, .login-dialog .app-folder-dialog .login-dialog-button.login-dialog-auth-menu-button:active:focus, .login-dialog .app-folder-dialog .login-dialog-button.login-dialog-session-list-button:active:focus { background-color: st-mix(st-mix(-st-accent-color, #ffffff, 60%), @SHADE@(st-mix(@INK@, @SURFACE@, 9%), 9%), 5%); }
.login-dialog .user-icon { background-color: rgba(@INK_RGB@, 0.05); color: @INK@; }
.login-dialog .user-icon.user-avatar { box-shadow: inset 0 0 0 1px rgba(@INK_RGB@, 0.1); }
.login-dialog { color: @INK@; }
.login-dialog .caps-lock-warning-label, .login-dialog .login-dialog-message-warning { color: @INK@; }
.login-dialog .login-dialog-auth-menu-button-popup .login-dialog-auth-menu-item-section-label { color: @INK@; }
.login-dialog .login-dialog-auth-menu-button-popup .login-dialog-auth-menu-item-icon { color: @INK@; }
.login-dialog .login-dialog-auth-menu-button-popup .login-dialog-auth-menu-item-box-name { color: @INK@; }
.login-dialog .login-dialog-auth-menu-button-popup .login-dialog-auth-menu-item-box-description { color: @INK@; }
.login-dialog .login-dialog-banner-view .login-dialog-banner { color: @DIM@; }
.login-dialog .login-dialog-message-hint, .login-dialog .login-dialog-message { color: @DIM@; }
.login-dialog .login-dialog-not-listed-button { color: @INK@; background-color: @BG@; }
.login-dialog .login-dialog-not-listed-button:focus { color: @INK@; box-shadow: inset 0 0 0 2px st-transparentize(st-mix(-st-accent-color, #ffffff, 60%), 0.2) !important; background-color: st-mix(st-mix(-st-accent-color, #ffffff, 60%), rgba(@BG_RGB@, 0.25), 5%); }
.login-dialog .login-dialog-not-listed-button:focus:hover { background-color: st-mix(st-mix(-st-accent-color, #ffffff, 60%), @SHADE@(@BG@, 7%), 5%); }
.login-dialog .login-dialog-not-listed-button:hover { color: @INK@; background-color: @SHADE@(@BG@, 7%); }
.login-dialog .login-dialog-not-listed-button:active { color: @INK@; background-color: @SHADE@(@BG@, 9%); }
.login-dialog .login-dialog-not-listed-button:active:hover { background-color: @SHADE@(@SHADE@(@BG@, 9%), 7%); }
.login-dialog .login-dialog-not-listed-button:active:focus { background-color: st-mix(st-mix(-st-accent-color, #ffffff, 60%), @SHADE@(@BG@, 9%), 5%); }
.login-dialog .login-dialog-auth-list-title, .login-dialog .login-dialog-auth-list-item { color: @INK@; background-color: @ENTRY@; }
.login-dialog .login-dialog-auth-list-title:selected, .login-dialog .login-dialog-auth-list-title:focus, .login-dialog .login-dialog-auth-list-item:selected, .login-dialog .login-dialog-auth-list-item:focus { color: @INK@; box-shadow: inset 0 0 0 2px st-transparentize(st-mix(-st-accent-color, #ffffff, 60%), 0.2) !important; background-color: st-mix(st-mix(-st-accent-color, #ffffff, 60%), @ENTRY@, 5%); }
.login-dialog .login-dialog-auth-list-title:selected:hover, .login-dialog .login-dialog-auth-list-title:focus:hover, .login-dialog .login-dialog-auth-list-item:selected:hover, .login-dialog .login-dialog-auth-list-item:focus:hover { background-color: st-mix(st-mix(-st-accent-color, #ffffff, 60%), @SHADE@(@ENTRY@, 4%), 5%); }
.login-dialog .login-dialog-auth-list-title:hover, .login-dialog .login-dialog-auth-list-item:hover { color: @INK@; background-color: @SHADE@(@ENTRY@, 4%); }
.login-dialog .login-dialog-auth-list-title:active, .login-dialog .login-dialog-auth-list-item:active { color: @INK@; background-color: @SHADE@(@ENTRY@, 9%); }
.login-dialog .login-dialog-auth-list-title:active:hover, .login-dialog .login-dialog-auth-list-item:active:hover { background-color: @SHADE@(@SHADE@(@ENTRY@, 9%), 4%); }
.login-dialog .login-dialog-auth-list-title:active:focus, .login-dialog .login-dialog-auth-list-item:active:focus { background-color: st-mix(st-mix(-st-accent-color, #ffffff, 60%), @SHADE@(@ENTRY@, 9%), 5%); }
.login-dialog .login-dialog-auth-list-title:insensitive, .login-dialog .login-dialog-auth-list-item:insensitive { color: st-transparentize(@INK@, 0.5); background-color: st-darken(@ENTRY@, 3%); }
.login-dialog .login-dialog-auth-list-title { background-color: rgba(@INK_RGB@, 0.02) !important; color: @INK@ !important; }
.login-dialog .login-dialog-auth-list-item-title { color: @INK@; }
.login-dialog .login-dialog-auth-list-item-subtitle { color: @DIM@; }
.login-dialog .login-dialog-item-icon { color: @INK@; }
.login-dialog .login-dialog-item-icon:hover { background-color: @SURFACE@; }
.login-dialog .login-dialog-item-icon-popup-box .login-dialog-item-icon-popup-labels > :first-child { color: @DIM@; }
.login-dialog .login-dialog-item-icon-popup-box .login-dialog-item-icon-popup-labels > :last-child { color: @INK@; }
.login-dialog .login-dialog-user-list-view .login-dialog-user-list .login-dialog-user-list-item { color: @INK@; background-color: st-mix(@INK@, @BG@, 9%); }
.login-dialog .login-dialog-user-list-view .login-dialog-user-list .login-dialog-user-list-item:selected, .login-dialog .login-dialog-user-list-view .login-dialog-user-list .login-dialog-user-list-item:focus { color: @INK@; box-shadow: inset 0 0 0 2px st-transparentize(st-mix(-st-accent-color, #ffffff, 60%), 0.2) !important; background-color: st-mix(st-mix(-st-accent-color, #ffffff, 60%), st-mix(@INK@, @BG@, 9%), 5%); }
.login-dialog .login-dialog-user-list-view .login-dialog-user-list .login-dialog-user-list-item:selected:hover, .login-dialog .login-dialog-user-list-view .login-dialog-user-list .login-dialog-user-list-item:focus:hover { background-color: st-mix(st-mix(-st-accent-color, #ffffff, 60%), @SHADE@(st-mix(@INK@, @BG@, 9%), 4%), 5%); }
.login-dialog .login-dialog-user-list-view .login-dialog-user-list .login-dialog-user-list-item:hover { color: @INK@; background-color: @SHADE@(st-mix(@INK@, @BG@, 9%), 4%); }
.login-dialog .login-dialog-user-list-view .login-dialog-user-list .login-dialog-user-list-item:active { color: @INK@; background-color: @SHADE@(st-mix(@INK@, @BG@, 9%), 9%); }
.login-dialog .login-dialog-user-list-view .login-dialog-user-list .login-dialog-user-list-item:active:hover { background-color: @SHADE@(@SHADE@(st-mix(@INK@, @BG@, 9%), 9%), 4%); }
.login-dialog .login-dialog-user-list-view .login-dialog-user-list .login-dialog-user-list-item:active:focus { background-color: st-mix(st-mix(-st-accent-color, #ffffff, 60%), @SHADE@(st-mix(@INK@, @BG@, 9%), 9%), 5%); }
.login-dialog .login-dialog-user-list-view .login-dialog-user-list .login-dialog-user-list-item:insensitive { color: st-transparentize(@INK@, 0.5); background-color: st-darken(st-mix(@INK@, @BG@, 9%), 3%); }
.login-dialog .login-dialog-user-list-view .login-dialog-user-list .login-dialog-user-list-item .login-dialog-timed-login-indicator { background-color: rgba(@INK_RGB@, 0.7); }
.login-dialog .login-button, .login-dialog .web-login-prompt-button { color: @INK@; background-color: st-mix(@INK@, @BG@, 9%); color: @INK@; }
.login-dialog .login-button:selected, .login-dialog .login-button:focus, .login-dialog .web-login-prompt-button:selected, .login-dialog .web-login-prompt-button:focus { color: @INK@; box-shadow: inset 0 0 0 2px st-transparentize(st-mix(-st-accent-color, #ffffff, 60%), 0.2) !important; background-color: st-mix(st-mix(-st-accent-color, #ffffff, 60%), st-mix(@INK@, @BG@, 9%), 5%); }
.login-dialog .login-button:selected:hover, .login-dialog .login-button:focus:hover, .login-dialog .web-login-prompt-button:selected:hover, .login-dialog .web-login-prompt-button:focus:hover { background-color: st-mix(st-mix(-st-accent-color, #ffffff, 60%), @SHADE@(st-mix(@INK@, @BG@, 9%), 4%), 5%); }
.login-dialog .login-button:hover, .login-dialog .web-login-prompt-button:hover { color: @INK@; background-color: @SHADE@(st-mix(@INK@, @BG@, 9%), 4%); }
.login-dialog .login-button:active, .login-dialog .web-login-prompt-button:active { color: @INK@; background-color: @SHADE@(st-mix(@INK@, @BG@, 9%), 9%); }
.login-dialog .login-button:active:hover, .login-dialog .web-login-prompt-button:active:hover { background-color: @SHADE@(@SHADE@(st-mix(@INK@, @BG@, 9%), 9%), 4%); }
.login-dialog .login-button:active:focus, .login-dialog .web-login-prompt-button:active:focus { background-color: st-mix(st-mix(-st-accent-color, #ffffff, 60%), @SHADE@(st-mix(@INK@, @BG@, 9%), 9%), 5%); }
.login-dialog .login-button:insensitive, .login-dialog .web-login-prompt-button:insensitive { color: st-transparentize(@INK@, 0.5); background-color: st-darken(st-mix(@INK@, @BG@, 9%), 3%); }
#lockDialogGroup { background-color: @BG@; }
.login-dialog .user-widget .user-widget-label { color: @INK@; }
.login-dialog .user-widget .user-icon { background-color: rgba(@INK_RGB@, 0.13); color: @INK@; }
THEME_MY_GNOME_LOGIN_CSS
}

# widgets_css DARK-CSS: the login screen's menus, quick settings, calendar, dialogs and popups in the scheme, as the
# extension dresses them in a session: GNOME Shell's own dark rules for them, with its selectors, each gray replaced
# by its place between the scheme's background and text. The same steps as tools/shell_template.js and the
# extension's GnomeShellTheme, which the tests keep in step. GNOME Shell's theme serves every session, so the
# extension's own stylesheet, loaded over it, still decides each user's colors there.
widgets_css() {
    IFS=, read -r bg surface entry entry_hover ink dim <<GDM_COLORS_END
$GDM_COLORS
GDM_COLORS_END
    python3 - "$1" "$bg" "$ink" "$SCHEME" <<'THEME_MY_GNOME_WIDGETS'
import math
import re
import sys

source, background, ink, scheme = sys.argv[1:5]
dark = scheme != "light"
SKIP = re.compile("|".join([
    "login-dialog", "unlock-dialog", "unlockDialog", "lockDialogGroup", "screen-shield", "web-login", "parental-controls",
    "LookingGlass", r"\.lg-", "screenshot-ui", "select-area", "magnifier", "ripple", "pie-timer", "lightbox",
    "welcome-dialog-image", "url-highlighter", "icon-dropshadow", "tile-preview", r"^\.hidden", r"^\.horizontal",
    r"^\.vertical", "#panel", "#overviewGroup", "#dash", r"\.dash-background", r"\.dash-separator", r"\.dash-item-container",
    "search", "app-folder", "overview-tile", "app-grid", "icon-grid", "page-indicator", "page-navigation",
    "workspace-thumbnail", "workspace-background", "workspace-animation", "apps-scroll-view", "secondary-monitor-workspaces",
    "window-picker", "qr-code", "user-icon",
]))
COLOR_PROPERTIES = {"color", "background-color", "background", "border-color", "border", "border-top",
    "border-bottom", "border-left", "border-right", "box-shadow", "outline", "text-shadow", "icon-shadow", "caret-color",
    "selection-background-color", "selected-color", "-barlevel-background-color", "-barlevel-active-background-color",
    "-barlevel-overdrive-color", "-barlevel-border-color", "-barlevel-active-border-color",
    "-barlevel-overdrive-border-color", "-slider-handle-border-color", "warning-color", "error-color", "success-color"}
BASE = (0x36, 0x36, 0x3A)
OWN_BACKGROUND = {".popup-menu-content", ".quick-settings"}


def rgb_of(color):
    return [int(color[index:index + 2], 16) for index in (1, 3, 5)]


def average(rgb):
    return sum(rgb) / 3


def is_gray(rgb):
    return max(rgb) - min(rgb) <= 8 and average(rgb) > 0


def round_even(value):
    # Halves go to the even neighbour, as the extension rounds.
    floor = math.floor(value)
    if value - floor != 0.5:
        return math.floor(value + 0.5)
    return floor if floor % 2 == 0 else floor + 1


def tone(place):
    first, second = rgb_of(background), rgb_of(ink)
    return "#" + "".join("%02x" % max(0, min(255, round_even(a * (1 - place) + b * place))) for a, b in zip(first, second))


def place_of(rgb):
    return round((average(rgb) - average(BASE)) / (255 - average(BASE)), 3)


def gray_rgba(match):
    rgb = [int(match.group(index)) for index in (1, 2, 3)]
    if not is_gray(rgb):
        return match.group(0)
    return "rgba(%s, %s)" % (", ".join(str(channel) for channel in rgb_of(tone(place_of(rgb)))), match.group(4))


def gray_hex(match):
    digits = match.group(1)
    if len(digits) == 3:
        digits = "".join(digit * 2 for digit in digits)
    rgb = [int(digits[index:index + 2], 16) for index in (0, 2, 4)]
    return tone(place_of(rgb)) if is_gray(rgb) else match.group(0)


def recolor(name, value):
    # GNOME's tooltips and window captions sit on black whatever its style: they take the scheme's background.
    if name.startswith("background"):
        value = re.sub(r"rgba\(0, 0, 0, (0\.[5-9]\d*|1)\)", lambda match: "rgba(%s, %s)" % (", ".join(str(channel) for channel in rgb_of(tone(0))), match.group(1)), value)
    # The accent's light tint stays as GNOME's dark style writes it: kept aside while the grays are replaced.
    value = value.replace("st-mix(-st-accent-color, #ffffff, 60%)", "@ACCENT_INK@")
    value = value.replace("st-lighten(", "@SHADE@(").replace("st-darken(", "@DEEPEN@(")
    value = re.sub(r"rgba\((\d+), (\d+), (\d+), ([\d.]+)\)", gray_rgba, value)
    value = re.sub(r"#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b", gray_hex, value)
    value = value.replace("@SHADE@", "st-lighten" if dark else "st-darken").replace("@DEEPEN@", "st-darken" if dark else "st-lighten")
    return value.replace("@ACCENT_INK@", "st-mix(-st-accent-color, #ffffff, 60%)" if dark else "-st-accent-color")


with open(source, encoding="utf-8") as handle:
    css = re.sub(r"/\*[\s\S]*?\*/", "", handle.read())
rules = []
for match in re.finditer(r"([^{}@]+)\{([^{}]*)\}", css):
    selectors = [" ".join(part.split()) for part in match.group(1).split(",")]
    selectors = [selector for selector in selectors if not SKIP.search(selector)]
    declarations = []
    for text in match.group(2).split(";"):
        if ":" not in text:
            continue
        name, value = text.split(":", 1)
        if name.strip() in COLOR_PROPERTIES:
            declarations.append((name.strip(), recolor(name.strip(), value.strip())))
    if not selectors or not declarations:
        continue
    for selector in selectors:
        kept = [(name, value) for name, value in declarations
                if (selector != "stage" or name == "color") and not (selector in OWN_BACKGROUND and name.startswith("background"))]
        if kept:
            rules.append("%s {\n  %s }" % (selector, "\n  ".join("%s: %s;" % pair for pair in kept)))
# The menus' own background, which a session takes from the extension's top bar rules or blur.
rules.append(".popup-menu-content {\n  background-color: %s; }" % background.lower())
print("\n\n".join(rules))
THEME_MY_GNOME_WIDGETS
}

# accent_css CSS: GNOME Shell's own login rules that draw in the accent color, with only those declarations: laid over
# them, they take the exact accent below, as GDM's accent setting can only name one of GNOME's few accents.
accent_css() {
    python3 - "$1" <<'THEME_MY_GNOME_ACCENT'
import re
import sys

with open(sys.argv[1], encoding="utf-8") as handle:
    css = re.sub(r"/\*.*?\*/", "", handle.read(), flags=re.S)
for selector, body in re.findall(r"([^{}]+)\{([^{}]*)\}", css):
    if selector.strip().startswith("@"):
        continue
    # GNOME's theme serves every session: only the login screen's own selectors of a group are taken.
    login = [" ".join(part.split()) for part in selector.split(",") if "login-dialog" in part]
    accent = [declaration.strip() for declaration in body.split(";") if "-st-accent" in declaration]
    if login and accent:
        print(", ".join(login) + " { " + "; ".join(accent) + "; }")
THEME_MY_GNOME_ACCENT
}

# exact_accent: the accent GNOME's setting could only come near, made exact, with its text color: in the login dialog
# and in the menus, calendar and popups laid over GNOME's theme. Nothing tells GDM's popups from a session's in the one
# theme both load, so a session takes this accent there too: the extension's own stylesheet lays each user's over it.
exact_accent() {
    sed -e "s/-st-accent-fg-color/$ACCENT_FOREGROUND/g" -e "s/-st-accent-color/$ACCENT/g"
}

apply_gdm_theme() {
    [ -n "$GDM_COLORS" ] || return 0
    if [ ! -f "$THEME_RESOURCE" ]; then
        [ "$command" = apply ] || fail "GNOME Shell's theme is missing"
        return 0
    fi
    if ! command -v glib-compile-resources >/dev/null || ! python3 -c 'from gi.repository import Gio' 2>/dev/null; then
        [ "$command" = apply ] || fail "glib-compile-resources and PyGObject are needed to restore the login screen's colors"
        printf 'theme-my-gnome-login-screen: the login screen keeps its colors: glib-compile-resources or PyGObject is missing\n' >&2
        return 0
    fi
    # The original chameleon-login-screen kept, and its stamp, become this helper's: GNOME Shell's theme as the
    # package installed it, and the one rebuilt last time.
    if [ ! -f "$THEME_BACKUP" ] && [ -f "$LEGACY_THEME_BACKUP" ]; then
        mv -f "$LEGACY_THEME_BACKUP" "$THEME_BACKUP"
    fi
    if [ ! -f "$THEME_STAMP" ] && [ -f "$LEGACY_THEME_STAMP" ]; then
        mkdir -p "$(dirname "$THEME_STAMP")"
        cp -f "$LEGACY_THEME_STAMP" "$THEME_STAMP"
    fi
    current="$(sha256sum "$THEME_RESOURCE" | cut -d' ' -f1)"
    installed="$(cat "$THEME_STAMP" 2>/dev/null || true)"
    # Not the theme written here last time: GNOME Shell's own, from the package. That one becomes the original.
    if [ ! -f "$THEME_BACKUP" ] || [ "$current" != "$installed" ]; then
        cp -f "$THEME_RESOURCE" "$THEME_BACKUP"
    fi
    work="$(mktemp -d)"
    if ! python3 - "$THEME_BACKUP" "$work/theme" <<'THEME_MY_GNOME_EXTRACT'
import os
import sys
from xml.sax.saxutils import escape

from gi.repository import Gio

PREFIX = "/org/gnome/shell/theme/"
resource = Gio.Resource.load(sys.argv[1])
target = sys.argv[2]
files = []


def walk(path):
    for name in resource.enumerate_children(path, Gio.ResourceLookupFlags.NONE):
        if name.endswith("/"):
            walk(path + name)
            continue
        relative = (path + name)[len(PREFIX):]
        if relative.startswith("/") or ".." in relative.split("/"):
            sys.exit("unexpected path in the theme: " + relative)
        output = os.path.join(target, relative)
        os.makedirs(os.path.dirname(output), exist_ok=True)
        with open(output, "wb") as handle:
            handle.write(resource.lookup_data(path + name, Gio.ResourceLookupFlags.NONE).get_data())
        files.append(relative)


walk(PREFIX)
with open(os.path.join(target, "theme.gresource.xml"), "w", encoding="utf-8") as handle:
    handle.write('<?xml version="1.0" encoding="UTF-8"?>\n<gresources>\n  <gresource prefix="/org/gnome/shell/theme">\n')
    for relative in sorted(files):
        handle.write("    <file>" + escape(relative) + "</file>\n")
    handle.write("  </gresource>\n</gresources>\n")
THEME_MY_GNOME_EXTRACT
    then
        rm -rf "$work"
        fail "cannot read GNOME Shell's theme"
    fi
    : >"$work/widgets.css"
    for variant in dark light; do
        sheet="$work/theme/gnome-shell-$variant.css"
        [ -f "$sheet" ] || continue
        # An original taken while a rebuilt theme was in place already carries the rules: they are replaced.
        awk -v marker="$LOGIN_MARKER" -v legacy="$LEGACY_LOGIN_MARKER" '$0 == marker || $0 == legacy { exit } { print }' "$sheet" >"$sheet.clean"
        # Both styles take the widgets from GNOME's dark rules, which come first.
        if [ "$variant" = dark ] && ! widgets_css "$sheet.clean" >"$work/widgets.css"; then
            rm -rf "$work"
            fail "cannot color the login screen's menus and dialogs"
        fi
        if ! accent_css "$sheet.clean" >"$work/accent.css"; then
            rm -rf "$work"
            fail "cannot give the login screen its accent color"
        fi
        {
            cat "$sheet.clean"
            printf '\n%s\n' "$LOGIN_MARKER"
            { cat "$work/widgets.css"; printf '\n'; cat "$work/accent.css"; login_css; } | exact_accent
            printf '/* theme-my-gnome palette: %s %s %s %s */\n' "$GDM_COLORS" "$ACCENT" "$ACCENT_FOREGROUND" "${THEME_SCHEME:-${SCHEME:-dark}}"
        } >"$sheet"
        rm -f "$sheet.clean"
    done
    if ! glib-compile-resources --sourcedir="$work/theme" --target="$work/theme.gresource" "$work/theme/theme.gresource.xml"; then
        rm -rf "$work"
        fail "cannot rebuild GNOME Shell's theme"
    fi
    chmod 644 "$work/theme.gresource"
    cp -f "$work/theme.gresource" "$THEME_RESOURCE.theme-my-gnome-new"
    mv -f "$THEME_RESOURCE.theme-my-gnome-new" "$THEME_RESOURCE"
    mkdir -p "$(dirname "$THEME_STAMP")"
    sha256sum "$THEME_RESOURCE" | cut -d' ' -f1 >"$THEME_STAMP"
    rm -rf "$work"
}

restore_original_theme() {
    [ -f "$THEME_RESOURCE" ] || return 0
    current="$(sha256sum "$THEME_RESOURCE" | cut -d' ' -f1)"
    for stamp in "$THEME_STAMP" "$LEGACY_THEME_STAMP"; do
        [ -f "$stamp" ] && [ "$(cat "$stamp")" = "$current" ] || continue
        original="$THEME_BACKUP"
        [ -f "$original" ] || original="$LEGACY_THEME_BACKUP"
        [ -f "$original" ] || fail "GNOME Shell's original theme is missing"
        cp -f "$original" "$THEME_RESOURCE.theme-my-gnome-new"
        mv -f "$THEME_RESOURCE.theme-my-gnome-new" "$THEME_RESOURCE"
        rm -f "$THEME_STAMP" "$LEGACY_THEME_STAMP"
        return 0
    done
}

apply_gdm() {
    if [ "$command" = restore ]; then
        if [ -n "$GDM_COLORS" ]; then
            apply_gdm_theme
        else
            restore_original_theme
        fi
        if [ -z "$GNOME_ACCENT$SCHEME$CURSOR$ICONS$FONT" ]; then
            rm -f "$ROOT/etc/dconf/db/gdm.d/90-theme-my-gnome" "$ROOT/etc/dconf/db/gdm.d/90-chameleon"
            if is_root; then dconf update; fi
            return 0
        fi
    fi
    profile="$ROOT/etc/dconf/profile/gdm"
    source="$profile"
    [ -f "$source" ] || source="$ROOT/usr/share/dconf/profile/gdm"
    if [ ! -f "$source" ]; then
        printf 'user-db:user\nsystem-db:gdm\nfile-db:/usr/share/gdm/greeter-dconf-defaults\n' | write_file "$profile"
    elif ! grep -qx 'system-db:gdm' "$source"; then
        # Databases listed first win: the gdm user's own settings stay on top, GDM's defaults below.
        awk '{ print } /^user-db:/ && !added { print "system-db:gdm"; added = 1 } END { if (!added) print "system-db:gdm" }' "$source" |
            write_file "$profile"
    fi
    {
        printf '[org/gnome/desktop/interface]\n'
        [ -z "$GNOME_ACCENT" ] || printf "accent-color='%s'\n" "$GNOME_ACCENT"
        case "$SCHEME" in
            light|dark) printf "color-scheme='prefer-%s'\n" "$SCHEME" ;;
            default) printf "color-scheme='default'\n" ;;
        esac
        [ -z "$CURSOR" ] || printf "cursor-theme='%s'\ncursor-size=%s\n" "$CURSOR" "$CURSOR_SIZE"
        [ -z "$ICONS" ] || printf "icon-theme='%s'\n" "$ICONS"
        [ -z "$FONT" ] || printf "font-name='%s'\n" "$(escape_backslashes "$FONT" | sed "s/'/\\\\'/g")"
    } | write_file "$ROOT/etc/dconf/db/gdm.d/90-theme-my-gnome"
    rm -f "$ROOT/etc/dconf/db/gdm.d/90-chameleon"
    if is_root; then
        dconf update
    fi
    if [ "$command" = apply ]; then apply_gdm_theme; fi
}

uninstall() {
    rm -f "$ROOT$INSTALLED_HELPER" "$ROOT$POLKIT_RULE" "$ROOT$LEGACY_HELPER" "$ROOT$LEGACY_RULE"
}

command="${1:-}"
[ $# -eq 0 ] || shift
case "$command" in
    version)
        echo "$HELPER_VERSION"
        exit 0
        ;;
    uninstall)
        uninstall
        exit 0
        ;;
    apply|restore) ;;
    *) fail "usage: theme-my-gnome-login-screen version|apply|restore|uninstall" ;;
esac

MANAGER="" ACCENT="" ACCENT_FOREGROUND="" GNOME_ACCENT="" CURSOR="" CURSOR_SIZE=24 SCHEME="" THEME_SCHEME="" GDM_COLORS=""
ICONS="" FONT="" COPIES="" FONT_COPIES=""
while [ $# -gt 0 ]; do
    option="$1"
    [ $# -ge 2 ] || fail "$option needs a value"
    value="$2"
    shift 2
    case "$option" in
        --manager) matches "$value" 'gdm' && MANAGER="$value" ;;
        --accent) matches "$value" "$COLOR_PATTERN" && ACCENT="$value" ;;
        --accent-foreground) matches "$value" "$COLOR_PATTERN" && ACCENT_FOREGROUND="$value" ;;
        --gnome-accent) matches "$value" "$GNOME_ACCENTS" && GNOME_ACCENT="$value" ;;
        --color-scheme)
            if [ "$command" = restore ] && [ "$value" = default ]; then SCHEME="$value"
            else matches "$value" 'light|dark' && SCHEME="$value"; fi ;;
        --theme-color-scheme) [ "$command" = restore ] && matches "$value" 'light|dark' && THEME_SCHEME="$value" ;;
        --gdm-colors) matches "$value" "$COLOR_PATTERN(,$COLOR_PATTERN){5}" && GDM_COLORS="$value" ;;
        --cursor-theme) matches "$value" "$NAME_PATTERN" && CURSOR="$value" ;;
        --cursor-size) matches "$value" '[0-9]{1,3}' && [ "$value" -ge 8 ] && [ "$value" -le 256 ] && CURSOR_SIZE="$value" ;;
        --icon-theme) matches "$value" "$NAME_PATTERN" && ICONS="$value" ;;
        --font-name) matches "$value" '[^[:cntrl:]]{1,256}' && FONT="$value" ;;
        --copy-icon-theme|--copy-cursor-theme) [ "$command" = apply ] && matches "$value" '/[^[:cntrl:]]*' && COPIES="$COPIES$value$NL" ;;
        --copy-font) [ "$command" = apply ] && matches "$value" '/[^[:cntrl:]]*\.[tToO][tT][fFcC]' && FONT_COPIES="$FONT_COPIES$value$NL" ;;
        *) fail "unknown option $option" ;;
    esac || fail "invalid value for $option"
done
[ -n "$MANAGER" ] || fail "--manager is required"
if [ "$command" = apply ] || [ -n "$GDM_COLORS" ]; then
    [ -n "$ACCENT" ] && [ -n "$ACCENT_FOREGROUND" ] || fail "--accent and --accent-foreground are required"
fi
if [ "$command" = apply ]; then
    [ -n "$GNOME_ACCENT" ] || fail "--gnome-accent is required"
fi

printf '%s' "$COPIES" | while IFS= read -r folder; do
    copy_icon_theme "$folder"
done
printf '%s' "$FONT_COPIES" | while IFS= read -r font; do
    copy_font "$font"
done
apply_gdm
